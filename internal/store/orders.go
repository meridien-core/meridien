package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/meridien-engine/meridien-desktop/internal/domain"
)

type OrderRepository struct {
	store *Store
}

func NewOrderRepository(s *Store) *OrderRepository {
	return &OrderRepository{store: s}
}

const orderSelect = `
	SELECT
		o.id,
		o.customer_id,
		COALESCE(c.name, ''),
		o.total_cents,
		o.status,
		o.notes,
		o.created_at,
		o.updated_at,
		COALESCE((SELECT COUNT(*) FROM order_items oi WHERE oi.order_id = o.id), 0) AS item_count
	FROM orders o
	LEFT JOIN customers c ON c.id = o.customer_id`

const orderItemsSelect = `
	SELECT id, order_id, product_id, sku, name, quantity, unit_price_cents
	FROM order_items
	WHERE order_id = ?
	ORDER BY rowid ASC`

func scanOrder(row rowScanner) (*domain.Order, error) {
	var (
		o          domain.Order
		customerID sql.NullString
		status     string
		createdRaw string
		updatedRaw string
	)
	if err := row.Scan(
		&o.ID, &customerID, &o.CustomerName, &o.TotalCents, &status, &o.Notes,
		&createdRaw, &updatedRaw, &o.ItemCount,
	); err != nil {
		return nil, err
	}
	o.CustomerID = nullStringValue(customerID)
	o.Status = domain.OrderStatus(status)
	o.CreatedAt = parseTime(createdRaw)
	o.UpdatedAt = parseTime(updatedRaw)
	return &o, nil
}

func scanOrderItems(ctx context.Context, q DBTX, orderID string) ([]domain.OrderItem, error) {
	rows, err := q.QueryContext(ctx, orderItemsSelect, orderID)
	if err != nil {
		return nil, fmt.Errorf("list order items: %w", err)
	}
	defer rows.Close()

	items := make([]domain.OrderItem, 0)
	for rows.Next() {
		var item domain.OrderItem
		if err := rows.Scan(
			&item.ID, &item.OrderID, &item.ProductID, &item.SKU, &item.Name,
			&item.Quantity, &item.UnitPriceCents,
		); err != nil {
			return nil, fmt.Errorf("scan order item: %w", err)
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate order items: %w", err)
	}
	return items, nil
}

func getOrderByID(ctx context.Context, q DBTX, id string, withItems bool) (*domain.Order, error) {
	row := q.QueryRowContext(ctx, orderSelect+` WHERE o.id = ?`, id)
	order, err := scanOrder(row)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, domain.ErrNotFound
		}
		return nil, fmt.Errorf("get order: %w", err)
	}
	if withItems {
		items, err := scanOrderItems(ctx, q, id)
		if err != nil {
			return nil, err
		}
		order.Items = items
		if len(items) > 0 {
			order.ItemCount = len(items)
		}
	}
	return order, nil
}

func (r *OrderRepository) List(ctx context.Context, query, status string, limit, offset int) ([]domain.Order, int, error) {
	where := ` WHERE 1 = 1`
	args := make([]any, 0, 4)
	if status != "" {
		where += ` AND o.status = ?`
		args = append(args, status)
	}
	if query != "" {
		where += ` AND (lower(o.id) LIKE ? OR lower(COALESCE(c.name, '')) LIKE ?)`
		like := "%" + strings.ToLower(query) + "%"
		args = append(args, like, like)
	}

	var total int
	countQuery := `SELECT COUNT(*) FROM orders o LEFT JOIN customers c ON c.id = o.customer_id` + where
	if err := r.store.db.QueryRowContext(ctx, countQuery, args...).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("count orders: %w", err)
	}

	listArgs := append(append([]any{}, args...), limit, offset)
	rows, err := r.store.db.QueryContext(ctx,
		orderSelect+where+` ORDER BY o.created_at DESC, o.id DESC LIMIT ? OFFSET ?`, listArgs...)
	if err != nil {
		return nil, 0, fmt.Errorf("list orders: %w", err)
	}
	defer rows.Close()

	orders := make([]domain.Order, 0)
	for rows.Next() {
		o, err := scanOrder(rows)
		if err != nil {
			return nil, 0, fmt.Errorf("scan order: %w", err)
		}
		orders = append(orders, *o)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, fmt.Errorf("iterate orders: %w", err)
	}
	return orders, total, nil
}

func (r *OrderRepository) GetByID(ctx context.Context, id string) (*domain.Order, error) {
	return getOrderByID(ctx, r.store.db, id, true)
}

