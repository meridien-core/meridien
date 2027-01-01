package store

import (
	"context"
	"fmt"
	"strings"

	"github.com/meridien-engine/meridien-desktop/internal/domain"
)

const (
	defaultQueuePageSize = 50
	maxQueuePageSize     = 200
)

func normalizeQueuePage(page, pageSize int) (int, int) {
	if page <= 0 {
		page = 1
	}
	if pageSize <= 0 {
		pageSize = defaultQueuePageSize
	}
	if pageSize > maxQueuePageSize {
		pageSize = maxQueuePageSize
	}
	return page, pageSize
}

func clampQueuePage(page, total, pageSize int) int {
	if total <= 0 {
		return 1
	}
	pageCount := (total + pageSize - 1) / pageSize
	if page > pageCount {
		page = pageCount
	}
	if page < 1 {
		page = 1
	}
	return page
}

func likeSubstringPattern(query string) string {
	escaped := strings.NewReplacer(
		`\`, `\\`,
		`%`, `\%`,
		`_`, `\_`,
	).Replace(query)
	return "%" + escaped + "%"
}

func shippingQueueSearch(query string) (string, []any) {
	query = strings.ToLower(strings.TrimSpace(query))
	if query == "" {
		return "", nil
	}
	like := likeSubstringPattern(query)
	return ` AND (lower(o.id) LIKE ? ESCAPE '\' OR lower(COALESCE(c.name, '')) LIKE ? ESCAPE '\'
		OR EXISTS (
			SELECT 1 FROM order_shipments ts
			WHERE ts.order_id = o.id AND lower(ts.tracking_number) LIKE ? ESCAPE '\'
		))`, []any{like, like, like}
}

func settlementQueueSearch(query string) (string, []any) {
	query = strings.ToLower(strings.TrimSpace(query))
	if query == "" {
		return "", nil
	}
	like := likeSubstringPattern(query)
	return ` AND (lower(o.id) LIKE ? ESCAPE '\' OR lower(COALESCE(c.name, '')) LIKE ? ESCAPE '\'
		OR lower(COALESCE(c.phone, '')) LIKE ? ESCAPE '\'
		OR EXISTS (
			SELECT 1 FROM order_shipments ts
			WHERE ts.order_id = o.id AND lower(ts.tracking_number) LIKE ? ESCAPE '\'
		))`, []any{like, like, like, like}
}

func shippingViewWhere(view domain.ShippingQueueView) (string, bool) {
	switch view {
	case domain.ShippingViewNeeds:
		return `o.status = 'processing' AND NOT EXISTS (
			SELECT 1 FROM order_shipments s
			WHERE s.order_id = o.id AND s.resolved_at != ''
		)`, true
	case domain.ShippingViewReady:
		return `o.status = 'processing' AND EXISTS (
			SELECT 1 FROM order_shipments s
			WHERE s.order_id = o.id AND s.resolved_at != ''
		)`, true
	case domain.ShippingViewShipped:
		return `o.status = 'shipped'`, true
	case domain.ShippingViewAll:
		return `o.status IN ('processing', 'shipped')`, true
	default:
		return "", false
	}
}

// ListShippingQueue serves the Shipping workspace with authoritative per-tab
// counts and one deterministic page of orders. Search matches order id,
// customer name and shipment tracking number.
func (r *OrderRepository) ListShippingQueue(ctx context.Context, filter domain.ShippingQueueFilter) (domain.ShippingQueuePage, error) {
	view := filter.View
	if view == "" {
		view = domain.ShippingViewNeeds
	}
	viewPredicate, ok := shippingViewWhere(view)
	if !ok {
		return domain.ShippingQueuePage{}, fmt.Errorf("%w: unknown shipping view %q", domain.ErrInvalidOrder, view)
	}
	page, pageSize := normalizeQueuePage(filter.Page, filter.PageSize)
	searchClause, searchArgs := shippingQueueSearch(filter.Query)

	var counts domain.ShippingQueueCounts
	countQuery := `
		SELECT
			COALESCE(SUM(CASE WHEN o.status = 'processing' AND NOT EXISTS (
				SELECT 1 FROM order_shipments s WHERE s.order_id = o.id AND s.resolved_at != ''
			) THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN o.status = 'processing' AND EXISTS (
				SELECT 1 FROM order_shipments s WHERE s.order_id = o.id AND s.resolved_at != ''
			) THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN o.status = 'shipped' THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN o.status IN ('processing', 'shipped') THEN 1 ELSE 0 END), 0)
		FROM orders o
		LEFT JOIN customers c ON c.id = o.customer_id
		WHERE 1 = 1` + searchClause
	if err := r.store.db.QueryRowContext(ctx, countQuery, searchArgs...).Scan(
		&counts.Needs, &counts.Ready, &counts.Shipped, &counts.All,
	); err != nil {
		return domain.ShippingQueuePage{}, fmt.Errorf("count shipping queue: %w", err)
	}

	var total int
	switch view {
	case domain.ShippingViewNeeds:
		total = counts.Needs
	case domain.ShippingViewReady:
		total = counts.Ready
	case domain.ShippingViewShipped:
		total = counts.Shipped
	case domain.ShippingViewAll:
		total = counts.All
	}
	page = clampQueuePage(page, total, pageSize)
	offset := (page - 1) * pageSize

	listArgs := append(append([]any{}, searchArgs...), pageSize, offset)
	rows, err := r.store.db.QueryContext(ctx,
		orderSelect+` WHERE `+viewPredicate+searchClause+
			` ORDER BY o.created_at DESC, o.id DESC LIMIT ? OFFSET ?`, listArgs...)
	if err != nil {
		return domain.ShippingQueuePage{}, fmt.Errorf("list shipping queue: %w", err)
	}
	orders := make([]domain.Order, 0)
	for rows.Next() {
		o, err := scanOrder(rows)
		if err != nil {
			rows.Close()
			return domain.ShippingQueuePage{}, fmt.Errorf("scan shipping queue order: %w", err)
		}
		orders = append(orders, *o)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return domain.ShippingQueuePage{}, fmt.Errorf("iterate shipping queue orders: %w", err)
	}
	if err := rows.Close(); err != nil {
		return domain.ShippingQueuePage{}, fmt.Errorf("close shipping queue orders: %w", err)
	}
	if err := attachOrderDetails(ctx, r.store.db, orders, false); err != nil {
		return domain.ShippingQueuePage{}, fmt.Errorf("load shipping queue details: %w", err)
	}
	return domain.ShippingQueuePage{
		Orders:   orders,
		Total:    total,
		Page:     page,
		PageSize: pageSize,
		Counts:   counts,
	}, nil
}

// ListSettlementQueue serves the COD awaiting-settlement card with pagination,
// search (order id, customer name/phone, tracking) and the matching total.
func (r *OrderRepository) ListSettlementQueue(ctx context.Context, filter domain.SettlementQueueFilter) (domain.SettlementQueuePage, error) {
	page, pageSize := normalizeQueuePage(filter.Page, filter.PageSize)
	searchClause, searchArgs := settlementQueueSearch(filter.Query)
	where := `
		WHERE o.payment_method = 'cod'
		  AND o.status IN ('delivered', 'completed')
		  AND o.payment_status IN ('unpaid', 'cod_collected')` + searchClause

	var total int
	var totalCents int64
	countQuery := `
		SELECT COUNT(*), COALESCE(SUM(o.total_cents), 0)
		FROM orders o
		LEFT JOIN customers c ON c.id = o.customer_id` + where
	if err := r.store.db.QueryRowContext(ctx, countQuery, searchArgs...).Scan(&total, &totalCents); err != nil {
		return domain.SettlementQueuePage{}, fmt.Errorf("count settlement queue: %w", err)
	}
	page = clampQueuePage(page, total, pageSize)
	offset := (page - 1) * pageSize

	listArgs := append(append([]any{}, searchArgs...), pageSize, offset)
	rows, err := r.store.db.QueryContext(ctx,
		orderSelect+where+` ORDER BY o.updated_at DESC, o.id DESC LIMIT ? OFFSET ?`, listArgs...)
	if err != nil {
		return domain.SettlementQueuePage{}, fmt.Errorf("list settlement queue: %w", err)
	}
	orders := make([]domain.Order, 0)
	for rows.Next() {
		o, err := scanOrder(rows)
		if err != nil {
			rows.Close()
			return domain.SettlementQueuePage{}, fmt.Errorf("scan settlement queue order: %w", err)
		}
		orders = append(orders, *o)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return domain.SettlementQueuePage{}, fmt.Errorf("iterate settlement queue orders: %w", err)
	}
	if err := rows.Close(); err != nil {
		return domain.SettlementQueuePage{}, fmt.Errorf("close settlement queue orders: %w", err)
	}
	if err := attachOrderDetails(ctx, r.store.db, orders, false); err != nil {
		return domain.SettlementQueuePage{}, fmt.Errorf("load settlement queue details: %w", err)
	}
	return domain.SettlementQueuePage{
		Orders:     orders,
		Total:      total,
		Page:       page,
		PageSize:   pageSize,
		TotalCents: totalCents,
	}, nil
}
