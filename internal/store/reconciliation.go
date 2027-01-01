package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/meridien-engine/meridien-desktop/internal/domain"
)

// FindOrdersByTracking returns orders whose shipment tracking/AWB matches
// case-insensitively. Callers treat more than one match as ambiguous.
func (r *OrderRepository) FindOrdersByTracking(ctx context.Context, tracking string) ([]domain.Order, error) {
	tracking = strings.TrimSpace(tracking)
	if tracking == "" {
		return []domain.Order{}, nil
	}
	rows, err := r.store.db.QueryContext(ctx, orderSelect+`
		WHERE EXISTS (
			SELECT 1 FROM order_shipments fs
			WHERE fs.order_id = o.id AND lower(fs.tracking_number) = lower(?)
		)
		ORDER BY o.created_at DESC, o.id DESC`, tracking)
	if err != nil {
		return nil, fmt.Errorf("find orders by tracking: %w", err)
	}
	orders := make([]domain.Order, 0)
	for rows.Next() {
		o, err := scanOrder(rows)
		if err != nil {
			rows.Close()
			return nil, fmt.Errorf("scan tracking order: %w", err)
		}
		orders = append(orders, *o)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, fmt.Errorf("iterate tracking orders: %w", err)
	}
	if err := rows.Close(); err != nil {
		return nil, fmt.Errorf("close tracking orders: %w", err)
	}
	if err := attachOrderDetails(ctx, r.store.db, orders, false); err != nil {
		return nil, fmt.Errorf("load tracking order details: %w", err)
	}
	return orders, nil
}

// LatestImportByHash returns the newest applied reconciliation batch for a
// file content hash, used for the "previously imported" notice.
func (r *OrderRepository) LatestImportByHash(ctx context.Context, sha256 string) (*domain.ShippingImportBatchSummary, error) {
	sha256 = strings.TrimSpace(sha256)
	if sha256 == "" {
		return nil, nil
	}
	var (
		summary    domain.ShippingImportBatchSummary
		appliedRaw string
	)
	err := r.store.db.QueryRowContext(ctx, `
		SELECT id, filename, format, row_count, applied_count, unchanged_count,
		       error_count, skipped_count, applied_at
		FROM shipping_import_batches
		WHERE file_sha256 = ?
		ORDER BY created_at DESC, rowid DESC
		LIMIT 1`, sha256).Scan(
		&summary.ID, &summary.FileName, &summary.Format, &summary.RowCount,
		&summary.AppliedCount, &summary.UnchangedCount, &summary.ErrorCount,
		&summary.SkippedCount, &appliedRaw,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("load latest import batch: %w", err)
	}
	summary.AppliedAt = parseTime(appliedRaw)
	return &summary, nil
}

