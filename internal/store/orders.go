package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strconv"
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
		COALESCE(c.phone, ''),
		o.total_cents,
		o.delivery_fee_cents,
		o.shipping_method,
		o.shipping_provider_code,
		o.shipping_provider_name,
		o.shipping_region_id,
		o.shipping_region_name,
		o.shipping_region_name_ar,
		o.shipping_zone_id,
		o.shipping_zone_name,
		o.shipping_zone_name_ar,
		o.shipping_area_id,
		o.shipping_area_name,
		o.shipping_area_name_ar,
		o.status,
		o.payment_method,
		o.payment_status,
		o.payment_updated_at,
		o.notes,
		o.created_at,
		o.updated_at,
		COALESCE((SELECT COUNT(*) FROM order_items oi WHERE oi.order_id = o.id), 0) AS item_count,
		oa.label,
		oa.line1,
		oa.line2,
		oa.country_code,
		oa.country_name,
		oa.country_name_ar,
		oa.governorate_id,
		oa.governorate_name,
		oa.governorate_name_ar,
		oa.city_id,
		oa.city_name,
		oa.city_name_ar,
		oa.area_id,
		oa.area_name,
		oa.area_name_ar,
		oa.postal_code,
		oa.attributes
	FROM orders o
	LEFT JOIN customers c ON c.id = o.customer_id
	LEFT JOIN order_addresses oa ON oa.order_id = o.id`

const orderItemsSelect = `
	SELECT id, order_id, product_id, COALESCE(variant_id, ''), sku, name,
	       variant_label, variant_options_json, quantity, unit_price_cents
	FROM order_items
	WHERE order_id = ?
	ORDER BY rowid ASC`

func scanOrder(row rowScanner) (*domain.Order, error) {
	var (
		o             domain.Order
		customerID    sql.NullString
		status        string
		paymentMethod string
		paymentStatus string
		paymentRaw    string
		createdRaw    string
		updatedRaw    string
		addrLabel     sql.NullString
		addrLine1     sql.NullString
		addrLine2     sql.NullString
		addrCountry   sql.NullString
		addrCountryN  sql.NullString
		addrCountryAr sql.NullString
		addrGovID     sql.NullString
		addrGovName   sql.NullString
		addrGovNameAr sql.NullString
		addrCityID    sql.NullString
		addrCityName  sql.NullString
		addrCityAr    sql.NullString
		addrAreaID    sql.NullString
		addrAreaName  sql.NullString
		addrAreaAr    sql.NullString
		addrPostal    sql.NullString
		addrAttrsRaw  sql.NullString
	)
	if err := row.Scan(
		&o.ID, &customerID, &o.CustomerName, &o.CustomerPhone, &o.TotalCents, &o.DeliveryFeeCents,
		&o.ShippingMethod,
		&o.ShippingProviderCode, &o.ShippingProviderName,
		&o.ShippingRegionID, &o.ShippingRegionName, &o.ShippingRegionNameAr,
		&o.ShippingZoneID, &o.ShippingZoneName, &o.ShippingZoneNameAr,
		&o.ShippingAreaID, &o.ShippingAreaName, &o.ShippingAreaNameAr,
		&status, &paymentMethod, &paymentStatus, &paymentRaw, &o.Notes,
		&createdRaw, &updatedRaw, &o.ItemCount,
		&addrLabel, &addrLine1, &addrLine2,
		&addrCountry, &addrCountryN, &addrCountryAr,
		&addrGovID, &addrGovName, &addrGovNameAr,
		&addrCityID, &addrCityName, &addrCityAr,
		&addrAreaID, &addrAreaName, &addrAreaAr,
		&addrPostal, &addrAttrsRaw,
	); err != nil {
		return nil, err
	}
	o.CustomerID = nullStringValue(customerID)
	o.Status = domain.OrderStatus(status)
	o.PaymentMethod = paymentMethod
	o.PaymentStatus = paymentStatus
	o.PaymentUpdatedAt = parseTime(paymentRaw)
	o.CreatedAt = parseTime(createdRaw)
	o.UpdatedAt = parseTime(updatedRaw)
	if addrLine1.Valid {
		attrs := make([]domain.OrderAddressAttribute, 0)
		if addrAttrsRaw.Valid && strings.TrimSpace(addrAttrsRaw.String) != "" {
			if err := json.Unmarshal([]byte(addrAttrsRaw.String), &attrs); err != nil {
				return nil, fmt.Errorf("decode order address attributes: %w", err)
			}
			if attrs == nil {
				attrs = make([]domain.OrderAddressAttribute, 0)
			}
		}
		o.DeliveryAddress = &domain.OrderAddress{
			Label: addrLabel.String,
			Line1: addrLine1.String,
			Line2: addrLine2.String,
			Location: domain.AddressLocation{
				CountryCode:       addrCountry.String,
				CountryName:       addrCountryN.String,
				CountryNameAr:     addrCountryAr.String,
				GovernorateID:     addrGovID.String,
				GovernorateName:   addrGovName.String,
				GovernorateNameAr: addrGovNameAr.String,
				CityID:            addrCityID.String,
				CityName:          addrCityName.String,
				CityNameAr:        addrCityAr.String,
				AreaID:            addrAreaID.String,
				AreaName:          addrAreaName.String,
				AreaNameAr:        addrAreaAr.String,
				PostalCode:        addrPostal.String,
			},
			Attributes: attrs,
		}
	}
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
		var (
			item       domain.OrderItem
			optionsRaw string
		)
		if err := rows.Scan(
			&item.ID, &item.OrderID, &item.ProductID, &item.VariantID, &item.SKU,
			&item.Name, &item.VariantLabel, &optionsRaw, &item.Quantity, &item.UnitPriceCents,
		); err != nil {
			return nil, fmt.Errorf("scan order item: %w", err)
		}
		options := make([]domain.OrderItemOption, 0)
		if strings.TrimSpace(optionsRaw) != "" {
			if err := json.Unmarshal([]byte(optionsRaw), &options); err != nil {
				return nil, fmt.Errorf("decode order item options: %w", err)
			}
			if options == nil {
				options = make([]domain.OrderItemOption, 0)
			}
		}
		item.VariantOptions = options
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate order items: %w", err)
	}
	return items, nil
}

// attachOrderDetails loads shipment snapshots (and optionally line items) for
// already-scanned list rows. Callers must close any open order rows before
// invoking this because the store uses a single SQLite connection.
func attachOrderDetails(ctx context.Context, q DBTX, orders []domain.Order, withItems bool) error {
	for i := range orders {
		shipment, err := loadOrderShipment(ctx, q, orders[i].ID)
		if err != nil {
			return err
		}
		orders[i].Shipment = shipment
		if withItems {
			items, err := scanOrderItems(ctx, q, orders[i].ID)
			if err != nil {
				return err
			}
			orders[i].Items = items
			orders[i].ItemCount = len(items)
		}
	}
	return nil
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
	if shipment, err := loadOrderShipment(ctx, q, id); err != nil {
		return nil, err
	} else {
		order.Shipment = shipment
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

func loadOrderShipment(ctx context.Context, q DBTX, orderID string) (*domain.OrderShipment, error) {
	var (
		shipment    domain.OrderShipment
		addressRaw  string
		actualCost  sql.NullInt64
		resolvedRaw string
		createdRaw  string
		updatedRaw  string
	)
	err := q.QueryRowContext(ctx, `
		SELECT id, order_id, provider_code, provider_name,
			region_id, region_name, region_name_ar,
			zone_id, zone_name, zone_name_ar,
			area_id, area_name, area_name_ar,
			cost_cents, actual_cost_cents, tracking_number,
			address_json, resolved_at, created_at, updated_at
		FROM order_shipments WHERE order_id = ?`, orderID).Scan(
		&shipment.ID, &shipment.OrderID, &shipment.ProviderCode, &shipment.ProviderName,
		&shipment.RegionID, &shipment.RegionName, &shipment.RegionNameAr,
		&shipment.ZoneID, &shipment.ZoneName, &shipment.ZoneNameAr,
		&shipment.AreaID, &shipment.AreaName, &shipment.AreaNameAr,
		&shipment.CostCents, &actualCost, &shipment.TrackingNumber,
		&addressRaw, &resolvedRaw, &createdRaw, &updatedRaw,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("load order shipment: %w", err)
	}
	if actualCost.Valid {
		value := actualCost.Int64
		shipment.ActualCostCents = &value
	}
	if strings.TrimSpace(addressRaw) != "" {
		if err := json.Unmarshal([]byte(addressRaw), &shipment.Address); err != nil {
			return nil, fmt.Errorf("decode order shipment address: %w", err)
		}
		if shipment.Address.Attributes == nil {
			shipment.Address.Attributes = make([]domain.OrderAddressAttribute, 0)
		}
	}
	shipment.ResolvedAt = parseTime(resolvedRaw)
	shipment.CreatedAt = parseTime(createdRaw)
	shipment.UpdatedAt = parseTime(updatedRaw)
	events, err := loadShipmentEvents(ctx, q, shipment.ID)
	if err != nil {
		return nil, err
	}
	shipment.Events = events
	return &shipment, nil
}

func loadShipmentEvents(ctx context.Context, q DBTX, shipmentID string) ([]domain.ShipmentEvent, error) {
	rows, err := q.QueryContext(ctx, `
		SELECT id, shipment_id, order_id, status, note, source, source_ref, created_at
		FROM shipment_events
		WHERE shipment_id = ?
		ORDER BY created_at ASC, id ASC`, shipmentID)
	if err != nil {
		return nil, fmt.Errorf("list shipment events: %w", err)
	}
	defer rows.Close()
	events := make([]domain.ShipmentEvent, 0)
	for rows.Next() {
		var (
			event      domain.ShipmentEvent
			createdRaw string
		)
		if err := rows.Scan(
			&event.ID, &event.ShipmentID, &event.OrderID, &event.Status,
			&event.Note, &event.Source, &event.SourceRef, &createdRaw,
		); err != nil {
			return nil, fmt.Errorf("scan shipment event: %w", err)
		}
		event.CreatedAt = parseTime(createdRaw)
		events = append(events, event)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate shipment events: %w", err)
	}
	return events, nil
}

func (r *OrderRepository) List(ctx context.Context, query, status string, limit, offset int) ([]domain.Order, int, error) {
	where := ` WHERE 1 = 1`
	args := make([]any, 0, 4)
	if status != "" {
		where += ` AND o.status = ?`
		args = append(args, status)
	}
	if query != "" {
		where += ` AND (lower(o.id) LIKE ? OR lower(COALESCE(c.name, '')) LIKE ?
			OR EXISTS (
				SELECT 1 FROM order_shipments ts
				WHERE ts.order_id = o.id AND lower(ts.tracking_number) LIKE ?
			))`
		like := "%" + strings.ToLower(query) + "%"
		args = append(args, like, like, like)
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
	if err := rows.Close(); err != nil {
		return nil, 0, fmt.Errorf("close orders: %w", err)
	}
	if err := attachOrderDetails(ctx, r.store.db, orders, false); err != nil {
		return nil, 0, fmt.Errorf("load order shipments: %w", err)
	}
	return orders, total, nil
}

func (r *OrderRepository) GetByID(ctx context.Context, id string) (*domain.Order, error) {
	return getOrderByID(ctx, r.store.db, id, true)
}

// ListReadyToShip returns all resolved processing orders with their frozen
// shipment snapshots and line items. It is used by shipping exports so the
// result is not limited to a single UI page.
func (r *OrderRepository) ListReadyToShip(ctx context.Context) ([]domain.Order, error) {
	rows, err := r.store.db.QueryContext(ctx,
		orderSelect+` WHERE o.status = 'processing' AND EXISTS (
			SELECT 1 FROM order_shipments s
			WHERE s.order_id = o.id AND s.resolved_at != ''
		) ORDER BY o.created_at DESC, o.id DESC`)
	if err != nil {
		return nil, fmt.Errorf("list ready-to-ship orders: %w", err)
	}
	defer rows.Close()
	orders := make([]domain.Order, 0)
	for rows.Next() {
		o, err := scanOrder(rows)
		if err != nil {
			return nil, fmt.Errorf("scan ready-to-ship order: %w", err)
		}
		orders = append(orders, *o)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate ready-to-ship orders: %w", err)
	}
	if err := rows.Close(); err != nil {
		return nil, fmt.Errorf("close ready-to-ship orders: %w", err)
	}
	if err := attachOrderDetails(ctx, r.store.db, orders, true); err != nil {
		return nil, fmt.Errorf("load ready-to-ship order details: %w", err)
	}
	return orders, nil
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
	if err := rows.Close(); err != nil {
		return nil, fmt.Errorf("close customer orders: %w", err)
	}
	if err := attachOrderDetails(ctx, r.store.db, orders, false); err != nil {
		return nil, fmt.Errorf("load customer order shipments: %w", err)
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

		addressSnapshot, err := resolveOrderAddressTx(ctx, tx, customerID, cmd.DeliveryAddress)
		if err != nil {
			return err
		}
		if cmd.DeliveryFeeCents < 0 {
			return fmt.Errorf("%w: delivery fee cannot be negative", domain.ErrInvalidOrder)
		}
		if cmd.DeliveryFeeCents > 0 && addressSnapshot == nil {
			return fmt.Errorf("%w: delivery fee requires a delivery address", domain.ErrInvalidOrder)
		}

		orderID := uuid.NewString()
		paymentUpdatedAt := time.Time{}
		if cmd.PaymentMethod != "" {
			paymentUpdatedAt = now
		}
		order := &domain.Order{
			ID:                   orderID,
			CustomerID:           customerID,
			Status:               domain.OrderStatusPending,
			PaymentMethod:        cmd.PaymentMethod,
			PaymentStatus:        cmd.PaymentStatus,
			PaymentUpdatedAt:     paymentUpdatedAt,
			Notes:                strings.TrimSpace(cmd.Notes),
			Items:                make([]domain.OrderItem, 0, len(cmd.Lines)),
			TotalCents:           cmd.DeliveryFeeCents,
			DeliveryFeeCents:     cmd.DeliveryFeeCents,
			ShippingMethod:       cmd.ShippingMethod,
			ShippingProviderCode: cmd.ShippingProviderCode,
			ShippingProviderName: cmd.ShippingProviderName,
			ShippingRegionID:     cmd.ShippingRegionID,
			ShippingRegionName:   cmd.ShippingRegionName,
			ShippingRegionNameAr: cmd.ShippingRegionNameAr,
			ShippingZoneID:       cmd.ShippingZoneID,
			ShippingZoneName:     cmd.ShippingZoneName,
			ShippingZoneNameAr:   cmd.ShippingZoneNameAr,
			ShippingAreaID:       cmd.ShippingAreaID,
			ShippingAreaName:     cmd.ShippingAreaName,
			ShippingAreaNameAr:   cmd.ShippingAreaNameAr,
			DeliveryAddress:      addressSnapshot,
			CreatedAt:            now,
			UpdatedAt:            now,
		}

		for _, line := range cmd.Lines {
			if line.Quantity <= 0 {
				return fmt.Errorf("%w: quantity must be greater than zero for SKU %q", domain.ErrInvalidOrder, line.SKU)
			}

			variant, product, err := getActiveVariantBySKU(ctx, tx, strings.TrimSpace(line.SKU))
			if err != nil {
				if errors.Is(err, domain.ErrNotFound) {
					return fmt.Errorf("%w: SKU %q not found in catalog", domain.ErrInvalidSKU, line.SKU)
				}
				return err
			}
			if !product.IsActive || !variant.IsActive {
				return fmt.Errorf("%w: product %q is not available", domain.ErrInvalidSKU, line.SKU)
			}
			if variant.StockQty < line.Quantity {
				return fmt.Errorf("%w: requested %d of %q but only %d in stock",
					domain.ErrInsufficientStock, line.Quantity, variant.SKU, variant.StockQty)
			}

			// Overflow-safe line total.
			if variant.PriceCents > 0 && int64(line.Quantity) > math.MaxInt64/variant.PriceCents {
				return fmt.Errorf("%w: order total overflow for SKU %q", domain.ErrInvalidOrder, variant.SKU)
			}
			lineTotal := variant.PriceCents * int64(line.Quantity)
			if order.TotalCents > math.MaxInt64-lineTotal {
				return fmt.Errorf("%w: order total overflow", domain.ErrInvalidOrder)
			}

			res, err := tx.ExecContext(ctx, `
				UPDATE product_variants
				SET stock_qty = stock_qty - ?, updated_at = ?
				WHERE id = ? AND deleted_at IS NULL AND stock_qty >= ?`,
				line.Quantity, nowRaw, variant.ID, line.Quantity,
			)
			if err != nil {
				return fmt.Errorf("decrement stock for %q: %w", variant.SKU, err)
			}
			affected, err := res.RowsAffected()
			if err != nil {
				return fmt.Errorf("decrement stock for %q: %w", variant.SKU, err)
			}
			if affected == 0 {
				return fmt.Errorf("%w: requested %d of %q but only %d in stock",
					domain.ErrInsufficientStock, line.Quantity, variant.SKU, variant.StockQty)
			}
			if err := recordStockMovementTx(ctx, tx, domain.StockMovement{
				VariantID: variant.ID, ProductID: product.ID, ProductName: product.Name,
				VariantLabel: variant.Label, SKU: variant.SKU,
				PreviousStock: variant.StockQty, Delta: -line.Quantity,
				NewStock: variant.StockQty - line.Quantity,
				Source:   domain.StockSourceOrderSale, Reason: "Order placed",
				OrderID: orderID, CreatedAt: now,
			}); err != nil {
				return err
			}

			itemOptions := make([]domain.OrderItemOption, 0, len(product.Options))
			for _, option := range product.Options {
				if value := variant.Options[option.Key]; value != "" {
					itemOptions = append(itemOptions, domain.OrderItemOption{
						Key:   option.Key,
						Name:  option.Name,
						Value: value,
					})
				}
			}

			order.TotalCents += lineTotal
			order.Items = append(order.Items, domain.OrderItem{
				ID:             uuid.NewString(),
				OrderID:        orderID,
				ProductID:      product.ID,
				VariantID:      variant.ID,
				SKU:            variant.SKU,
				Name:           product.Name,
				VariantLabel:   variant.Label,
				VariantOptions: itemOptions,
				Quantity:       line.Quantity,
				UnitPriceCents: variant.PriceCents, // sealed from the catalog
			})
		}

		if _, err := tx.ExecContext(ctx, `
			INSERT INTO orders (
				id, customer_id, total_cents, delivery_fee_cents, status,
				payment_method, payment_status, payment_updated_at, notes,
				shipping_method, shipping_provider_code, shipping_provider_name,
				shipping_region_id, shipping_region_name, shipping_region_name_ar,
				shipping_zone_id, shipping_zone_name, shipping_zone_name_ar,
				shipping_area_id, shipping_area_name, shipping_area_name_ar,
				created_at, updated_at
			)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			order.ID, nullableString(order.CustomerID), order.TotalCents, order.DeliveryFeeCents,
			string(order.Status), order.PaymentMethod, order.PaymentStatus,
			func() string {
				if order.PaymentUpdatedAt.IsZero() {
					return ""
				}
				return nowRaw
			}(), order.Notes,
			order.ShippingMethod, order.ShippingProviderCode, order.ShippingProviderName,
			order.ShippingRegionID, order.ShippingRegionName, order.ShippingRegionNameAr,
			order.ShippingZoneID, order.ShippingZoneName, order.ShippingZoneNameAr,
			order.ShippingAreaID, order.ShippingAreaName, order.ShippingAreaNameAr,
			nowRaw, nowRaw,
		); err != nil {
			return fmt.Errorf("create order: %w", err)
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO order_status_history (id, order_id, from_status, to_status, created_at)
			VALUES (?, ?, '', ?, ?)`, uuid.NewString(), orderID, string(order.Status), nowRaw); err != nil {
			return fmt.Errorf("record initial order status: %w", err)
		}

		for _, item := range order.Items {
			optionsRaw := "[]"
			if len(item.VariantOptions) > 0 {
				data, err := json.Marshal(item.VariantOptions)
				if err != nil {
					return fmt.Errorf("encode order item options: %w", err)
				}
				optionsRaw = string(data)
			}
			if _, err := tx.ExecContext(ctx, `
				INSERT INTO order_items (
					id, order_id, product_id, variant_id, sku, name,
					variant_label, variant_options_json, quantity, unit_price_cents
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				item.ID, item.OrderID, item.ProductID, item.VariantID, item.SKU, item.Name,
				item.VariantLabel, optionsRaw, item.Quantity, item.UnitPriceCents,
			); err != nil {
				return fmt.Errorf("create order item for SKU %q: %w", item.SKU, err)
			}
		}

		if addressSnapshot != nil {
			if err := writeOrderAddressTx(ctx, tx, orderID, addressSnapshot, nowRaw); err != nil {
				return err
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
		order, err := getOrderByID(ctx, tx, orderID, false)
		if err != nil {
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
			// Linking an order with a delivery address snapshot also ensures
			// that snapshot exists under the customer, deduplicated.
			if order.DeliveryAddress != nil {
				if err := saveManualAddressToCustomerTx(ctx, tx, customerID, order.DeliveryAddress); err != nil {
					return err
				}
			}
		}
		nowRaw := formatTime(time.Now().UTC())
		if _, err := tx.ExecContext(ctx,
			`UPDATE orders SET customer_id = ?, updated_at = ? WHERE id = ?`,
			nullableString(customerID), nowRaw, orderID,
		); err != nil {
			return fmt.Errorf("update order customer: %w", err)
		}
		updated, err = getOrderByID(ctx, tx, orderID, true)
		return err
	})
	if err != nil {
		return nil, err
	}
	return updated, nil
}