func (r *OrderRepository) ListByCustomer(ctx context.Context, customerID string) ([]domain.Order, error) {
	rows, err := r.store.db.QueryContext(ctx,
		orderSelect+` WHERE o.customer_id = ? ORDER BY o.created_at DESC, o.id DESC`, customerID)
	if err != nil {
		return nil, fmt.Errorf("list customer orders: %w", err)
	}
	defer rows.Close()

	orders := make([]domain.Order, 0)
	for rows.Next() {
		o, err := scanOrder(rows)
		if err != nil {
			return nil, fmt.Errorf("scan customer order: %w", err)
		}
		orders = append(orders, *o)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate customer orders: %w", err)
	}
	return orders, nil
}

// PlaceOrder is the atomic checkout: it resolves catalog prices, validates
// stock, conditionally decrements stock and inserts the order + snapshotted
// items inside one transaction. If anything fails, all changes roll back.
func (r *OrderRepository) PlaceOrder(ctx context.Context, cmd domain.PlaceOrderCommand) (*domain.Order, error) {
	var created *domain.Order
	err := r.store.WithTx(ctx, func(tx *sql.Tx) error {
		now := time.Now().UTC()
		nowRaw := formatTime(now)

		customerID := strings.TrimSpace(cmd.CustomerID)
		if customerID != "" {
			var exists int
			err := tx.QueryRowContext(ctx, `SELECT 1 FROM customers WHERE id = ?`, customerID).Scan(&exists)
			if errors.Is(err, sql.ErrNoRows) {
				return fmt.Errorf("%w: customer %q does not exist", domain.ErrCustomerNotFound, customerID)
			}
			if err != nil {
				return fmt.Errorf("check customer: %w", err)
			}
		}

		orderID := uuid.NewString()
		order := &domain.Order{
			ID:         orderID,
			CustomerID: customerID,
			Status:     domain.OrderStatusPending,
			Notes:      strings.TrimSpace(cmd.Notes),
			Items:      make([]domain.OrderItem, 0, len(cmd.Lines)),
			CreatedAt:  now,
			UpdatedAt:  now,
		}

		for _, line := range cmd.Lines {
			if line.Quantity <= 0 {
				return fmt.Errorf("%w: quantity must be greater than zero for SKU %q", domain.ErrInvalidOrder, line.SKU)
			}

			product, err := getProductBySKU(ctx, tx, strings.TrimSpace(line.SKU))
			if err != nil {
				if errors.Is(err, domain.ErrNotFound) {
					return fmt.Errorf("%w: SKU %q not found in catalog", domain.ErrInvalidSKU, line.SKU)
				}
				return err
			}
			if !product.IsActive {
				return fmt.Errorf("%w: product %q is not available", domain.ErrInvalidSKU, line.SKU)
			}
			if product.StockQty < line.Quantity {
				return fmt.Errorf("%w: requested %d of %q but only %d in stock",
					domain.ErrInsufficientStock, line.Quantity, product.SKU, product.StockQty)
			}

			// Overflow-safe line total.
			if product.PriceCents > 0 && int64(line.Quantity) > math.MaxInt64/product.PriceCents {
				return fmt.Errorf("%w: order total overflow for SKU %q", domain.ErrInvalidOrder, product.SKU)
			}
			lineTotal := product.PriceCents * int64(line.Quantity)
			if order.TotalCents > math.MaxInt64-lineTotal {
				return fmt.Errorf("%w: order total overflow", domain.ErrInvalidOrder)
			}

			res, err := tx.ExecContext(ctx, `
				UPDATE products
				SET stock_qty = stock_qty - ?, updated_at = ?
				WHERE id = ? AND deleted_at IS NULL AND stock_qty >= ?`,
				line.Quantity, nowRaw, product.ID, line.Quantity,
			)
			if err != nil {
				return fmt.Errorf("decrement stock for %q: %w", product.SKU, err)
			}
			affected, err := res.RowsAffected()
			if err != nil {
				return fmt.Errorf("decrement stock for %q: %w", product.SKU, err)
			}
			if affected == 0 {
				return fmt.Errorf("%w: requested %d of %q but only %d in stock",
					domain.ErrInsufficientStock, line.Quantity, product.SKU, product.StockQty)
			}

			order.TotalCents += lineTotal
			order.Items = append(order.Items, domain.OrderItem{
				ID:             uuid.NewString(),
				OrderID:        orderID,
				ProductID:      product.ID,
				SKU:            product.SKU,
				Name:           product.Name,
				Quantity:       line.Quantity,
				UnitPriceCents: product.PriceCents, // sealed from the catalog
			})
		}

		if _, err := tx.ExecContext(ctx, `
			INSERT INTO orders (id, customer_id, total_cents, status, notes, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, ?)`,
			order.ID, nullableString(order.CustomerID), order.TotalCents, string(order.Status),
			order.Notes, nowRaw, nowRaw,
		); err != nil {
			return fmt.Errorf("create order: %w", err)
		}

		for _, item := range order.Items {
			if _, err := tx.ExecContext(ctx, `
				INSERT INTO order_items (id, order_id, product_id, sku, name, quantity, unit_price_cents)
				VALUES (?, ?, ?, ?, ?, ?, ?)`,
				item.ID, item.OrderID, item.ProductID, item.SKU, item.Name, item.Quantity, item.UnitPriceCents,
			); err != nil {
				return fmt.Errorf("create order item for SKU %q: %w", item.SKU, err)
			}
		}

		loaded, err := getOrderByID(ctx, tx, orderID, true)
		if err != nil {
			return err
		}
		created = loaded
		return nil
	})
	if err != nil {
		return nil, err
	}
	return created, nil
}

