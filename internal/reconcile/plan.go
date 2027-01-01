package reconcile

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/meridien-engine/meridien-desktop/internal/domain"
	"github.com/meridien-engine/meridien-desktop/internal/tabular"
)

type rawImportRow struct {
	rowNumber       int
	orderIDRaw      string
	trackingRaw     string
	statusRaw       string
	occurredRaw     string
	actualCostRaw   string
	codCollectedRaw string
	codSettledRaw   string
	noteRaw         string
}

type workingRow struct {
	raw            rawImportRow
	result         domain.ShippingImportRow
	order          *domain.Order
	matchedOrderID string
	preError       string
	signature      string
}

func (w *workingRow) fail(code, detail string) {
	w.preError = code
	w.result.Outcome = domain.ImportOutcomeError
	w.result.ErrorCode = code
	w.result.Detail = detail
	w.result.Actions = []string{}
	w.result.After = copyRowState(w.result.Before)
	w.result.Note = ""
	w.result.OccurredAt = time.Time{}
}

func copyInt64Ptr(value *int64) *int64 {
	if value == nil {
		return nil
	}
	copied := *value
	return &copied
}

func copyRowState(state domain.ShippingImportRowState) domain.ShippingImportRowState {
	state.ActualCostCents = copyInt64Ptr(state.ActualCostCents)
	return state
}

func appendAction(actions []string, action string) []string {
	for _, existing := range actions {
		if existing == action {
			return actions
		}
	}
	return append(actions, action)
}

func formatImportTime(value time.Time) string {
	if value.IsZero() {
		return ""
	}
	return value.UTC().Format(time.RFC3339Nano)
}

func orderRowState(order *domain.Order) domain.ShippingImportRowState {
	state := domain.ShippingImportRowState{
		Status:        string(order.Status),
		PaymentStatus: order.PaymentStatus,
	}
	if order.Shipment != nil {
		state.TrackingNumber = order.Shipment.TrackingNumber
		state.ActualCostCents = copyInt64Ptr(order.Shipment.ActualCostCents)
	}
	return state
}

func cellValue(cells []string, column *int) string {
	if column == nil || *column < 0 || *column >= len(cells) {
		return ""
	}
	return strings.TrimSpace(cells[*column])
}

func extractRawRow(table *tabular.Table, mapping domain.ShippingImportMapping, index int) rawImportRow {
	cells := table.Rows[index]
	rowNumber := index + 2
	if index < len(table.RowNumbers) {
		rowNumber = table.RowNumbers[index]
	}
	return rawImportRow{
		rowNumber:       rowNumber,
		orderIDRaw:      cellValue(cells, mapping.OrderIDColumn),
		trackingRaw:     cellValue(cells, mapping.TrackingColumn),
		statusRaw:       cellValue(cells, mapping.StatusColumn),
		occurredRaw:     cellValue(cells, mapping.OccurredAtColumn),
		actualCostRaw:   cellValue(cells, mapping.ActualCostColumn),
		codCollectedRaw: cellValue(cells, mapping.CODCollectedColumn),
		codSettledRaw:   cellValue(cells, mapping.CODSettledColumn),
		noteRaw:         cellValue(cells, mapping.NoteColumn),
	}
}

func (r rawImportRow) signature() string {
	normalize := func(value string) string {
		return strings.ToLower(strings.TrimSpace(value))
	}
	parts := []string{
		normalize(r.orderIDRaw),
		normalize(r.trackingRaw),
		normalize(r.statusRaw),
		normalize(r.occurredRaw),
		normalize(r.actualCostRaw),
		normalize(r.codCollectedRaw),
		normalize(r.codSettledRaw),
		r.noteRaw,
	}
	return strings.Join(parts, "\x1f")
}

