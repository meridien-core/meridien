package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/meridien-engine/meridien-desktop/internal/domain"
)

// InventoryRepository owns stock levels, manual adjustments and audit queries.
type InventoryRepository struct {
	store *Store
}

func NewInventoryRepository(s *Store) *InventoryRepository {
	return &InventoryRepository{store: s}
}

// ListInventory returns one row per non-archived variant with its live stock.
// Inactive products/variants are hidden unless includeInactive is true.
func (r *InventoryRepository) ListInventory(ctx context.Context, query string, includeInactive bool) ([]domain.InventoryItem, error) {
	sqlQuery := `
		SELECT v.id, p.id, p.name, v.label, v.sku, v.price_cents, v.stock_qty,
		       COALESCE((SELECT SUM(sm.delta) FROM stock_movements sm WHERE sm.variant_id = v.id), 0),
		       p.is_active, v.is_active, v.updated_at
		FROM product_variants v
		JOIN products p ON p.id = v.product_id
		WHERE v.deleted_at IS NULL AND p.deleted_at IS NULL`
	args := make([]any, 0, 3)
	if !includeInactive {
		sqlQuery += ` AND p.is_active = 1 AND v.is_active = 1`
	}
	if search := strings.ToLower(strings.TrimSpace(query)); search != "" {
		like := "%" + search + "%"
		sqlQuery += ` AND (lower(p.name) LIKE ? OR lower(v.label) LIKE ? OR lower(v.sku) LIKE ?)`
		args = append(args, like, like, like)
	}
	sqlQuery += ` ORDER BY p.name COLLATE NOCASE ASC, v.sort_order ASC, v.created_at ASC`

	rows, err := r.store.db.QueryContext(ctx, sqlQuery, args...)
	if err != nil {
		return nil, fmt.Errorf("list inventory: %w", err)
	}
	defer rows.Close()

	items := make([]domain.InventoryItem, 0)
	for rows.Next() {
		var (
			item       domain.InventoryItem
			productRaw int
			variantRaw int
			updatedRaw string
		)
		if err := rows.Scan(
			&item.VariantID, &item.ProductID, &item.ProductName, &item.VariantLabel,
			&item.SKU, &item.PriceCents, &item.StockQty, &item.LedgerQty, &productRaw, &variantRaw, &updatedRaw,
		); err != nil {
			return nil, fmt.Errorf("scan inventory item: %w", err)
		}
		item.ProductActive = productRaw != 0
		item.VariantActive = variantRaw != 0
		item.UpdatedAt = parseTime(updatedRaw)
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate inventory: %w", err)
	}
	return items, nil
}

// AdjustVariantStock atomically applies a delta, validates non-negative stock
// and appends an audit movement when the delta is non-zero.
func (r *InventoryRepository) AdjustVariantStock(ctx context.Context, variantID string, delta int, reason, note string) (*domain.Product, error) {
	var updated *domain.Product
	err := r.store.WithTx(ctx, func(tx *sql.Tx) error {
		var (
			productID   string
			productName string
			label       string
			sku         string
			stock       int
		)
		err := tx.QueryRowContext(ctx, `
			SELECT v.product_id, p.name, v.label, v.sku, v.stock_qty
			FROM product_variants v
			JOIN products p ON p.id = v.product_id
			WHERE v.id = ? AND v.deleted_at IS NULL AND p.deleted_at IS NULL`,
			variantID,
		).Scan(&productID, &productName, &label, &sku, &stock)
		if errors.Is(err, sql.ErrNoRows) {
			return domain.ErrNotFound
		}
		if err != nil {
			return fmt.Errorf("get variant for stock adjustment: %w", err)
		}
		if stock+delta < 0 {
			return fmt.Errorf("%w: stock for %q cannot go below zero", domain.ErrInsufficientStock, sku)
		}
		now := time.Now().UTC()
		nowRaw := formatTime(now)
		res, err := tx.ExecContext(ctx, `
			UPDATE product_variants
			SET stock_qty = stock_qty + ?, updated_at = ?
			WHERE id = ? AND deleted_at IS NULL AND stock_qty + ? >= 0`,
			delta, nowRaw, variantID, delta,
		)
		if err != nil {
			return fmt.Errorf("adjust variant stock: %w", err)
		}
		affected, err := res.RowsAffected()
		if err != nil {
			return fmt.Errorf("adjust variant stock: %w", err)
		}
		if affected == 0 {
			return fmt.Errorf("%w: stock for %q cannot go below zero", domain.ErrInsufficientStock, sku)
		}
		if delta != 0 {
			if err := recordStockMovementTx(ctx, tx, domain.StockMovement{
				VariantID: variantID, ProductID: productID, ProductName: productName,
				VariantLabel: label, SKU: sku,
				PreviousStock: stock, Delta: delta, NewStock: stock + delta,
				Source: domain.StockSourceManual, Reason: reason, Note: note,
				CreatedAt: now,
			}); err != nil {
				return err
			}
		}
		if _, err := tx.ExecContext(ctx,
			`UPDATE products SET updated_at = ? WHERE id = ?`, nowRaw, productID,
		); err != nil {
			return fmt.Errorf("touch product: %w", err)
		}
		updated, err = getProductByID(ctx, tx, productID)
		return err
	})
	if err != nil {
		return nil, err
	}
	return updated, nil
}