// SetCustomer links an order to a customer, or clears the link for a walk-in
// order. It is intentionally allowed after placement so walk-in orders can be
// attributed later; order item snapshots and totals are untouched.
func (r *OrderRepository) SetCustomer(ctx context.Context, orderID, customerID string) (*domain.Order, error) {
	var updated *domain.Order
	err := r.store.WithTx(ctx, func(tx *sql.Tx) error {
		if _, err := getOrderByID(ctx, tx, orderID, false); err != nil {
			return err
		}
		customerID = strings.TrimSpace(customerID)
		if customerID != "" {
			var exists int
			err := tx.QueryRowContext(ctx, `SELECT 1 FROM customers WHERE id = ?`, customerID).Scan(&exists)
			if errors.Is(err, sql.ErrNoRows) {
				return fmt.Errorf("%w: customer %q does not exist", domain.ErrCustomerNotFound, customerID)
			}
			if err != nil {
				return fmt.Errorf("check customer: %w", err)
			}
		}
		nowRaw := formatTime(time.Now().UTC())
		if _, err := tx.ExecContext(ctx,
			`UPDATE orders SET customer_id = ?, updated_at = ? WHERE id = ?`,
			nullableString(customerID), nowRaw, orderID,
		); err != nil {
			return fmt.Errorf("update order customer: %w", err)
		}
		var err error
		updated, err = getOrderByID(ctx, tx, orderID, true)
		return err
	})
	if err != nil {
		return nil, err
	}
	return updated, nil
}

// UpdateStatus transitions an order. Only pending -> completed and
// pending -> cancelled are allowed. Cancelling a pending order restores stock
// once; repeated requests for the same status are idempotent no-ops.
func (r *OrderRepository) UpdateStatus(ctx context.Context, id string, status domain.OrderStatus) (*domain.Order, error) {
	var updated *domain.Order
	err := r.store.WithTx(ctx, func(tx *sql.Tx) error {
		order, err := getOrderByID(ctx, tx, id, true)
		if err != nil {
			return err
		}
		if order.Status == status {
			updated = order
			return nil
		}

		allowed := (order.Status == domain.OrderStatusPending && status == domain.OrderStatusCompleted) ||
			(order.Status == domain.OrderStatusPending && status == domain.OrderStatusCancelled)
		if !allowed {
			return fmt.Errorf("%w: cannot change order from %q to %q", domain.ErrInvalidTransition, order.Status, status)
		}

		nowRaw := formatTime(time.Now().UTC())
		if status == domain.OrderStatusCancelled {
			for _, item := range order.Items {
				res, err := tx.ExecContext(ctx,
					`UPDATE products SET stock_qty = stock_qty + ?, updated_at = ? WHERE id = ?`,
					item.Quantity, nowRaw, item.ProductID,
				)
				if err != nil {
					return fmt.Errorf("restock product %q: %w", item.SKU, err)
				}
				affected, err := res.RowsAffected()
				if err != nil {
					return fmt.Errorf("restock product %q: %w", item.SKU, err)
				}
				if affected == 0 {
					return fmt.Errorf("restock product %q: product no longer exists", item.SKU)
				}
			}
		}

		if _, err := tx.ExecContext(ctx,
			`UPDATE orders SET status = ?, updated_at = ? WHERE id = ?`,
			string(status), nowRaw, id,
		); err != nil {
			return fmt.Errorf("update order status: %w", err)
		}

		updated, err = getOrderByID(ctx, tx, id, true)
		return err
	})
	if err != nil {
		return nil, err
	}
	return updated, nil
}