func findOrderByIDCaseInsensitive(ctx context.Context, repo domain.ReconciliationRepository, raw string) (*domain.Order, error) {
	id := strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(raw), "#"))
	if id == "" {
		return nil, domain.ErrNotFound
	}
	order, err := repo.GetByID(ctx, id)
	if err == nil || !errors.Is(err, domain.ErrNotFound) {
		return order, err
	}
	lower := strings.ToLower(id)
	if lower != id {
		order, err = repo.GetByID(ctx, lower)
		if err == nil || !errors.Is(err, domain.ErrNotFound) {
			return order, err
		}
	}
	upper := strings.ToUpper(id)
	if upper != id && upper != lower {
		order, err = repo.GetByID(ctx, upper)
		if err == nil || !errors.Is(err, domain.ErrNotFound) {
			return order, err
		}
	}
	return nil, domain.ErrNotFound
}

func eventAlreadyRecorded(events []domain.ShipmentEvent, status string, occurred time.Time) bool {
	if !occurred.IsZero() {
		want := occurred.UTC()
		for _, event := range events {
			if event.Status == status && event.CreatedAt.UTC().Equal(want) {
				return true
			}
		}
		return false
	}
	if len(events) == 0 {
		return false
	}
	return events[len(events)-1].Status == status
}

func planImportRows(
	ctx context.Context,
	repo domain.ReconciliationRepository,
	table *tabular.Table,
	mapping domain.ShippingImportMapping,
	options domain.ShippingImportOptions,
) ([]domain.ShippingImportRow, error) {
	work := make([]workingRow, 0, len(table.Rows))
	for i := range table.Rows {
		w := workingRow{raw: extractRawRow(table, mapping, i)}
		w.result.RowNumber = w.raw.rowNumber
		if w.raw.orderIDRaw != "" {
			w.result.Reference = w.raw.orderIDRaw
		} else {
			w.result.Reference = w.raw.trackingRaw
		}
		w.result.Actions = []string{}
		work = append(work, w)
	}

	providerFilter := strings.TrimSpace(options.ProviderCode)

	for i := range work {
		w := &work[i]
		if w.raw.orderIDRaw == "" && w.raw.trackingRaw == "" {
			w.fail("invalid_row", "order id or tracking number is required")
			continue
		}
		code, detail := "", ""
		var orderByID, orderByTracking *domain.Order
		if w.raw.orderIDRaw != "" {
			order, err := findOrderByIDCaseInsensitive(ctx, repo, w.raw.orderIDRaw)
			if errors.Is(err, domain.ErrNotFound) {
				code = "order_not_found"
				detail = fmt.Sprintf("Order %q was not found", w.raw.orderIDRaw)
			} else if err != nil {
				return nil, err
			} else {
				orderByID = order
			}
		}
		if w.raw.trackingRaw != "" {
			matches, err := repo.FindOrdersByTracking(ctx, w.raw.trackingRaw)
			if err != nil {
				return nil, err
			}
			switch {
			case len(matches) == 0:
				if code == "" {
					code = "tracking_not_found"
					detail = fmt.Sprintf("Tracking number %q was not found", w.raw.trackingRaw)
				}
			case len(matches) > 1:
				if code == "" {
					code = "ambiguous_tracking"
					detail = fmt.Sprintf("Tracking number %q matches %d orders", w.raw.trackingRaw, len(matches))
				}
			default:
				orderByTracking = &matches[0]
			}
		}
		if code == "" && orderByID != nil && orderByTracking != nil &&
			!strings.EqualFold(orderByID.ID, orderByTracking.ID) {
			code = "order_tracking_mismatch"
			detail = fmt.Sprintf("Order %s does not match tracking number %q", orderByID.ID, w.raw.trackingRaw)
		}
		var matched *domain.Order
		if code == "" {
			if orderByID != nil {
				matched = orderByID
			} else if orderByTracking != nil {
				matched = orderByTracking
			}
		}
		if matched != nil {
			w.order = matched
			w.matchedOrderID = matched.ID
			w.result.OrderID = matched.ID
			w.result.CustomerName = matched.CustomerName
			w.result.Before = orderRowState(matched)
			w.result.After = copyRowState(w.result.Before)
			w.result.OrderUpdatedAt = formatImportTime(matched.UpdatedAt)
		}
		if code == "" {
			if matched.Shipment == nil || matched.Shipment.ResolvedAt.IsZero() {
				code = "shipment_not_resolved"
				detail = "Resolve shipping before importing carrier updates"
			} else if providerFilter != "" && !strings.EqualFold(providerFilter, matched.Shipment.ProviderCode) {
				code = "provider_mismatch"
				detail = fmt.Sprintf("Order %s uses provider %q, not %q", matched.ID, matched.Shipment.ProviderCode, providerFilter)
			}
		}
		if code != "" {
			w.fail(code, detail)
		}
		w.signature = w.raw.signature()
	}

	// Duplicate rows for the same order: exact repeats are reported as
	// duplicate_row; conflicting updates are rejected for every row of that
	// order so no ambiguous mutation is applied.
	groupOrder := make([]string, 0)
	groups := make(map[string][]int)
	for i := range work {
		w := &work[i]
		if w.preError != "" || w.matchedOrderID == "" {
			continue
		}
		if _, exists := groups[w.matchedOrderID]; !exists {
			groupOrder = append(groupOrder, w.matchedOrderID)
		}
		groups[w.matchedOrderID] = append(groups[w.matchedOrderID], i)
	}
	for _, orderID := range groupOrder {
		indices := groups[orderID]
		if len(indices) <= 1 {
			continue
		}
		firstSignature := work[indices[0]].signature
		allSame := true
		for _, index := range indices[1:] {
			if work[index].signature != firstSignature {
				allSame = false
				break
			}
		}
		if allSame {
			firstRowNumber := work[indices[0]].raw.rowNumber
			for _, index := range indices[1:] {
				work[index].fail("duplicate_row", fmt.Sprintf("Duplicate of row %d", firstRowNumber))
			}
			continue
		}
		for _, index := range indices {
			work[index].fail(
				"duplicate_order_conflict",
				fmt.Sprintf("Multiple rows for order %s contain conflicting updates", orderID),
			)
		}
	}

	for i := range work {
		w := &work[i]
		if w.preError != "" || w.order == nil {
			continue
		}
		if code, detail := planImportRow(w); code != "" {
			w.fail(code, detail)
		}
	}

	rows := make([]domain.ShippingImportRow, 0, len(work))
	for i := range work {
		rows = append(rows, work[i].result)
	}
	return rows, nil
}

