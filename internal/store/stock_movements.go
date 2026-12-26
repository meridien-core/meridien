package store

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/meridien-engine/meridien-desktop/internal/domain"
)

const stockMovementColumns = `id, variant_id, product_id, product_name, variant_label,
	sku, previous_stock, delta, new_stock, source, reason, note, order_id, created_at`

func recordStockMovementTx(ctx context.Context, tx *sql.Tx, m domain.StockMovement) error {
	if m.ID == "" {
		m.ID = uuid.NewString()
	}
	if m.CreatedAt.IsZero() {
		m.CreatedAt = time.Now().UTC()
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO stock_movements (
			id, variant_id, product_id, product_name, variant_label, sku,
			previous_stock, delta, new_stock, source, reason, note, order_id, created_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		m.ID, m.VariantID, m.ProductID, m.ProductName, m.VariantLabel, m.SKU,
		m.PreviousStock, m.Delta, m.NewStock, m.Source, m.Reason, m.Note,
		m.OrderID, formatTime(m.CreatedAt),
	); err != nil {
		return fmt.Errorf("record stock movement: %w", err)
	}
	return nil
}

func scanStockMovement(row rowScanner) (*domain.StockMovement, error) {
	var (
		m          domain.StockMovement
		createdRaw string
	)
	if err := row.Scan(
		&m.ID, &m.VariantID, &m.ProductID, &m.ProductName, &m.VariantLabel,
		&m.SKU, &m.PreviousStock, &m.Delta, &m.NewStock, &m.Source,
		&m.Reason, &m.Note, &m.OrderID, &createdRaw,
	); err != nil {
		return nil, err
	}
	m.CreatedAt = parseTime(createdRaw)
	return &m, nil
}

// ListStockMovements returns recent stock movements newest first. An empty
// variantID lists the whole business ledger; history is keyed by snapshots so
// archived/removed variants remain queryable.
func (r *InventoryRepository) ListStockMovements(ctx context.Context, variantID string, limit int) ([]domain.StockMovement, error) {
	return r.ListMovements(ctx, domain.StockMovementFilter{VariantID: variantID, Limit: limit})
}

// ListMovements returns the ledger newest first with optional variant, text and
// source filters. Product/variant details come from immutable snapshots.
func (r *InventoryRepository) ListMovements(ctx context.Context, filter domain.StockMovementFilter) ([]domain.StockMovement, error) {
	limit := filter.Limit
	if limit <= 0 {
		limit = 100
	}
	if limit > 500 {
		limit = 500
	}
	query := `SELECT ` + stockMovementColumns + ` FROM stock_movements WHERE 1 = 1`
	args := make([]any, 0, 6)
	if strings.TrimSpace(filter.VariantID) != "" {
		query += ` AND variant_id = ?`
		args = append(args, strings.TrimSpace(filter.VariantID))
	}
	if strings.TrimSpace(filter.Source) != "" {
		query += ` AND source = ?`
		args = append(args, strings.TrimSpace(filter.Source))
	}
	if search := strings.ToLower(strings.TrimSpace(filter.Query)); search != "" {
		like := "%" + search + "%"
		query += ` AND (lower(product_name) LIKE ? OR lower(variant_label) LIKE ? OR lower(sku) LIKE ? OR lower(reason) LIKE ? OR lower(note) LIKE ?)`
		args = append(args, like, like, like, like, like)
	}
	query += ` ORDER BY created_at DESC, rowid DESC LIMIT ?`
	args = append(args, limit)

	rows, err := r.store.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("list stock movements: %w", err)
	}
	defer rows.Close()

	movements := make([]domain.StockMovement, 0)
	for rows.Next() {
		m, err := scanStockMovement(rows)
		if err != nil {
			return nil, fmt.Errorf("scan stock movement: %w", err)
		}
		movements = append(movements, *m)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate stock movements: %w", err)
	}
	return movements, nil
}