// SetAddress replaces the order's delivery address snapshot while the order is
// pending. Completed and cancelled orders are locked and keep their snapshot.
// A nil request clears the delivery address.
func (r *OrderRepository) SetAddress(ctx context.Context, orderID string, req *domain.OrderAddressRequest) (*domain.Order, error) {
	var updated *domain.Order
	err := r.store.WithTx(ctx, func(tx *sql.Tx) error {
		order, err := getOrderByID(ctx, tx, orderID, false)
		if err != nil {
			return err
		}
		if order.Status != domain.OrderStatusPending {
			return fmt.Errorf("%w: cannot change the delivery address of a %s order", domain.ErrOrderLocked, order.Status)
		}

		nowRaw := formatTime(time.Now().UTC())
		if req == nil {
			if _, err := tx.ExecContext(ctx, `DELETE FROM order_addresses WHERE order_id = ?`, orderID); err != nil {
				return fmt.Errorf("clear order address: %w", err)
			}
			// Delivery fees only apply when an address is present.
			if _, err := tx.ExecContext(ctx, `
				UPDATE orders
				SET total_cents = total_cents - delivery_fee_cents,
				    delivery_fee_cents = 0,
				    updated_at = ?
				WHERE id = ?`, nowRaw, orderID); err != nil {
				return fmt.Errorf("clear delivery fee: %w", err)
			}
		} else {
			snapshot, err := resolveOrderAddressTx(ctx, tx, order.CustomerID, req)
			if err != nil {
				return err
			}
			if err := writeOrderAddressTx(ctx, tx, orderID, snapshot, nowRaw); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, `UPDATE orders SET updated_at = ? WHERE id = ?`, nowRaw, orderID); err != nil {
				return fmt.Errorf("touch order: %w", err)
			}
		}
		updated, err = getOrderByID(ctx, tx, orderID, true)
		return err
	})
	if err != nil {
		return nil, err
	}
	return updated, nil
}