// ApplyShippingImport commits all selected ready rows in one transaction,
// verifies each order still matches the previewed before-state, and records an
// immutable batch + per-row audit trail.
func (r *OrderRepository) ApplyShippingImport(ctx context.Context, cmd domain.ShippingImportApplyBatch) (*domain.ShippingImportApplyResult, error) {
	batchID := uuid.NewString()
	now := time.Now().UTC()
	nowRaw := formatTime(now)
	mappingJSON := strings.TrimSpace(cmd.MappingJSON)
	if mappingJSON == "" {
		mappingJSON = "{}"
	}
	optionsJSON := strings.TrimSpace(cmd.OptionsJSON)
	if optionsJSON == "" {
		optionsJSON = "{}"
	}

	type auditEntry struct {
		row        domain.ShippingImportApplyRow
		outcome    string
		message    string
		shipmentID string
		actions    []string
	}
	result := &domain.ShippingImportApplyResult{
		BatchID: batchID,
		Rows:    make([]domain.ShippingImportResultRow, 0, len(cmd.Rows)),
	}
	audit := make([]auditEntry, 0, len(cmd.Rows))

	err := r.store.WithTx(ctx, func(tx *sql.Tx) error {
		var appliedCount, unchangedCount, errorCount, skippedCount int
		for _, row := range cmd.Rows {
			entry := auditEntry{row: row, actions: row.Actions}
			out := domain.ShippingImportResultRow{
				RowNumber: row.RowNumber,
				OrderID:   row.OrderID,
				Actions:   row.Actions,
			}
			switch {
			case row.Outcome == domain.ImportOutcomeError:
				out.Outcome = domain.ImportResultError
				out.ErrorCode = row.ErrorCode
				out.Detail = row.Detail
				out.Actions = []string{}
				errorCount++
				entry.message = row.Detail
				if entry.message == "" {
					entry.message = row.ErrorCode
				}
			case row.Outcome == domain.ImportOutcomeUnchanged:
				out.Outcome = domain.ImportResultUnchanged
				unchangedCount++
				if row.Note != "" {
					entry.message = row.Note
				}
			case row.Outcome == domain.ImportOutcomeReady && !row.Selected:
				out.Outcome = domain.ImportResultSkipped
				skippedCount++
			case row.Outcome == domain.ImportOutcomeReady && row.Selected:
				shipmentID, noteUsedInEvent, err := applyShippingImportRowTx(ctx, tx, batchID, row, now)
				if err != nil {
					return err
				}
				out.Outcome = domain.ImportResultApplied
				appliedCount++
				entry.shipmentID = shipmentID
				if row.Note != "" && !noteUsedInEvent {
					entry.message = row.Note
				}
			default:
				out.Outcome = domain.ImportResultError
				out.ErrorCode = "invalid_row"
				out.Detail = "unknown row outcome"
				out.Actions = []string{}
				errorCount++
				entry.message = out.Detail
			}
			entry.outcome = out.Outcome
			if entry.message == "" && out.ErrorCode != "" {
				entry.message = out.ErrorCode
			}
			result.Rows = append(result.Rows, out)
			audit = append(audit, entry)
		}

		if _, err := tx.ExecContext(ctx, `
			INSERT INTO shipping_import_batches (
				id, filename, format, file_sha256, mapping_json, options_json,
				row_count, applied_count, unchanged_count, error_count, skipped_count,
				created_at, applied_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			batchID, cmd.FileName, cmd.Format, cmd.FileSHA256, mappingJSON, optionsJSON,
			len(cmd.Rows), appliedCount, unchangedCount, errorCount, skippedCount,
			nowRaw, nowRaw,
		); err != nil {
			return fmt.Errorf("record import batch: %w", err)
		}
		for _, entry := range audit {
			beforeRaw, err := json.Marshal(entry.row.Before)
			if err != nil {
				return fmt.Errorf("encode import before state: %w", err)
			}
			afterRaw, err := json.Marshal(entry.row.After)
			if err != nil {
				return fmt.Errorf("encode import after state: %w", err)
			}
			if _, err := tx.ExecContext(ctx, `
				INSERT INTO shipping_import_rows (
					id, batch_id, row_number, order_id, shipment_id, reference,
					action, outcome, message, before_json, after_json, created_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				uuid.NewString(), batchID, entry.row.RowNumber, entry.row.OrderID,
				entry.shipmentID, entry.row.Reference,
				strings.Join(entry.actions, ","), entry.outcome, entry.message,
				string(beforeRaw), string(afterRaw), nowRaw,
			); err != nil {
				return fmt.Errorf("record import row %d: %w", entry.row.RowNumber, err)
			}
		}
		result.Applied = appliedCount
		result.Unchanged = unchangedCount
		result.Errors = errorCount
		result.Skipped = skippedCount
		return nil
	})
	if err != nil {
		return nil, err
	}
	return result, nil
}

