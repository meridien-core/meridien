package reconcile

import (
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/meridien-engine/meridien-desktop/internal/domain"
)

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