func planImportRow(w *workingRow) (string, string) {
	order := w.order
	shipment := order.Shipment
	before := copyRowState(w.result.Before)
	after := copyRowState(before)
	actions := make([]string, 0, 6)

	var occurredAt time.Time
	if w.raw.occurredRaw != "" {
		parsed, err := parseImportDate(w.raw.occurredRaw)
		if err != nil {
			return "invalid_date", fmt.Sprintf("Occurred at: %v", err)
		}
		occurredAt = parsed
	}

	var carrierStatus string
	if w.raw.statusRaw != "" {
		parsed, err := parseCarrierStatus(w.raw.statusRaw)
		if err != nil {
			return "invalid_status", err.Error()
		}
		carrierStatus = parsed
	}

	var codCollected *int64
	if strings.TrimSpace(w.raw.codCollectedRaw) != "" {
		parsed, err := parseImportMoney(w.raw.codCollectedRaw)
		if err != nil {
			return "invalid_money", fmt.Sprintf("COD collected: %v", err)
		}
		codCollected = parsed
	}
	var actualCost *int64
	if strings.TrimSpace(w.raw.actualCostRaw) != "" {
		parsed, err := parseImportMoney(w.raw.actualCostRaw)
		if err != nil {
			return "invalid_money", fmt.Sprintf("Actual carrier cost: %v", err)
		}
		actualCost = parsed
	}
	var settledProvided, settledValue bool
	if strings.TrimSpace(w.raw.codSettledRaw) != "" {
		value, provided, err := parseImportBool(w.raw.codSettledRaw)
		if err != nil {
			return "invalid_boolean", fmt.Sprintf("COD settled: %v", err)
		}
		settledProvided = provided
		settledValue = value
	}

	note := strings.TrimSpace(w.raw.noteRaw)
	if utf8.RuneCountInString(note) > 500 {
		return "invalid_row", "note must be at most 500 characters"
	}

	trackingRaw := strings.TrimSpace(w.raw.trackingRaw)
	if trackingRaw != "" {
		if len(trackingRaw) > 255 {
			return "invalid_tracking", "tracking number must be at most 255 characters"
		}
		existing := strings.TrimSpace(shipment.TrackingNumber)
		switch {
		case existing == "":
			after.TrackingNumber = trackingRaw
			actions = appendAction(actions, "set_tracking")
		case strings.EqualFold(existing, trackingRaw):
			// unchanged
		default:
			return "tracking_mismatch", fmt.Sprintf("Existing tracking number %q does not match imported %q", existing, trackingRaw)
		}
	}

	if actualCost != nil {
		current := shipment.ActualCostCents
		if current == nil || *current != *actualCost {
			after.ActualCostCents = copyInt64Ptr(actualCost)
			actions = appendAction(actions, "set_actual_cost")
		}
	}

	effective := string(order.Status)
	eventRecorded := false
	transitionKind := ""
	if carrierStatus != "" {
		switch carrierStatus {
		case domain.ShipmentEventInTransit, domain.ShipmentEventOutForDelivery, domain.ShipmentEventFailedAttempt:
			if order.Status == domain.OrderStatusReturned || order.Status == domain.OrderStatusCancelled {
				return "conflicting_terminal_state", fmt.Sprintf("Order %s is %s and cannot accept %s events", order.ID, order.Status, carrierStatus)
			}
			if order.Status != domain.OrderStatusShipped {
				return "status_not_allowed", fmt.Sprintf("Order %s must be shipped before recording %s", order.ID, carrierStatus)
			}
			if !eventAlreadyRecorded(shipment.Events, carrierStatus, occurredAt) {
				actions = appendAction(actions, "record_event")
				after.EventStatus = carrierStatus
				eventRecorded = true
			}
		case string(domain.OrderStatusDelivered):
			if order.Status == domain.OrderStatusReturned || order.Status == domain.OrderStatusCancelled {
				return "conflicting_terminal_state", fmt.Sprintf("Order %s is %s and cannot be marked delivered", order.ID, order.Status)
			}
			switch order.Status {
			case domain.OrderStatusDelivered, domain.OrderStatusCompleted:
				// Already delivered/completed; no duplicate event or transition.
			case domain.OrderStatusShipped:
				transitionKind = carrierStatus
				effective = string(domain.OrderStatusDelivered)
				after.Status = effective
				actions = appendAction(actions, "mark_delivered")
				if order.PaymentMethod == domain.PaymentMethodCOD && order.PaymentStatus == domain.PaymentStatusUnpaid {
					after.PaymentStatus = domain.PaymentStatusCODCollected
					actions = appendAction(actions, "collect_cod")
				}
			default:
				return "status_not_allowed", fmt.Sprintf("Mark order %s as shipped before marking it delivered", order.ID)
			}
		case string(domain.OrderStatusReturned):
			switch order.Status {
			case domain.OrderStatusReturned:
				// Already returned; never restore stock or append events again.
			case domain.OrderStatusShipped, domain.OrderStatusDelivered, domain.OrderStatusCompleted:
				transitionKind = carrierStatus
				effective = string(domain.OrderStatusReturned)
				after.Status = effective
				actions = appendAction(actions, "mark_returned")
				if order.PaymentStatus == domain.PaymentStatusPaid ||
					order.PaymentStatus == domain.PaymentStatusCODCollected ||
					order.PaymentStatus == domain.PaymentStatusSettled {
					after.PaymentStatus = domain.PaymentStatusRefunded
				}
			case domain.OrderStatusCancelled:
				return "conflicting_terminal_state", fmt.Sprintf("Order %s is cancelled and cannot be returned", order.ID)
			default:
				return "status_not_allowed", fmt.Sprintf("Mark order %s as shipped before returning it", order.ID)
			}
		default:
			return "invalid_status", fmt.Sprintf("Unsupported carrier status %q", w.raw.statusRaw)
		}
	}

	if codCollected != nil {
		if order.PaymentMethod != domain.PaymentMethodCOD {
			return "not_cod_order", fmt.Sprintf("Order %s is not a cash-on-delivery order", order.ID)
		}
		if effective != string(domain.OrderStatusDelivered) && effective != string(domain.OrderStatusCompleted) {
			return "cod_not_delivered", fmt.Sprintf("COD collection requires a delivered or completed order; %s is %s", order.ID, effective)
		}
		if *codCollected != order.TotalCents {
			return "cod_amount_mismatch", fmt.Sprintf("COD collected (%d cents) does not match order total (%d cents)", *codCollected, order.TotalCents)
		}
		switch order.PaymentStatus {
		case domain.PaymentStatusUnpaid:
			after.PaymentStatus = domain.PaymentStatusCODCollected
			actions = appendAction(actions, "collect_cod")
		case domain.PaymentStatusCODCollected, domain.PaymentStatusSettled:
			// Already collected or settled; never regress.
		default:
			return "conflicting_terminal_state", fmt.Sprintf("Order %s has payment status %s and cannot collect COD", order.ID, order.PaymentStatus)
		}
	}

	if settledProvided {
		if order.PaymentMethod != domain.PaymentMethodCOD {
			return "not_cod_order", fmt.Sprintf("Order %s is not a cash-on-delivery order", order.ID)
		}
		if settledValue {
			if effective != string(domain.OrderStatusDelivered) && effective != string(domain.OrderStatusCompleted) {
				return "cod_not_delivered", fmt.Sprintf("COD settlement requires a delivered or completed order; %s is %s", order.ID, effective)
			}
			switch order.PaymentStatus {
			case domain.PaymentStatusSettled:
				// Already settled.
			case domain.PaymentStatusUnpaid, domain.PaymentStatusCODCollected:
				after.PaymentStatus = domain.PaymentStatusSettled
				actions = appendAction(actions, "settle_cod")
			default:
				return "conflicting_terminal_state", fmt.Sprintf("Order %s has payment status %s and cannot be settled", order.ID, order.PaymentStatus)
			}
		}
	}

	willWriteEvent := eventRecorded || transitionKind != ""
	if note != "" {
		if willWriteEvent {
			// The note travels with the shipment event created by the action.
		} else if len(actions) > 0 {
			actions = appendAction(actions, "add_note")
		}
		// A note with no other actionable change is informational only so that
		// re-importing the same file remains idempotent.
	}

	w.result.Before = before
	if len(actions) == 0 {
		w.result.After = copyRowState(before)
		w.result.Outcome = domain.ImportOutcomeUnchanged
		w.result.Actions = []string{}
		w.result.ErrorCode = ""
		w.result.Detail = ""
		w.result.Note = note
		w.result.OccurredAt = occurredAt
		return "", ""
	}
	if !occurredAt.IsZero() {
		after.OccurredAt = formatImportTime(occurredAt)
	}
	w.result.After = after
	w.result.Outcome = domain.ImportOutcomeReady
	w.result.Actions = actions
	w.result.ErrorCode = ""
	w.result.Detail = ""
	w.result.Note = note
	w.result.OccurredAt = occurredAt
	return "", ""
}