func applyShippingImportRowTx(ctx context.Context, tx *sql.Tx, batchID string, row domain.ShippingImportApplyRow, now time.Time) (string, bool, error) {
	order, err := getOrderByID(ctx, tx, row.OrderID, true)
	if err != nil {
		if errors.Is(err, domain.ErrNotFound) {
			return "", false, fmt.Errorf("%w: order %s no longer exists", domain.ErrImportPreviewStale, row.OrderID)
		}
		return "", false, err
	}
	currentTracking := ""
	var currentActual *int64
	if order.Shipment != nil {
		currentTracking = order.Shipment.TrackingNumber
		currentActual = order.Shipment.ActualCostCents
	}
	if order.Shipment == nil || order.Shipment.ResolvedAt.IsZero() ||
		string(order.Status) != row.Before.Status ||
		order.PaymentStatus != row.Before.PaymentStatus ||
		currentTracking != row.Before.TrackingNumber ||
		!equalInt64Ptr(currentActual, row.Before.ActualCostCents) {
		return "", false, fmt.Errorf("%w: order %s changed since the preview", domain.ErrImportPreviewStale, row.OrderID)
	}

	sourceRef := batchID + ":" + strconv.Itoa(row.RowNumber)
	meta := lifecycleMeta{
		Source:     "courier_import",
		SourceRef:  sourceRef,
		OccurredAt: row.OccurredAt,
		EventNote:  row.Note,
		Now:        now,
	}
	nowRaw := formatTime(now)
	shipmentID := order.Shipment.ID

	trackingChanged := row.After.TrackingNumber != row.Before.TrackingNumber
	costChanged := !equalInt64Ptr(row.After.ActualCostCents, row.Before.ActualCostCents)
	if trackingChanged || costChanged {
		targetTracking := currentTracking
		if trackingChanged {
			targetTracking = row.After.TrackingNumber
		}
		targetActual := currentActual
		if costChanged {
			targetActual = copyInt64Ptr(row.After.ActualCostCents)
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE order_shipments
			SET tracking_number = ?, actual_cost_cents = ?, updated_at = ?
			WHERE id = ?`,
			targetTracking, nullableInt64Ptr(targetActual), nowRaw, shipmentID,
		); err != nil {
			return "", false, fmt.Errorf("update imported shipment details: %w", err)
		}
		if _, err := tx.ExecContext(ctx, `UPDATE orders SET updated_at = ? WHERE id = ?`, nowRaw, row.OrderID); err != nil {
			return "", false, fmt.Errorf("touch imported shipment order: %w", err)
		}
		order, err = getOrderByID(ctx, tx, row.OrderID, true)
		if err != nil {
			return "", false, err
		}
	}

	statusChanged := row.After.Status != "" && row.After.Status != row.Before.Status
	if statusChanged {
		order, err = transitionOrderTx(ctx, tx, order, domain.OrderStatus(row.After.Status), meta)
		if err != nil {
			return "", false, err
		}
	}

	eventTimeRaw := formatTime(meta.eventTime())
	if row.After.PaymentStatus == domain.PaymentStatusCODCollected &&
		order.PaymentStatus == domain.PaymentStatusUnpaid {
		if order.Status != domain.OrderStatusDelivered && order.Status != domain.OrderStatusCompleted {
			return "", false, fmt.Errorf("%w: order %s is not delivered or completed", domain.ErrImportPreviewStale, row.OrderID)
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE orders
			SET payment_status = ?, payment_updated_at = ?, updated_at = ?
			WHERE id = ?`,
			domain.PaymentStatusCODCollected, eventTimeRaw, nowRaw, row.OrderID,
		); err != nil {
			return "", false, fmt.Errorf("mark imported COD collected: %w", err)
		}
		order.PaymentStatus = domain.PaymentStatusCODCollected
	}
	if row.After.PaymentStatus == domain.PaymentStatusSettled &&
		order.PaymentStatus != domain.PaymentStatusSettled {
		if err := settleCODTx(ctx, tx, order, meta); err != nil {
			return "", false, err
		}
		order.PaymentStatus = domain.PaymentStatusSettled
	}

	noteUsedInEvent := false
	eventStatus := row.After.EventStatus
	eventOnly := eventStatus != "" && !statusChanged
	if eventOnly {
		if !shipmentEventAlreadyRecorded(order.Shipment.Events, eventStatus, row.OccurredAt) {
			if err := insertShipmentEventMetaTx(
				ctx, tx, shipmentID, row.OrderID, eventStatus, row.Note,
				eventTimeRaw, "courier_import", sourceRef,
			); err != nil {
				return "", false, err
			}
			if _, err := tx.ExecContext(ctx, `UPDATE orders SET updated_at = ? WHERE id = ?`, nowRaw, row.OrderID); err != nil {
				return "", false, fmt.Errorf("touch imported shipment event order: %w", err)
			}
			noteUsedInEvent = row.Note != ""
		}
	}

	return shipmentID, noteUsedInEvent, nil
}

func shipmentEventAlreadyRecorded(events []domain.ShipmentEvent, status string, occurred time.Time) bool {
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

func equalInt64Ptr(a, b *int64) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	return *a == *b
}

func copyInt64Ptr(value *int64) *int64 {
	if value == nil {
		return nil
	}
	copied := *value
	return &copied
}