// SetDeliveryFee replaces the delivery fee on a pending order. A fee requires
// a delivery address; the order total is adjusted by the fee difference.
func (r *OrderRepository) SetDeliveryFee(ctx context.Context, orderID string, feeCents int64) (*domain.Order, error) {
	var updated *domain.Order
	err := r.store.WithTx(ctx, func(tx *sql.Tx) error {
		order, err := getOrderByID(ctx, tx, orderID, false)
		if err != nil {
			return err
		}
		if order.Status != domain.OrderStatusPending {
			return fmt.Errorf("%w: cannot change the delivery fee of a %s order", domain.ErrOrderLocked, order.Status)
		}
		if feeCents < 0 {
			return fmt.Errorf("%w: delivery fee cannot be negative", domain.ErrInvalidOrder)
		}
		if feeCents > 0 && order.DeliveryAddress == nil {
			return fmt.Errorf("%w: delivery fee requires a delivery address", domain.ErrInvalidOrder)
		}
		subtotal := order.TotalCents - order.DeliveryFeeCents
		if subtotal < 0 || feeCents > math.MaxInt64-subtotal {
			return fmt.Errorf("%w: order total overflow", domain.ErrInvalidOrder)
		}
		newTotal := subtotal + feeCents
		nowRaw := formatTime(time.Now().UTC())
		newShippingMethod := "free"
		if feeCents > 0 {
			newShippingMethod = "fixed"
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE orders
			SET delivery_fee_cents = ?, total_cents = ?, shipping_method = ?, updated_at = ?
			WHERE id = ?`, feeCents, newTotal, newShippingMethod, nowRaw, orderID); err != nil {
			return fmt.Errorf("update order delivery fee: %w", err)
		}
		updated, err = getOrderByID(ctx, tx, orderID, true)
		return err
	})
	if err != nil {
		return nil, err
	}
	return updated, nil
}

// SetShipment freezes the carrier destination and a full address snapshot on
// a processing order and marks its shipping as resolved. The order stays in
// processing until the user confirms it in the Shipping workspace. Updating
// replaces the existing shipment while keeping its id and creation time.
func (r *OrderRepository) SetShipment(ctx context.Context, shipment *domain.OrderShipment) (*domain.Order, error) {
	if shipment == nil {
		return nil, fmt.Errorf("%w: shipment is required", domain.ErrInvalidShipping)
	}
	var updated *domain.Order
	err := r.store.WithTx(ctx, func(tx *sql.Tx) error {
		order, err := getOrderByID(ctx, tx, shipment.OrderID, false)
		if err != nil {
			return err
		}
		if order.Status != domain.OrderStatusProcessing {
			return fmt.Errorf("%w: shipping can only be resolved for processing orders", domain.ErrInvalidShipping)
		}
		if strings.TrimSpace(shipment.ProviderCode) == "" || strings.TrimSpace(shipment.ProviderName) == "" {
			return fmt.Errorf("%w: shipping provider is required", domain.ErrInvalidShipping)
		}
		if strings.TrimSpace(shipment.RegionID) == "" || strings.TrimSpace(shipment.ZoneID) == "" {
			return fmt.Errorf("%w: shipping destination is required", domain.ErrInvalidShipping)
		}
		address, err := normalizeShipmentAddressTx(ctx, tx, &shipment.Address)
		if err != nil {
			return err
		}
		shipment.Address = *address
		now := time.Now().UTC()
		nowRaw := formatTime(now)
		attrs := shipment.Address.Attributes
		if attrs == nil {
			attrs = make([]domain.OrderAddressAttribute, 0)
		}
		addressRaw, err := json.Marshal(struct {
			Label      string
			Line1      string
			Line2      string
			Location   domain.AddressLocation
			Attributes []domain.OrderAddressAttribute
		}{
			Label: shipment.Address.Label, Line1: shipment.Address.Line1, Line2: shipment.Address.Line2,
			Location: shipment.Address.Location, Attributes: attrs,
		})
		if err != nil {
			return fmt.Errorf("encode shipment address: %w", err)
		}
		var existingID string
		err = tx.QueryRowContext(ctx, `SELECT id FROM order_shipments WHERE order_id = ?`, shipment.OrderID).Scan(&existingID)
		if errors.Is(err, sql.ErrNoRows) {
			shipmentID := shipment.ID
			if strings.TrimSpace(shipmentID) == "" {
				shipmentID = uuid.NewString()
			}
			if _, err := tx.ExecContext(ctx, `
				INSERT INTO order_shipments (
					id, order_id, provider_code, provider_name,
					region_id, region_name, region_name_ar,
					zone_id, zone_name, zone_name_ar,
					area_id, area_name, area_name_ar,
					cost_cents, actual_cost_cents, tracking_number,
					address_json, resolved_at, created_at, updated_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				shipmentID, shipment.OrderID, shipment.ProviderCode, shipment.ProviderName,
				shipment.RegionID, shipment.RegionName, shipment.RegionNameAr,
				shipment.ZoneID, shipment.ZoneName, shipment.ZoneNameAr,
				shipment.AreaID, shipment.AreaName, shipment.AreaNameAr,
				shipment.CostCents, nullableInt64Ptr(shipment.ActualCostCents),
				strings.TrimSpace(shipment.TrackingNumber),
				string(addressRaw), nowRaw, nowRaw, nowRaw,
			); err != nil {
				return fmt.Errorf("create order shipment: %w", err)
			}
			if err := insertShipmentEventTx(ctx, tx, shipmentID, shipment.OrderID,
				domain.ShipmentEventPrepared, "", nowRaw); err != nil {
				return err
			}
		} else if err != nil {
			return fmt.Errorf("load existing order shipment: %w", err)
		} else {
			if _, err := tx.ExecContext(ctx, `
				UPDATE order_shipments SET
					provider_code = ?, provider_name = ?,
					region_id = ?, region_name = ?, region_name_ar = ?,
					zone_id = ?, zone_name = ?, zone_name_ar = ?,
					area_id = ?, area_name = ?, area_name_ar = ?,
					cost_cents = ?, actual_cost_cents = ?, tracking_number = ?,
					address_json = ?, resolved_at = ?, updated_at = ?
				WHERE order_id = ?`,
				shipment.ProviderCode, shipment.ProviderName,
				shipment.RegionID, shipment.RegionName, shipment.RegionNameAr,
				shipment.ZoneID, shipment.ZoneName, shipment.ZoneNameAr,
				shipment.AreaID, shipment.AreaName, shipment.AreaNameAr,
				shipment.CostCents, nullableInt64Ptr(shipment.ActualCostCents),
				strings.TrimSpace(shipment.TrackingNumber),
				string(addressRaw), nowRaw, nowRaw, shipment.OrderID,
			); err != nil {
				return fmt.Errorf("update order shipment: %w", err)
			}
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE orders SET
				shipping_provider_code = ?, shipping_provider_name = ?,
				shipping_region_id = ?, shipping_region_name = ?, shipping_region_name_ar = ?,
				shipping_zone_id = ?, shipping_zone_name = ?, shipping_zone_name_ar = ?,
				shipping_area_id = ?, shipping_area_name = ?, shipping_area_name_ar = ?,
				updated_at = ?
			WHERE id = ?`,
			shipment.ProviderCode, shipment.ProviderName,
			shipment.RegionID, shipment.RegionName, shipment.RegionNameAr,
			shipment.ZoneID, shipment.ZoneName, shipment.ZoneNameAr,
			shipment.AreaID, shipment.AreaName, shipment.AreaNameAr,
			nowRaw, shipment.OrderID,
		); err != nil {
			return fmt.Errorf("update order shipping snapshot: %w", err)
		}
		updated, err = getOrderByID(ctx, tx, shipment.OrderID, true)
		return err
	})
	if err != nil {
		return nil, err
	}
	return updated, nil
}

// UpdateStatus transitions an order through the unified lifecycle. Invalid
// transitions are rejected, shipped requires a resolved shipment, and
// cancelled/returned orders restore stock exactly once.
func (r *OrderRepository) UpdateStatus(ctx context.Context, id string, status domain.OrderStatus) (*domain.Order, error) {
	var updated *domain.Order
	err := r.store.WithTx(ctx, func(tx *sql.Tx) error {
		order, err := getOrderByID(ctx, tx, id, true)
		if err != nil {
			return err
		}
		updated, err = transitionOrderTx(ctx, tx, order, status, appLifecycleMeta(time.Now().UTC()))
		return err
	})
	if err != nil {
		return nil, err
	}
	return updated, nil
}

// transitionOrderTx is the transaction-scoped lifecycle transition helper.
// It is shared by interactive actions and bulk imports so stock restore,
// payment collection/refund and audit rows always follow the same rules.
func transitionOrderTx(ctx context.Context, tx *sql.Tx, order *domain.Order, status domain.OrderStatus, meta lifecycleMeta) (*domain.Order, error) {
	if order.Status == status {
		return order, nil
	}
	id := order.ID
	if !orderTransitionAllowed(order.Status, status) {
		return nil, fmt.Errorf("%w: cannot change order from %q to %q", domain.ErrInvalidTransition, order.Status, status)
	}
	if status == domain.OrderStatusShipped {
		var resolved int
		err := tx.QueryRowContext(ctx, `
			SELECT COUNT(*) FROM order_shipments
			WHERE order_id = ? AND resolved_at != ''`, id).Scan(&resolved)
		if err != nil {
			return nil, fmt.Errorf("check resolved shipping: %w", err)
		}
		if resolved == 0 {
			return nil, fmt.Errorf("%w: resolve shipping before marking the order as shipped", domain.ErrInvalidTransition)
		}
	}

	now := meta.nowTime()
	eventTime := meta.eventTime()
	nowRaw := formatTime(now)
	eventRaw := formatTime(eventTime)
	source := meta.Source
	if source == "" {
		source = "app"
	}
	if status == domain.OrderStatusCancelled || status == domain.OrderStatusReturned {
		stockSource := domain.StockSourceOrderCancel
		reason := "Order cancelled — stock restored"
		if status == domain.OrderStatusReturned {
			stockSource = domain.StockSourceOrderReturn
			reason = "Order returned — stock restored"
		}
		for _, item := range order.Items {
			if err := changeOrderItemStockTx(ctx, tx, item, item.Quantity, stockSource, reason, id, now); err != nil {
				return nil, err
			}
		}
	}

	paymentStatus := order.PaymentStatus
	paymentUpdatedRaw := ""
	if !order.PaymentUpdatedAt.IsZero() {
		paymentUpdatedRaw = formatTime(order.PaymentUpdatedAt)
	}
	paymentChanged := false
	if order.PaymentMethod == domain.PaymentMethodCOD &&
		(status == domain.OrderStatusDelivered || status == domain.OrderStatusCompleted) &&
		paymentStatus == domain.PaymentStatusUnpaid {
		paymentStatus = domain.PaymentStatusCODCollected
		paymentChanged = true
	}
	if (status == domain.OrderStatusCancelled || status == domain.OrderStatusReturned) &&
		(paymentStatus == domain.PaymentStatusPaid ||
			paymentStatus == domain.PaymentStatusCODCollected ||
			paymentStatus == domain.PaymentStatusSettled) {
		paymentStatus = domain.PaymentStatusRefunded
		paymentChanged = true
	}
	if paymentChanged {
		paymentUpdatedRaw = eventRaw
	}

	if _, err := tx.ExecContext(ctx, `
		UPDATE orders
		SET status = ?, payment_status = ?, payment_updated_at = ?, updated_at = ?
		WHERE id = ?`,
		string(status), paymentStatus, paymentUpdatedRaw, nowRaw, id,
	); err != nil {
		return nil, fmt.Errorf("update order status: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO order_status_history (id, order_id, from_status, to_status, created_at, source, source_ref)
		VALUES (?, ?, ?, ?, ?, ?, ?)`,
		uuid.NewString(), id, string(order.Status), string(status), eventRaw, source, meta.SourceRef,
	); err != nil {
		return nil, fmt.Errorf("record order status change: %w", err)
	}
	if order.Shipment != nil {
		eventStatus := ""
		switch status {
		case domain.OrderStatusShipped:
			eventStatus = domain.ShipmentEventShipped
		case domain.OrderStatusDelivered:
			eventStatus = domain.ShipmentEventDelivered
		case domain.OrderStatusReturned:
			eventStatus = domain.ShipmentEventReturned
		}
		if eventStatus != "" {
			if err := insertShipmentEventMetaTx(ctx, tx, order.Shipment.ID, id, eventStatus, meta.EventNote, eventRaw, source, meta.SourceRef); err != nil {
				return nil, err
			}
		}
	}

	return getOrderByID(ctx, tx, id, true)
}

// UpdateShipmentDetails records the carrier tracking/AWB reference and the
// final carrier cost on an already resolved shipment. Passing a nil actual
// cost clears the override and falls back to the frozen zone estimate.
func (r *OrderRepository) UpdateShipmentDetails(ctx context.Context, orderID, trackingNumber string, actualCostCents *int64) (*domain.Order, error) {
	trackingNumber = strings.TrimSpace(trackingNumber)
	if len(trackingNumber) > 255 {
		return nil, fmt.Errorf("%w: tracking number must be at most 255 characters", domain.ErrInvalidShipping)
	}
	if actualCostCents != nil && *actualCostCents < 0 {
		return nil, fmt.Errorf("%w: actual carrier cost cannot be negative", domain.ErrInvalidShipping)
	}
	var updated *domain.Order
	err := r.store.WithTx(ctx, func(tx *sql.Tx) error {
		order, err := getOrderByID(ctx, tx, orderID, false)
		if err != nil {
			return err
		}
		if order.Shipment == nil || order.Shipment.ResolvedAt.IsZero() {
			return fmt.Errorf("%w: resolve shipping before updating shipment details", domain.ErrInvalidShipping)
		}
		nowRaw := formatTime(time.Now().UTC())
		if _, err := tx.ExecContext(ctx, `
			UPDATE order_shipments
			SET tracking_number = ?, actual_cost_cents = ?, updated_at = ?
			WHERE id = ?`,
			trackingNumber, nullableInt64Ptr(actualCostCents), nowRaw, order.Shipment.ID,
		); err != nil {
			return fmt.Errorf("update shipment details: %w", err)
		}
		if _, err := tx.ExecContext(ctx,
			`UPDATE orders SET updated_at = ? WHERE id = ?`, nowRaw, orderID,
		); err != nil {
			return fmt.Errorf("touch order shipment details: %w", err)
		}
		updated, err = getOrderByID(ctx, tx, orderID, true)
		return err
	})
	if err != nil {
		return nil, err
	}
	return updated, nil
}

// RecordShipmentEvent appends a carrier progress event to the shipment
// timeline. Order status remains the authoritative lifecycle state and is not
// changed by manual shipment events.
func (r *OrderRepository) RecordShipmentEvent(ctx context.Context, orderID, status, note string) (*domain.Order, error) {
	status = strings.ToLower(strings.TrimSpace(status))
	note = strings.TrimSpace(note)
	if !domain.ValidShipmentEventStatus(status) {
		return nil, fmt.Errorf("%w: unknown shipment event status %q", domain.ErrInvalidShipping, status)
	}
	if len(note) > 500 {
		return nil, fmt.Errorf("%w: shipment event note must be at most 500 characters", domain.ErrInvalidShipping)
	}
	var updated *domain.Order
	err := r.store.WithTx(ctx, func(tx *sql.Tx) error {
		order, err := getOrderByID(ctx, tx, orderID, false)
		if err != nil {
			return err
		}
		if order.Shipment == nil || order.Shipment.ResolvedAt.IsZero() {
			return fmt.Errorf("%w: resolve shipping before recording shipment events", domain.ErrInvalidShipping)
		}
		nowRaw := formatTime(time.Now().UTC())
		if err := insertShipmentEventTx(ctx, tx, order.Shipment.ID, orderID, status, note, nowRaw); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx,
			`UPDATE orders SET updated_at = ? WHERE id = ?`, nowRaw, orderID,
		); err != nil {
			return fmt.Errorf("touch order shipment event: %w", err)
		}
		updated, err = getOrderByID(ctx, tx, orderID, true)
		return err
	})
	if err != nil {
		return nil, err
	}
	return updated, nil
}

// SetPayment records the customer payment method and collection state. It is
// available after placement so legacy or corrected orders can be classified
// without rewriting order totals.
func (r *OrderRepository) SetPayment(ctx context.Context, orderID, method, status string) (*domain.Order, error) {
	method = strings.ToLower(strings.TrimSpace(method))
	status = strings.ToLower(strings.TrimSpace(status))
	if !domain.ValidPaymentMethod(method) {
		return nil, fmt.Errorf("%w: unknown payment method %q", domain.ErrInvalidOrder, method)
	}
	if !domain.ValidPaymentStatus(status) {
		return nil, fmt.Errorf("%w: unknown payment status %q", domain.ErrInvalidOrder, status)
	}
	if (status == domain.PaymentStatusCODCollected || status == domain.PaymentStatusSettled) &&
		method != domain.PaymentMethodCOD {
		return nil, fmt.Errorf("%w: payment status %q requires cash on delivery", domain.ErrInvalidOrder, status)
	}
	var updated *domain.Order
	err := r.store.WithTx(ctx, func(tx *sql.Tx) error {
		if _, err := getOrderByID(ctx, tx, orderID, false); err != nil {
			return err
		}
		nowRaw := formatTime(time.Now().UTC())
		if _, err := tx.ExecContext(ctx, `
			UPDATE orders
			SET payment_method = ?, payment_status = ?, payment_updated_at = ?, updated_at = ?
			WHERE id = ?`, method, status, nowRaw, nowRaw, orderID,
		); err != nil {
			return fmt.Errorf("update order payment: %w", err)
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

// SettleCOD marks one delivered/completed cash-on-delivery order as settled by
// the carrier. Orders already settled or not eligible are rejected explicitly.
func (r *OrderRepository) SettleCOD(ctx context.Context, orderID string) (*domain.Order, error) {
	var updated *domain.Order
	err := r.store.WithTx(ctx, func(tx *sql.Tx) error {
		order, err := getOrderByID(ctx, tx, orderID, false)
		if err != nil {
			return err
		}
		if err := settleCODTx(ctx, tx, order, appLifecycleMeta(time.Now().UTC())); err != nil {
			return err
		}
		updated, err = getOrderByID(ctx, tx, orderID, true)
		return err
	})
	if err != nil {
		return nil, err
	}
	return updated, nil
}

// settleCODTx is the transaction-scoped COD settlement helper shared by the
// interactive settlement queue and the reconciliation importer.
func settleCODTx(ctx context.Context, tx *sql.Tx, order *domain.Order, meta lifecycleMeta) error {
	if order.PaymentMethod != domain.PaymentMethodCOD {
		return fmt.Errorf("%w: order %s is not cash on delivery", domain.ErrInvalidOrder, order.ID)
	}
	if order.Status != domain.OrderStatusDelivered && order.Status != domain.OrderStatusCompleted {
		return fmt.Errorf("%w: order %s is not delivered or completed", domain.ErrInvalidOrder, order.ID)
	}
	if order.PaymentStatus != domain.PaymentStatusUnpaid &&
		order.PaymentStatus != domain.PaymentStatusCODCollected {
		return fmt.Errorf("%w: order %s is %s and cannot be settled", domain.ErrInvalidOrder, order.ID, order.PaymentStatus)
	}
	eventRaw := formatTime(meta.eventTime())
	nowRaw := formatTime(meta.nowTime())
	if _, err := tx.ExecContext(ctx, `
		UPDATE orders
		SET payment_status = ?, payment_updated_at = ?, updated_at = ?
		WHERE id = ?`, domain.PaymentStatusSettled, eventRaw, nowRaw, order.ID,
	); err != nil {
		return fmt.Errorf("settle COD order: %w", err)
	}
	return nil
}

// ListAwaitingSettlement returns delivered/completed COD orders whose cash has
// not yet been marked settled. Legacy orders with empty payment fields are
// intentionally excluded.
func (r *OrderRepository) ListAwaitingSettlement(ctx context.Context) ([]domain.Order, error) {
	rows, err := r.store.db.QueryContext(ctx, orderSelect+`
		WHERE o.payment_method = 'cod'
		  AND o.status IN ('delivered', 'completed')
		  AND o.payment_status IN ('unpaid', 'cod_collected')
		ORDER BY o.updated_at DESC, o.id DESC`)
	if err != nil {
		return nil, fmt.Errorf("list awaiting settlement: %w", err)
	}
	defer rows.Close()
	orders := make([]domain.Order, 0)
	for rows.Next() {
		o, err := scanOrder(rows)
		if err != nil {
			return nil, fmt.Errorf("scan awaiting settlement order: %w", err)
		}
		orders = append(orders, *o)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate awaiting settlement orders: %w", err)
	}
	if err := rows.Close(); err != nil {
		return nil, fmt.Errorf("close awaiting settlement orders: %w", err)
	}
	if err := attachOrderDetails(ctx, r.store.db, orders, false); err != nil {
		return nil, fmt.Errorf("load awaiting settlement details: %w", err)
	}
	return orders, nil
}

func insertShipmentEventTx(ctx context.Context, tx *sql.Tx, shipmentID, orderID, status, note, createdAt string) error {
	return insertShipmentEventMetaTx(ctx, tx, shipmentID, orderID, status, note, createdAt, "app", "")
}

func insertShipmentEventMetaTx(ctx context.Context, tx *sql.Tx, shipmentID, orderID, status, note, createdAt, source, sourceRef string) error {
	if source == "" {
		source = "app"
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO shipment_events (id, shipment_id, order_id, status, note, created_at, source, source_ref)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		uuid.NewString(), shipmentID, orderID, status, note, createdAt, source, sourceRef,
	); err != nil {
		return fmt.Errorf("record shipment event: %w", err)
	}
	return nil
}

// lifecycleMeta attributes lifecycle/event writes to their source (app or
// courier import) and allows imports to use the carrier's occurred timestamp
// while still updating the order's own updated_at to the import time.
type lifecycleMeta struct {
	Source     string
	SourceRef  string
	OccurredAt time.Time
	EventNote  string
	Now        time.Time
}

func appLifecycleMeta(now time.Time) lifecycleMeta {
	return lifecycleMeta{Source: "app", Now: now}
}

func (m lifecycleMeta) eventTime() time.Time {
	if !m.OccurredAt.IsZero() {
		return m.OccurredAt.UTC()
	}
	if !m.Now.IsZero() {
		return m.Now.UTC()
	}
	return time.Now().UTC()
}

func (m lifecycleMeta) nowTime() time.Time {
	if !m.Now.IsZero() {
		return m.Now.UTC()
	}
	return m.eventTime()
}

func nullableInt64Ptr(value *int64) any {
	if value == nil {
		return nil
	}
	return *value
}

func orderTransitionAllowed(from, to domain.OrderStatus) bool {
	switch from {
	case domain.OrderStatusPending:
		return to == domain.OrderStatusProcessing || to == domain.OrderStatusCompleted || to == domain.OrderStatusCancelled
	case domain.OrderStatusProcessing:
		return to == domain.OrderStatusShipped || to == domain.OrderStatusCompleted || to == domain.OrderStatusCancelled
	case domain.OrderStatusShipped:
		return to == domain.OrderStatusDelivered || to == domain.OrderStatusReturned
	case domain.OrderStatusDelivered:
		return to == domain.OrderStatusCompleted || to == domain.OrderStatusReturned
	case domain.OrderStatusCompleted:
		return to == domain.OrderStatusReturned
	default:
		return false
	}
}

// changeOrderItemStockTx applies delta to the stock backing an order item
// (+ restores, - deducts) and records the matching stock audit movement.
// Legacy items that predate variant migration fall back to products.stock_qty.
func changeOrderItemStockTx(ctx context.Context, tx *sql.Tx, item domain.OrderItem, delta int, source, reason, orderID string, now time.Time) error {
	if delta == 0 {
		return nil
	}
	table := "product_variants"
	stockID := item.VariantID
	if stockID == "" {
		table = "products"
		stockID = item.ProductID
	}
	var previousStock int
	if err := tx.QueryRowContext(ctx,
		`SELECT stock_qty FROM `+table+` WHERE id = ?`, stockID,
	).Scan(&previousStock); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return fmt.Errorf("adjust order item %q: item no longer exists", item.SKU)
		}
		return fmt.Errorf("load stock for order item %q: %w", item.SKU, err)
	}
	if previousStock+delta < 0 {
		return fmt.Errorf("%w: requested %d of %q but only %d in stock",
			domain.ErrInsufficientStock, -delta, item.SKU, previousStock)
	}
	nowRaw := formatTime(now)
	if delta < 0 {
		res, err := tx.ExecContext(ctx, `
			UPDATE `+table+`
			SET stock_qty = stock_qty + ?, updated_at = ?
			WHERE id = ? AND stock_qty + ? >= 0`,
			delta, nowRaw, stockID, delta,
		)
		if err != nil {
			return fmt.Errorf("deduct stock for order item %q: %w", item.SKU, err)
		}
		affected, err := res.RowsAffected()
		if err != nil {
			return fmt.Errorf("deduct stock for order item %q: %w", item.SKU, err)
		}
		if affected == 0 {
			return fmt.Errorf("%w: requested %d of %q but only %d in stock",
				domain.ErrInsufficientStock, -delta, item.SKU, previousStock)
		}
	} else {
		if _, err := tx.ExecContext(ctx, `
			UPDATE `+table+`
			SET stock_qty = stock_qty + ?, updated_at = ?
			WHERE id = ?`,
			delta, nowRaw, stockID,
		); err != nil {
			return fmt.Errorf("restore stock for order item %q: %w", item.SKU, err)
		}
	}
	return recordStockMovementTx(ctx, tx, domain.StockMovement{
		VariantID: item.VariantID, ProductID: item.ProductID, ProductName: item.Name,
		VariantLabel: item.VariantLabel, SKU: item.SKU,
		PreviousStock: previousStock, Delta: delta, NewStock: previousStock + delta,
		Source: source, Reason: reason, OrderID: orderID, CreatedAt: now,
	})
}

// UpdateItems replaces the full set of line items on a pending order. Kept
// items retain their snapshotted name, variant and unit price; only quantity
// changes. New lines resolve current catalog data by SKU. Stock is returned for
// removals/decreases and deducted for additions/increases in one transaction,
// with every change recorded in the stock audit ledger.
func (r *OrderRepository) UpdateItems(ctx context.Context, id string, updates []domain.OrderItemUpdate) (*domain.Order, error) {
	var updated *domain.Order
	err := r.store.WithTx(ctx, func(tx *sql.Tx) error {
		order, err := getOrderByID(ctx, tx, id, true)
		if err != nil {
			return err
		}
		if order.Status != domain.OrderStatusPending {
			return fmt.Errorf("%w: cannot edit the items of a %s order", domain.ErrOrderLocked, order.Status)
		}
		if len(updates) == 0 {
			return fmt.Errorf("%w: order must have at least one line item", domain.ErrInvalidOrder)
		}

		existingByID := make(map[string]domain.OrderItem, len(order.Items))
		for _, item := range order.Items {
			existingByID[item.ID] = item
		}
		updatesByItemID := make(map[string]domain.OrderItemUpdate, len(updates))
		newLines := make([]domain.OrderItemUpdate, 0, len(updates))
		for _, update := range updates {
			if update.Quantity <= 0 {
				return fmt.Errorf("%w: quantity must be greater than zero", domain.ErrInvalidOrder)
			}
			update.ItemID = strings.TrimSpace(update.ItemID)
			update.SKU = strings.TrimSpace(update.SKU)
			if update.ItemID == "" {
				if update.SKU == "" {
					return fmt.Errorf("%w: SKU is required", domain.ErrInvalidSKU)
				}
				newLines = append(newLines, update)
				continue
			}
			if _, ok := existingByID[update.ItemID]; !ok {
				return fmt.Errorf("%w: order item %q does not belong to this order", domain.ErrInvalidOrder, update.ItemID)
			}
			if _, dup := updatesByItemID[update.ItemID]; dup {
				return fmt.Errorf("%w: order item %q is duplicated", domain.ErrInvalidOrder, update.ItemID)
			}
			updatesByItemID[update.ItemID] = update
		}

		now := time.Now().UTC()
		nowRaw := formatTime(now)

		// Pass 1: removals and quantity decreases free stock first so those
		// units can satisfy increases or newly added lines in this edit.
		for _, item := range order.Items {
			update, kept := updatesByItemID[item.ID]
			if !kept {
				if err := changeOrderItemStockTx(ctx, tx, item, item.Quantity,
					domain.StockSourceOrderEdit, "Item removed from order", id, now); err != nil {
					return err
				}
				if _, err := tx.ExecContext(ctx,
					`DELETE FROM order_items WHERE id = ? AND order_id = ?`, item.ID, id,
				); err != nil {
					return fmt.Errorf("remove order item %q: %w", item.SKU, err)
				}
				continue
			}
			if update.Quantity < item.Quantity {
				diff := item.Quantity - update.Quantity
				if err := changeOrderItemStockTx(ctx, tx, item, diff,
					domain.StockSourceOrderEdit, "Order quantity changed", id, now); err != nil {
					return err
				}
				if _, err := tx.ExecContext(ctx,
					`UPDATE order_items SET quantity = ? WHERE id = ? AND order_id = ?`,
					update.Quantity, item.ID, id,
				); err != nil {
					return fmt.Errorf("update order item quantity %q: %w", item.SKU, err)
				}
			}
		}

		// Pass 2: quantity increases on kept items keep the original snapshot
		// and unit price while deducting the additional units.
		for _, item := range order.Items {
			update, kept := updatesByItemID[item.ID]
			if !kept || update.Quantity <= item.Quantity {
				continue
			}
			diff := update.Quantity - item.Quantity
			if err := changeOrderItemStockTx(ctx, tx, item, -diff,
				domain.StockSourceOrderEdit, "Order quantity changed", id, now); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx,
				`UPDATE order_items SET quantity = ? WHERE id = ? AND order_id = ?`,
				update.Quantity, item.ID, id,
			); err != nil {
				return fmt.Errorf("update order item quantity %q: %w", item.SKU, err)
			}
		}

		// Pass 3: add new lines resolved from the active catalog.
		for _, update := range newLines {
			variant, product, err := getActiveVariantBySKU(ctx, tx, update.SKU)
			if err != nil {
				if errors.Is(err, domain.ErrNotFound) {
					return fmt.Errorf("%w: SKU %q not found in catalog", domain.ErrInvalidSKU, update.SKU)
				}
				return err
			}
			if !product.IsActive || !variant.IsActive {
				return fmt.Errorf("%w: product %q is not available", domain.ErrInvalidSKU, update.SKU)
			}
			if variant.PriceCents > 0 && int64(update.Quantity) > math.MaxInt64/variant.PriceCents {
				return fmt.Errorf("%w: order total overflow for SKU %q", domain.ErrInvalidOrder, variant.SKU)
			}

			item := domain.OrderItem{
				ID:             uuid.NewString(),
				OrderID:        id,
				ProductID:      product.ID,
				VariantID:      variant.ID,
				SKU:            variant.SKU,
				Name:           product.Name,
				VariantLabel:   variant.Label,
				Quantity:       update.Quantity,
				UnitPriceCents: variant.PriceCents,
			}
			itemOptions := make([]domain.OrderItemOption, 0, len(product.Options))
			for _, option := range product.Options {
				if value := variant.Options[option.Key]; value != "" {
					itemOptions = append(itemOptions, domain.OrderItemOption{
						Key:   option.Key,
						Name:  option.Name,
						Value: value,
					})
				}
			}
			item.VariantOptions = itemOptions

			if err := changeOrderItemStockTx(ctx, tx, item, -item.Quantity,
				domain.StockSourceOrderEdit, "Item added to order", id, now); err != nil {
				return err
			}

			optionsRaw := "[]"
			if len(itemOptions) > 0 {
				data, err := json.Marshal(itemOptions)
				if err != nil {
					return fmt.Errorf("encode order item options: %w", err)
				}
				optionsRaw = string(data)
			}
			if _, err := tx.ExecContext(ctx, `
				INSERT INTO order_items (
					id, order_id, product_id, variant_id, sku, name,
					variant_label, variant_options_json, quantity, unit_price_cents
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				item.ID, item.OrderID, item.ProductID, item.VariantID, item.SKU, item.Name,
				item.VariantLabel, optionsRaw, item.Quantity, item.UnitPriceCents,
			); err != nil {
				return fmt.Errorf("add order item for SKU %q: %w", item.SKU, err)
			}
		}

		// Recompute totals from the persisted lines plus the stored delivery fee.
		var subtotal int64
		if err := tx.QueryRowContext(ctx,
			`SELECT COALESCE(SUM(quantity * unit_price_cents), 0) FROM order_items WHERE order_id = ?`,
			id,
		).Scan(&subtotal); err != nil {
			return fmt.Errorf("sum order items: %w", err)
		}
		if order.DeliveryFeeCents > 0 && subtotal > math.MaxInt64-order.DeliveryFeeCents {
			return fmt.Errorf("%w: order total overflow", domain.ErrInvalidOrder)
		}
		total := subtotal + order.DeliveryFeeCents
		if _, err := tx.ExecContext(ctx,
			`UPDATE orders SET total_cents = ?, updated_at = ? WHERE id = ?`,
			total, nowRaw, id,
		); err != nil {
			return fmt.Errorf("update order total: %w", err)
		}

		updated, err = getOrderByID(ctx, tx, id, true)
		return err
	})
	if err != nil {
		return nil, err
	}
	return updated, nil
}

// ─── Order delivery address helpers ──────────────────────────────────────────

func writeOrderAddressTx(ctx context.Context, tx *sql.Tx, orderID string, addr *domain.OrderAddress, nowRaw string) error {
	attrs := addr.Attributes
	if attrs == nil {
		attrs = make([]domain.OrderAddressAttribute, 0)
	}
	data, err := json.Marshal(attrs)
	if err != nil {
		return fmt.Errorf("encode order address attributes: %w", err)
	}
	args := []any{orderID, addr.Label, addr.Line1, addr.Line2}
	args = append(args, locationColumns(addr.Location)...)
	args = append(args, string(data), nowRaw, nowRaw)
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO order_addresses (
			order_id, label, line1, line2,
			country_code, country_name, country_name_ar,
			governorate_id, governorate_name, governorate_name_ar,
			city_id, city_name, city_name_ar,
			area_id, area_name, area_name_ar, postal_code,
			attributes, created_at, updated_at
		)
		VALUES (?, ?, ?, ?,
			?, ?, ?,
			?, ?, ?,
			?, ?, ?,
			?, ?, ?, ?,
			?, ?, ?)
		ON CONFLICT(order_id) DO UPDATE SET
			label = excluded.label,
			line1 = excluded.line1,
			line2 = excluded.line2,
			country_code = excluded.country_code,
			country_name = excluded.country_name,
			country_name_ar = excluded.country_name_ar,
			governorate_id = excluded.governorate_id,
			governorate_name = excluded.governorate_name,
			governorate_name_ar = excluded.governorate_name_ar,
			city_id = excluded.city_id,
			city_name = excluded.city_name,
			city_name_ar = excluded.city_name_ar,
			area_id = excluded.area_id,
			area_name = excluded.area_name,
			area_name_ar = excluded.area_name_ar,
			postal_code = excluded.postal_code,
			attributes = excluded.attributes,
			updated_at = excluded.updated_at`,
		args...,
	); err != nil {
		return fmt.Errorf("write order address: %w", err)
	}
	return nil
}

func listAddressFieldsTx(ctx context.Context, tx *sql.Tx) ([]domain.AddressFieldDefinition, error) {
	rows, err := tx.QueryContext(ctx,
		`SELECT `+addressFieldColumns+` FROM address_field_definitions ORDER BY sort_order ASC, created_at ASC`)
	if err != nil {
		return nil, fmt.Errorf("list address fields: %w", err)
	}
	defer rows.Close()
	defs := make([]domain.AddressFieldDefinition, 0)
	for rows.Next() {
		f, err := scanAddressField(rows)
		if err != nil {
			return nil, fmt.Errorf("scan address field: %w", err)
		}
		defs = append(defs, *f)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate address fields: %w", err)
	}
	return defs, nil
}

func orderAttrTruthy(value string) bool {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "true", "1", "yes", "on":
		return true
	}
	return false
}

func validateOrderFieldValue(def domain.AddressFieldDefinition, value string) error {
	switch def.FieldType {
	case domain.AddressFieldText:
		if len(value) > 255 {
			return fmt.Errorf("%w: %s must be at most 255 characters", domain.ErrInvalidAddress, def.Name)
		}
	case domain.AddressFieldTextarea:
		if len(value) > 2000 {
			return fmt.Errorf("%w: %s must be at most 2000 characters", domain.ErrInvalidAddress, def.Name)
		}
	case domain.AddressFieldNumber:
		if _, err := strconv.ParseFloat(value, 64); err != nil {
			return fmt.Errorf("%w: %s must be a number", domain.ErrInvalidAddress, def.Name)
		}
	case domain.AddressFieldDropdown:
		valid := false
		for _, option := range def.Options {
			if option == value {
				valid = true
				break
			}
		}
		if !valid {
			return fmt.Errorf("%w: %s has an invalid option", domain.ErrInvalidAddress, def.Name)
		}
	case domain.AddressFieldCheckbox:
		if value != "true" {
			return fmt.Errorf("%w: %s must be true or false", domain.ErrInvalidAddress, def.Name)
		}
	default:
		return fmt.Errorf("%w: unsupported field type", domain.ErrInvalidAddressField)
	}
	return nil
}

func orderAddressAttributes(defs []domain.AddressFieldDefinition, values map[string]string) ([]domain.OrderAddressAttribute, error) {
	byID := make(map[string]domain.AddressFieldDefinition, len(defs))
	for _, def := range defs {
		byID[def.ID] = def
	}
	normalized := make(map[string]string, len(values))
	for fieldID, raw := range values {
		def, ok := byID[fieldID]
		if !ok {
			return nil, fmt.Errorf("%w: unknown address field", domain.ErrInvalidAddress)
		}
		value := strings.TrimSpace(raw)
		if def.FieldType == domain.AddressFieldCheckbox {
			if orderAttrTruthy(value) {
				value = "true"
			} else {
				value = ""
			}
		}
		if value == "" {
			continue
		}
		if err := validateOrderFieldValue(def, value); err != nil {
			return nil, err
		}
		normalized[fieldID] = value
	}
	for _, def := range defs {
		if !def.Enabled || !def.Required {
			continue
		}
		value := normalized[def.ID]
		if def.FieldType == domain.AddressFieldCheckbox {
			if value != "true" {
				return nil, fmt.Errorf("%w: %s is required", domain.ErrInvalidAddress, def.Name)
			}
			continue
		}
		if value == "" {
			return nil, fmt.Errorf("%w: %s is required", domain.ErrInvalidAddress, def.Name)
		}
	}
	attrs := make([]domain.OrderAddressAttribute, 0, len(normalized))
	for _, def := range defs {
		if value := normalized[def.ID]; value != "" {
			attrs = append(attrs, domain.OrderAddressAttribute{
				FieldID: def.ID,
				Name:    def.Name,
				Value:   value,
			})
		}
	}
	return attrs, nil
}

// normalizeShipmentAddressTx validates a frozen shipment address with the same
// rules used for order/customer addresses, including current required custom
// fields and geography integrity.
func normalizeShipmentAddressTx(ctx context.Context, tx *sql.Tx, address *domain.OrderAddress) (*domain.OrderAddress, error) {
	label := strings.TrimSpace(address.Label)
	line1 := strings.TrimSpace(address.Line1)
	line2 := strings.TrimSpace(address.Line2)
	if label != "" && len(label) > 100 {
		return nil, fmt.Errorf("%w: address label must be at most 100 characters", domain.ErrInvalidShipping)
	}
	if line1 == "" {
		return nil, fmt.Errorf("%w: shipping address line 1 is required", domain.ErrInvalidShipping)
	}
	if len(line1) > 255 {
		return nil, fmt.Errorf("%w: shipping address line 1 must be at most 255 characters", domain.ErrInvalidShipping)
	}
	if len(line2) > 255 {
		return nil, fmt.Errorf("%w: shipping address line 2 must be at most 255 characters", domain.ErrInvalidShipping)
	}
	defs, err := listAddressFieldsTx(ctx, tx)
	if err != nil {
		return nil, err
	}
	knownFields := make(map[string]bool, len(defs))
	for _, def := range defs {
		knownFields[def.ID] = true
	}
	values := make(map[string]string, len(address.Attributes))
	historical := make([]domain.OrderAddressAttribute, 0)
	for _, attr := range address.Attributes {
		fieldID := strings.TrimSpace(attr.FieldID)
		value := strings.TrimSpace(attr.Value)
		if value == "" {
			continue
		}
		if fieldID != "" && knownFields[fieldID] {
			values[fieldID] = value
			continue
		}
		// Keep snapshotted values whose field definition was later removed so
		// historical order data is not lost when shipping an old order.
		historical = append(historical, domain.OrderAddressAttribute{
			FieldID: fieldID,
			Name:    strings.TrimSpace(attr.Name),
			Value:   value,
		})
	}
	attrs, err := orderAddressAttributes(defs, values)
	if err != nil {
		return nil, err
	}
	attrs = append(attrs, historical...)
	location, err := resolveAddressLocationTx(ctx, tx, address.Location)
	if err != nil {
		return nil, err
	}
	return &domain.OrderAddress{
		Label:      label,
		Line1:      line1,
		Line2:      line2,
		Location:   location,
		Attributes: attrs,
	}, nil
}

func resolveOrderAddressTx(ctx context.Context, tx *sql.Tx, customerID string, req *domain.OrderAddressRequest) (*domain.OrderAddress, error) {
	if req == nil {
		return nil, nil
	}
	defs, err := listAddressFieldsTx(ctx, tx)
	if err != nil {
		return nil, err
	}

	addressID := strings.TrimSpace(req.AddressID)
	if addressID != "" {
		if customerID == "" {
			return nil, fmt.Errorf("%w: a saved delivery address requires a customer", domain.ErrInvalidAddress)
		}
		var (
			label, line1, line2 string
			location            domain.AddressLocation
		)
		err := tx.QueryRowContext(ctx,
			`SELECT label, line1, line2,
				country_code, country_name, country_name_ar,
				governorate_id, governorate_name, governorate_name_ar,
				city_id, city_name, city_name_ar,
				area_id, area_name, area_name_ar, postal_code
			FROM customer_addresses WHERE id = ? AND customer_id = ?`,
			addressID, customerID,
		).Scan(&label, &line1, &line2,
			&location.CountryCode, &location.CountryName, &location.CountryNameAr,
			&location.GovernorateID, &location.GovernorateName, &location.GovernorateNameAr,
			&location.CityID, &location.CityName, &location.CityNameAr,
			&location.AreaID, &location.AreaName, &location.AreaNameAr, &location.PostalCode)
		if errors.Is(err, sql.ErrNoRows) {
			return nil, fmt.Errorf("%w: saved delivery address not found for this customer", domain.ErrInvalidAddress)
		}
		if err != nil {
			return nil, fmt.Errorf("load customer address: %w", err)
		}
		values := make(map[string]string)
		rows, err := tx.QueryContext(ctx,
			`SELECT field_id, value FROM address_attribute_values WHERE address_id = ? AND value <> ''`, addressID)
		if err != nil {
			return nil, fmt.Errorf("load customer address attributes: %w", err)
		}
		for rows.Next() {
			var fieldID, value string
			if err := rows.Scan(&fieldID, &value); err != nil {
				rows.Close()
				return nil, fmt.Errorf("scan customer address attribute: %w", err)
			}
			values[fieldID] = value
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return nil, fmt.Errorf("iterate customer address attributes: %w", err)
		}
		if err := rows.Close(); err != nil {
			return nil, fmt.Errorf("close customer address attributes: %w", err)
		}
		attrs, err := orderAddressAttributes(defs, values)
		if err != nil {
			return nil, err
		}
		return &domain.OrderAddress{Label: label, Line1: line1, Line2: line2, Location: location, Attributes: attrs}, nil
	}

	label := strings.TrimSpace(req.Label)
	line1 := strings.TrimSpace(req.Line1)
	line2 := strings.TrimSpace(req.Line2)
	if len(label) > 100 {
		return nil, fmt.Errorf("%w: address label must be at most 100 characters", domain.ErrInvalidAddress)
	}
	if line1 == "" {
		return nil, fmt.Errorf("%w: address line 1 is required", domain.ErrInvalidAddress)
	}
	if len(line1) > 255 {
		return nil, fmt.Errorf("%w: address line 1 must be at most 255 characters", domain.ErrInvalidAddress)
	}
	if len(line2) > 255 {
		return nil, fmt.Errorf("%w: address line 2 must be at most 255 characters", domain.ErrInvalidAddress)
	}
	attrs, err := orderAddressAttributes(defs, req.Attributes)
	if err != nil {
		return nil, err
	}
	location, err := resolveAddressLocationTx(ctx, tx, req.Location)
	if err != nil {
		return nil, err
	}
	snapshot := &domain.OrderAddress{Label: label, Line1: line1, Line2: line2, Location: location, Attributes: attrs}
	if customerID != "" {
		if err := saveManualAddressToCustomerTx(ctx, tx, customerID, snapshot); err != nil {
			return nil, err
		}
	}
	return snapshot, nil
}

// saveManualAddressToCustomerTx stores a manually entered order address under
// the linked customer (deduplicated). The first address becomes default;
// existing defaults are left untouched. The order still keeps its own frozen
// snapshot in order_addresses.
func saveManualAddressToCustomerTx(ctx context.Context, tx *sql.Tx, customerID string, addr *domain.OrderAddress) error {
	existing, err := loadAddresses(ctx, tx, customerID)
	if err != nil {
		return err
	}
	desiredAttrs := make(map[string]string, len(addr.Attributes))
	for _, attr := range addr.Attributes {
		if value := strings.TrimSpace(attr.Value); value != "" {
			desiredAttrs[attr.FieldID] = value
		}
	}
	for _, candidate := range existing {
		if strings.TrimSpace(candidate.Label) != strings.TrimSpace(addr.Label) ||
			strings.TrimSpace(candidate.Line1) != strings.TrimSpace(addr.Line1) ||
			strings.TrimSpace(candidate.Line2) != strings.TrimSpace(addr.Line2) ||
			candidate.Location != addr.Location ||
			len(candidate.Attributes) != len(desiredAttrs) {
			continue
		}
		matches := true
		for fieldID, value := range desiredAttrs {
			if candidate.Attributes[fieldID] != value {
				matches = false
				break
			}
		}
		if matches {
			return nil
		}
	}

	now := time.Now().UTC()
	nowRaw := formatTime(now)
	var nextOrder int
	if err := tx.QueryRowContext(ctx,
		`SELECT COALESCE(MAX(sort_order) + 1, 0) FROM customer_addresses WHERE customer_id = ?`,
		customerID,
	).Scan(&nextOrder); err != nil {
		return fmt.Errorf("next customer address order: %w", err)
	}
	addressID := uuid.NewString()
	isDefault := len(existing) == 0
	args := []any{addressID, customerID, strings.TrimSpace(addr.Label), strings.TrimSpace(addr.Line1), strings.TrimSpace(addr.Line2)}
	args = append(args, locationColumns(addr.Location)...)
	args = append(args, boolToInt(isDefault), nextOrder, nowRaw, nowRaw)
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO customer_addresses
			(id, customer_id, label, line1, line2,
				country_code, country_name, country_name_ar,
				governorate_id, governorate_name, governorate_name_ar,
				city_id, city_name, city_name_ar,
				area_id, area_name, area_name_ar, postal_code,
				is_default, sort_order, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?,
			?, ?, ?,
			?, ?, ?,
			?, ?, ?,
			?, ?, ?, ?,
			?, ?, ?, ?)`,
		args...,
	); err != nil {
		return fmt.Errorf("save order address to customer: %w", err)
	}
	for fieldID, value := range desiredAttrs {
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO address_attribute_values (address_id, field_id, value) VALUES (?, ?, ?)`,
			addressID, fieldID, value,
		); err != nil {
			return fmt.Errorf("save customer address attribute: %w", err)
		}
	}
	if _, err := tx.ExecContext(ctx,
		`UPDATE customers SET updated_at = ? WHERE id = ?`, nowRaw, customerID,
	); err != nil {
		return fmt.Errorf("touch customer: %w", err)
	}
	return nil
}
