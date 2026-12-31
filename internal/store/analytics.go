package store

import (
	"context"
	"fmt"
	"time"

	"github.com/meridien-engine/meridien-desktop/internal/domain"
)

type AnalyticsRepository struct {
	store *Store
}

func NewAnalyticsRepository(s *Store) *AnalyticsRepository {
	return &AnalyticsRepository{store: s}
}

func (r *AnalyticsRepository) Overview(ctx context.Context, lowStockThreshold int) (*domain.Overview, error) {
	var o domain.Overview

	err := r.store.db.QueryRowContext(ctx, `
		SELECT
			COALESCE(SUM(CASE WHEN o.status IN ('delivered', 'completed')
				THEN o.total_cents ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN o.payment_method = 'cod'
				AND o.status IN ('delivered', 'completed')
				AND o.payment_status IN ('unpaid', 'cod_collected')
				THEN o.total_cents ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN o.status IN ('delivered', 'completed')
				THEN COALESCE(s.actual_cost_cents, s.cost_cents, 0) ELSE 0 END), 0),
			COUNT(*),
			COALESCE(SUM(CASE WHEN o.status = 'pending' THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN o.status = 'processing' THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN o.status = 'shipped' THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN o.status = 'delivered' THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN o.status = 'completed' THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN o.status = 'cancelled' THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN o.status = 'returned' THEN 1 ELSE 0 END), 0)
		FROM orders o
		LEFT JOIN order_shipments s ON s.order_id = o.id`,
	).Scan(
		&o.GrossSalesCents, &o.UnsettledCODCents, &o.CarrierCostCents,
		&o.TotalOrders, &o.PendingOrders,
		&o.ProcessingOrders, &o.ShippedOrders, &o.DeliveredOrders,
		&o.CompletedOrders, &o.CancelledOrders, &o.ReturnedOrders,
	)
	if err != nil {
		return nil, fmt.Errorf("overview order metrics: %w", err)
	}

	if err := r.store.db.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM products WHERE deleted_at IS NULL AND is_active = 1`,
	).Scan(&o.TotalProducts); err != nil {
		return nil, fmt.Errorf("overview products count: %w", err)
	}
	if err := r.store.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM customers`).Scan(&o.TotalCustomers); err != nil {
		return nil, fmt.Errorf("overview customers count: %w", err)
	}
	if err := r.store.db.QueryRowContext(ctx, `
		SELECT COUNT(*)
		FROM product_variants v
		JOIN products p ON p.id = v.product_id
		WHERE v.deleted_at IS NULL AND p.deleted_at IS NULL
		  AND p.is_active = 1 AND v.is_active = 1 AND v.stock_qty <= ?`,
		lowStockThreshold,
	).Scan(&o.LowStockCount); err != nil {
		return nil, fmt.Errorf("overview low stock count: %w", err)
	}

	o.LowStockThreshold = lowStockThreshold
	return &o, nil
}

func (r *AnalyticsRepository) RevenueSeries(ctx context.Context, days int) ([]domain.RevenuePoint, error) {
	now := time.Now().UTC()
	start := now.AddDate(0, 0, -(days - 1))
	modifier := fmt.Sprintf("-%d days", days-1)

	rows, err := r.store.db.QueryContext(ctx, `
		SELECT date(o.created_at) AS day,
		       COALESCE(SUM(CASE WHEN o.status IN ('delivered', 'completed')
		           THEN o.total_cents ELSE 0 END), 0),
		       SUM(CASE WHEN o.status IN ('delivered', 'completed') THEN 1 ELSE 0 END)
		FROM orders o
		WHERE date(o.created_at) >= date('now', ?)
		GROUP BY date(o.created_at)
		ORDER BY day ASC`, modifier)
	if err != nil {
		return nil, fmt.Errorf("revenue series: %w", err)
	}
	defer rows.Close()

	type bucket struct {
		revenue int64
		count   int
	}
	buckets := make(map[string]bucket)
	for rows.Next() {
		var day string
		var b bucket
		if err := rows.Scan(&day, &b.revenue, &b.count); err != nil {
			return nil, fmt.Errorf("scan revenue bucket: %w", err)
		}
		buckets[day] = b
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate revenue series: %w", err)
	}

	series := make([]domain.RevenuePoint, 0, days)
	for i := 0; i < days; i++ {
		day := start.AddDate(0, 0, i).Format("2006-01-02")
		b := buckets[day]
		series = append(series, domain.RevenuePoint{
			Date:            day,
			GrossSalesCents: b.revenue,
			OrderCount:      b.count,
		})
	}
	return series, nil
}

func (r *AnalyticsRepository) LowStock(ctx context.Context, threshold int) ([]domain.LowStockItem, error) {
	rows, err := r.store.db.QueryContext(ctx, `
		SELECT p.id, p.name, v.id, v.label, v.sku, v.stock_qty
		FROM product_variants v
		JOIN products p ON p.id = v.product_id
		WHERE v.deleted_at IS NULL AND p.deleted_at IS NULL
		  AND p.is_active = 1 AND v.is_active = 1 AND v.stock_qty <= ?
		ORDER BY v.stock_qty ASC, p.name COLLATE NOCASE ASC, v.sort_order ASC`, threshold)
	if err != nil {
		return nil, fmt.Errorf("list low stock variants: %w", err)
	}
	defer rows.Close()

	items := make([]domain.LowStockItem, 0)
	for rows.Next() {
		var item domain.LowStockItem
		if err := rows.Scan(
			&item.ProductID, &item.ProductName, &item.VariantID,
			&item.VariantLabel, &item.SKU, &item.StockQty,
		); err != nil {
			return nil, fmt.Errorf("scan low stock variant: %w", err)
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate low stock variants: %w", err)
	}
	return items, nil
}
