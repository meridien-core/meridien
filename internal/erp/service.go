// Package erp implements the transactional ERP core: catalog management,
// stock adjustments and order placement. Pricing is always resolved from the
// catalog by the service/repository layer — callers only submit SKU + quantity.
package erp

import (
	"context"
	"fmt"
	"strings"

	"github.com/meridien-engine/meridien-desktop/internal/domain"
)

const maxLineQuantity = 1_000_000

// Service orchestrates catalog and order use cases.
type Service struct {
	products domain.ProductRepository
	orders   domain.OrderRepository
}

func NewService(products domain.ProductRepository, orders domain.OrderRepository) *Service {
	return &Service{products: products, orders: orders}
}

// ─── Products ────────────────────────────────────────────────────────────────

func (s *Service) ListProducts(ctx context.Context, query string, includeInactive bool) ([]domain.Product, error) {
	return s.products.List(ctx, strings.TrimSpace(query), includeInactive)
}

func (s *Service) GetProduct(ctx context.Context, id string) (*domain.Product, error) {
	if strings.TrimSpace(id) == "" {
		return nil, fmt.Errorf("%w: product id is required", domain.ErrInvalidProduct)
	}
	return s.products.GetByID(ctx, id)
}

// CreateProduct validates a new catalog product and its variants and persists them.
func (s *Service) CreateProduct(ctx context.Context, p *domain.Product) (*domain.Product, error) {
	if p == nil {
		return nil, fmt.Errorf("%w: product is required", domain.ErrInvalidProduct)
	}
	clean := *p
	clean.ID = ""
	clean.Variants = append([]domain.ProductVariant(nil), p.Variants...)
	for i := range clean.Variants {
		clean.Variants[i].ID = ""
		clean.Variants[i].ProductID = ""
	}
	if err := normalizeProduct(&clean); err != nil {
		return nil, err
	}
	return s.products.Create(ctx, &clean)
}

// UpdateProduct validates editable product, option, variant and stock fields.
// Stock changes computed by the repository are recorded in the audit ledger.
func (s *Service) UpdateProduct(ctx context.Context, p *domain.Product) (*domain.Product, error) {
	if p == nil || strings.TrimSpace(p.ID) == "" {
		return nil, fmt.Errorf("%w: product id is required", domain.ErrInvalidProduct)
	}
	clean := *p
	clean.ID = strings.TrimSpace(clean.ID)
	clean.Variants = append([]domain.ProductVariant(nil), p.Variants...)
	for i := range clean.Variants {
		clean.Variants[i].ID = strings.TrimSpace(clean.Variants[i].ID)
	}
	if err := normalizeProduct(&clean); err != nil {
		return nil, err
	}
	return s.products.Update(ctx, &clean)
}

func normalizeOptionKey(raw string) string {
	s := strings.ToLower(strings.TrimSpace(raw))
	var b strings.Builder
	for _, r := range s {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			b.WriteRune(r)
		}
	}
	key := b.String()
	if len(key) > 40 {
		key = key[:40]
	}
	return key
}

func slugifyOptionKey(name string) string {
	s := strings.ToLower(strings.TrimSpace(name))
	var b strings.Builder
	lastDash := false
	for _, r := range s {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '_' {
			b.WriteRune(r)
			lastDash = false
			continue
		}
		if !lastDash && b.Len() > 0 {
			b.WriteByte('-')
			lastDash = true
		}
	}
	key := strings.Trim(b.String(), "-")
	if len(key) > 40 {
		key = strings.TrimRight(key[:40], "-")
	}
	return key
}

func normalizeProduct(p *domain.Product) error {
	p.Name = strings.TrimSpace(p.Name)
	p.Description = strings.TrimSpace(p.Description)
	if p.Name == "" {
		return fmt.Errorf("%w: name is required", domain.ErrInvalidProduct)
	}
	if len(p.Name) > 255 {
		return fmt.Errorf("%w: name must be at most 255 characters", domain.ErrInvalidProduct)
	}
	if len(p.Description) > 4000 {
		return fmt.Errorf("%w: description must be at most 4000 characters", domain.ErrInvalidProduct)
	}
	if len(p.Options) > 3 {
		return fmt.Errorf("%w: a product can have at most 3 options", domain.ErrInvalidProduct)
	}

	seenNames := make(map[string]bool, len(p.Options))
	seenKeys := make(map[string]bool, len(p.Options))
	options := make([]domain.ProductOption, 0, len(p.Options))
	for i, rawOpt := range p.Options {
		name := strings.TrimSpace(rawOpt.Name)
		if name == "" {
			return fmt.Errorf("%w: option %d needs a name", domain.ErrInvalidProduct, i+1)
		}
		if len(name) > 100 {
			return fmt.Errorf("%w: option name must be at most 100 characters", domain.ErrInvalidProduct)
		}
		nameKey := strings.ToLower(name)
		if seenNames[nameKey] {
			return fmt.Errorf("%w: option name %q is duplicated", domain.ErrInvalidProduct, name)
		}
		seenNames[nameKey] = true

		values := make([]string, 0, len(rawOpt.Values))
		seenValues := make(map[string]bool, len(rawOpt.Values))
		for _, rawValue := range rawOpt.Values {
			value := strings.TrimSpace(rawValue)
			if value == "" {
				continue
			}
			if len(value) > 100 {
				return fmt.Errorf("%w: option values must be at most 100 characters", domain.ErrInvalidProduct)
			}
			valueKey := strings.ToLower(value)
			if seenValues[valueKey] {
				continue
			}
			seenValues[valueKey] = true
			values = append(values, value)
		}
		if len(values) == 0 {
			return fmt.Errorf("%w: option %q needs at least one value", domain.ErrInvalidProduct, name)
		}
		key := normalizeOptionKey(rawOpt.Key)
		if key == "" {
			key = slugifyOptionKey(name)
		}
		if key == "" {
			key = fmt.Sprintf("option-%d", i+1)
		}
		baseKey := key
		for n := 2; seenKeys[key]; n++ {
			key = fmt.Sprintf("%s-%d", baseKey, n)
		}
		seenKeys[key] = true
		options = append(options, domain.ProductOption{Key: key, Name: name, Values: values})
	}
	p.Options = options

	if len(p.Variants) == 0 {
		return fmt.Errorf("%w: at least one variant is required", domain.ErrInvalidProduct)
	}
	if len(options) == 0 && len(p.Variants) != 1 {
		return fmt.Errorf("%w: a simple product must have exactly one variant", domain.ErrInvalidProduct)
	}

	seenSKUs := make(map[string]bool, len(p.Variants))
	seenCombos := make(map[string]bool, len(p.Variants))
	variants := make([]domain.ProductVariant, 0, len(p.Variants))
	for i, rawVariant := range p.Variants {
		v := rawVariant
		v.ID = strings.TrimSpace(v.ID)
		v.SKU = strings.TrimSpace(v.SKU)
		if v.SKU == "" {
			return fmt.Errorf("%w: SKU is required for variant %d", domain.ErrInvalidProduct, i+1)
		}
		if len(v.SKU) > 100 {
			return fmt.Errorf("%w: SKU must be at most 100 characters", domain.ErrInvalidProduct)
		}
		skuKey := strings.ToLower(v.SKU)
		if seenSKUs[skuKey] {
			return fmt.Errorf("%w: SKU %q already exists", domain.ErrDuplicateSKU, v.SKU)
		}
		seenSKUs[skuKey] = true
		if v.PriceCents < 0 {
			return fmt.Errorf("%w: price cannot be negative", domain.ErrInvalidProduct)
		}
		if v.StockQty < 0 {
			return fmt.Errorf("%w: stock cannot be negative", domain.ErrInvalidProduct)
		}

		if len(options) == 0 {
			if len(v.Options) > 0 {
				return fmt.Errorf("%w: a simple product variant cannot select options", domain.ErrInvalidProduct)
			}
			v.Options = map[string]string{}
			v.Label = ""
		} else {
			if len(v.Options) != len(options) {
				return fmt.Errorf("%w: every variant must select a value for each option", domain.ErrInvalidProduct)
			}
			cleanOptions := make(map[string]string, len(options))
			labelParts := make([]string, 0, len(options))
			comboParts := make([]string, 0, len(options))
			for _, opt := range options {
				raw, ok := v.Options[opt.Key]
				if !ok {
					return fmt.Errorf("%w: variant %d is missing option %q", domain.ErrInvalidProduct, i+1, opt.Name)
				}
				value := strings.TrimSpace(raw)
				canonical := ""
				for _, allowed := range opt.Values {
					if allowed == value {
						canonical = allowed
						break
					}
				}
				if canonical == "" {
					for _, allowed := range opt.Values {
						if strings.EqualFold(allowed, value) {
							canonical = allowed
							break
						}
					}
				}
				if canonical == "" {
					return fmt.Errorf("%w: %q is not a valid value for option %q", domain.ErrInvalidProduct, value, opt.Name)
				}
				cleanOptions[opt.Key] = canonical
				labelParts = append(labelParts, canonical)
				comboParts = append(comboParts, strings.ToLower(canonical))
			}
			comboKey := strings.Join(comboParts, "\x1f")
			if seenCombos[comboKey] {
				return fmt.Errorf("%w: duplicate variant combination %q", domain.ErrInvalidProduct, strings.Join(labelParts, " / "))
			}
			seenCombos[comboKey] = true
			v.Options = cleanOptions
			v.Label = strings.Join(labelParts, " / ")
		}
		v.SortOrder = i
		variants = append(variants, v)
	}
	p.Variants = variants
	return nil
}

func (s *Service) ArchiveProduct(ctx context.Context, id string) error {
	if strings.TrimSpace(id) == "" {
		return domain.ErrNotFound
	}
	return s.products.Archive(ctx, id)
}

// ─── Orders ──────────────────────────────────────────────────────────────────

// PlaceOrder validates the command, merges duplicate SKU lines and delegates
// the atomic stock-decrement + order-insert transaction to the repository.
func (s *Service) PlaceOrder(ctx context.Context, cmd domain.PlaceOrderCommand) (*domain.Order, error) {
	if len(cmd.Lines) == 0 {
		return nil, fmt.Errorf("%w: order must have at least one line item", domain.ErrInvalidOrder)
	}
	if cmd.DeliveryFeeCents < 0 {
		return nil, fmt.Errorf("%w: delivery fee cannot be negative", domain.ErrInvalidOrder)
	}

	method := strings.ToLower(strings.TrimSpace(cmd.ShippingMethod))
	if method == "" {
		if cmd.DeliveryFeeCents > 0 {
			method = domain.ShippingMethodFixed
		} else {
			method = domain.ShippingMethodFree
		}
	}
	switch method {
	case domain.ShippingMethodFree:
		cmd.DeliveryFeeCents = 0
		cmd.ShippingProviderCode = ""
		cmd.ShippingProviderName = ""
		cmd.ShippingRegionID = ""
		cmd.ShippingRegionName = ""
		cmd.ShippingRegionNameAr = ""
		cmd.ShippingZoneID = ""
		cmd.ShippingZoneName = ""
		cmd.ShippingZoneNameAr = ""
		cmd.ShippingAreaID = ""
		cmd.ShippingAreaName = ""
		cmd.ShippingAreaNameAr = ""
	case domain.ShippingMethodFixed:
		cmd.ShippingProviderCode = ""
		cmd.ShippingProviderName = ""
		cmd.ShippingRegionID = ""
		cmd.ShippingRegionName = ""
		cmd.ShippingRegionNameAr = ""
		cmd.ShippingZoneID = ""
		cmd.ShippingZoneName = ""
		cmd.ShippingZoneNameAr = ""
		cmd.ShippingAreaID = ""
		cmd.ShippingAreaName = ""
		cmd.ShippingAreaNameAr = ""
	default:
		return nil, fmt.Errorf("%w: unknown shipping method %q", domain.ErrInvalidOrder, method)
	}
	cmd.ShippingMethod = method
	if cmd.DeliveryFeeCents > 0 && cmd.DeliveryAddress == nil {
		return nil, fmt.Errorf("%w: delivery fee requires a delivery address", domain.ErrInvalidOrder)
	}

	merged := make([]domain.OrderLine, 0, len(cmd.Lines))
	index := make(map[string]int, len(cmd.Lines))
	for _, line := range cmd.Lines {
		sku := strings.TrimSpace(line.SKU)
		if sku == "" {
			return nil, fmt.Errorf("%w: SKU is required", domain.ErrInvalidSKU)
		}
		if line.Quantity <= 0 {
			return nil, fmt.Errorf("%w: quantity must be greater than zero for SKU %q", domain.ErrInvalidOrder, sku)
		}
		if line.Quantity > maxLineQuantity {
			return nil, fmt.Errorf("%w: quantity too large for SKU %q", domain.ErrInvalidOrder, sku)
		}
		key := strings.ToLower(sku)
		if i, ok := index[key]; ok {
			total := merged[i].Quantity + line.Quantity
			if total > maxLineQuantity {
				return nil, fmt.Errorf("%w: quantity too large for SKU %q", domain.ErrInvalidOrder, sku)
			}
			merged[i].Quantity = total
			continue
		}
		index[key] = len(merged)
		merged = append(merged, domain.OrderLine{SKU: sku, Quantity: line.Quantity})
	}

	cmd.CustomerID = strings.TrimSpace(cmd.CustomerID)
	cmd.Notes = strings.TrimSpace(cmd.Notes)
	cmd.Lines = merged
	cmd.PaymentMethod = strings.ToLower(strings.TrimSpace(cmd.PaymentMethod))
	cmd.PaymentStatus = strings.ToLower(strings.TrimSpace(cmd.PaymentStatus))
	if cmd.PaymentMethod == "" && cmd.PaymentStatus != "" {
		return nil, fmt.Errorf("%w: payment method is required when a payment status is set", domain.ErrInvalidOrder)
	}
	if cmd.PaymentMethod != "" {
		if !domain.ValidPaymentMethod(cmd.PaymentMethod) {
			return nil, fmt.Errorf("%w: unknown payment method %q", domain.ErrInvalidOrder, cmd.PaymentMethod)
		}
		if cmd.PaymentStatus == "" {
			if cmd.PaymentMethod == domain.PaymentMethodCOD {
				cmd.PaymentStatus = domain.PaymentStatusUnpaid
			} else {
				cmd.PaymentStatus = domain.PaymentStatusPaid
			}
		}
		if !domain.ValidPaymentStatus(cmd.PaymentStatus) {
			return nil, fmt.Errorf("%w: unknown payment status %q", domain.ErrInvalidOrder, cmd.PaymentStatus)
		}
		if (cmd.PaymentStatus == domain.PaymentStatusCODCollected || cmd.PaymentStatus == domain.PaymentStatusSettled) &&
			cmd.PaymentMethod != domain.PaymentMethodCOD {
			return nil, fmt.Errorf("%w: payment status %q requires cash on delivery", domain.ErrInvalidOrder, cmd.PaymentStatus)
		}
	}

	order, err := s.orders.PlaceOrder(ctx, cmd)
	if err != nil {
		return nil, err
	}
	return order, nil
}

func (s *Service) GetOrder(ctx context.Context, id string) (*domain.Order, error) {
	if strings.TrimSpace(id) == "" {
		return nil, domain.ErrNotFound
	}
	return s.orders.GetByID(ctx, id)
}

func (s *Service) ListOrders(ctx context.Context, query, status string, limit, offset int) ([]domain.Order, int, error) {
	status = strings.ToLower(strings.TrimSpace(status))
	if status != "" && !validStatus(domain.OrderStatus(status)) {
		return nil, 0, fmt.Errorf("%w: unknown status filter %q", domain.ErrInvalidOrder, status)
	}
	if limit <= 0 {
		limit = 50
	}
	if limit > 200 {
		limit = 200
	}
	if offset < 0 {
		offset = 0
	}
	return s.orders.List(ctx, strings.TrimSpace(query), status, limit, offset)
}

func (s *Service) ListOrdersByCustomer(ctx context.Context, customerID string) ([]domain.Order, error) {
	if strings.TrimSpace(customerID) == "" {
		return []domain.Order{}, nil
	}
	return s.orders.ListByCustomer(ctx, customerID)
}

// ListReadyToShip returns every resolved processing order for shipping export.
func (s *Service) ListReadyToShip(ctx context.Context) ([]domain.Order, error) {
	return s.orders.ListReadyToShip(ctx)
}

// ListShippingQueue returns one server-side page of the Shipping workspace and
// authoritative counts for every virtual tab.
func (s *Service) ListShippingQueue(ctx context.Context, filter domain.ShippingQueueFilter) (*domain.ShippingQueuePage, error) {
	view := domain.ShippingQueueView(strings.ToLower(strings.TrimSpace(string(filter.View))))
	if view == "" {
		view = domain.ShippingViewNeeds
	}
	switch view {
	case domain.ShippingViewNeeds, domain.ShippingViewReady,
		domain.ShippingViewShipped, domain.ShippingViewAll:
	default:
		return nil, fmt.Errorf("%w: unknown shipping view %q", domain.ErrInvalidOrder, filter.View)
	}
	if filter.Page <= 0 {
		filter.Page = 1
	}
	if filter.PageSize <= 0 {
		filter.PageSize = 50
	}
	if filter.PageSize > 200 {
		filter.PageSize = 200
	}
	filter.View = view
	filter.Query = strings.TrimSpace(filter.Query)
	page, err := s.orders.ListShippingQueue(ctx, filter)
	if err != nil {
		return nil, err
	}
	return &page, nil
}

// ListSettlementQueue returns one server-side page of COD orders awaiting
// carrier settlement plus the matching total amount.
func (s *Service) ListSettlementQueue(ctx context.Context, filter domain.SettlementQueueFilter) (*domain.SettlementQueuePage, error) {
	if filter.Page <= 0 {
		filter.Page = 1
	}
	if filter.PageSize <= 0 {
		filter.PageSize = 50
	}
	if filter.PageSize > 200 {
		filter.PageSize = 200
	}
	filter.Query = strings.TrimSpace(filter.Query)
	page, err := s.orders.ListSettlementQueue(ctx, filter)
	if err != nil {
		return nil, err
	}
	return &page, nil
}

func validStatus(status domain.OrderStatus) bool {
	switch status {
	case domain.OrderStatusPending, domain.OrderStatusProcessing,
		domain.OrderStatusShipped, domain.OrderStatusDelivered,
		domain.OrderStatusCompleted, domain.OrderStatusCancelled,
		domain.OrderStatusReturned:
		return true
	default:
		return false
	}
}

// UpdateOrderCustomer attaches an order to a customer, or detaches it to make
// it a walk-in order. Useful for correcting misattributed orders after checkout.
func (s *Service) UpdateOrderCustomer(ctx context.Context, id, customerID string) (*domain.Order, error) {
	if strings.TrimSpace(id) == "" {
		return nil, domain.ErrNotFound
	}
	return s.orders.SetCustomer(ctx, strings.TrimSpace(id), strings.TrimSpace(customerID))
}

// UpdateOrderAddress sets the delivery address snapshot for a pending order.
// A nil request clears the delivery address.
func (s *Service) UpdateOrderAddress(ctx context.Context, id string, req *domain.OrderAddressRequest) (*domain.Order, error) {
	if strings.TrimSpace(id) == "" {
		return nil, domain.ErrNotFound
	}
	return s.orders.SetAddress(ctx, strings.TrimSpace(id), req)
}

// ShipOrder freezes the selected carrier destination and address snapshot on
// the order. It does not change the customer-facing delivery fee or order
// accounting; those remain separate from carrier shipment assignment.
func (s *Service) ShipOrder(ctx context.Context, shipment *domain.OrderShipment) (*domain.Order, error) {
	if shipment == nil {
		return nil, fmt.Errorf("%w: shipment is required", domain.ErrInvalidShipping)
	}
	shipment.OrderID = strings.TrimSpace(shipment.OrderID)
	if shipment.OrderID == "" {
		return nil, fmt.Errorf("%w: order id is required", domain.ErrInvalidShipping)
	}
	return s.orders.SetShipment(ctx, shipment)
}

// UpdateShipmentDetails records tracking/AWB and optional actual carrier cost.
func (s *Service) UpdateShipmentDetails(ctx context.Context, orderID, trackingNumber string, actualCostCents *int64) (*domain.Order, error) {
	orderID = strings.TrimSpace(orderID)
	if orderID == "" {
		return nil, domain.ErrNotFound
	}
	return s.orders.UpdateShipmentDetails(ctx, orderID, trackingNumber, actualCostCents)
}

// RecordShipmentEvent appends one manual carrier-progress event.
func (s *Service) RecordShipmentEvent(ctx context.Context, orderID, status, note string) (*domain.Order, error) {
	orderID = strings.TrimSpace(orderID)
	if orderID == "" {
		return nil, domain.ErrNotFound
	}
	return s.orders.RecordShipmentEvent(ctx, orderID, status, note)
}

// UpdateOrderPayment records the payment method and collection status.
func (s *Service) UpdateOrderPayment(ctx context.Context, orderID, method, status string) (*domain.Order, error) {
	orderID = strings.TrimSpace(orderID)
	if orderID == "" {
		return nil, domain.ErrNotFound
	}
	return s.orders.SetPayment(ctx, orderID, method, status)
}

// ListAwaitingSettlement returns delivered/completed COD orders not settled.
func (s *Service) ListAwaitingSettlement(ctx context.Context) ([]domain.Order, error) {
	return s.orders.ListAwaitingSettlement(ctx)
}

// SettleCODOrder marks one eligible COD order as settled by the carrier.
func (s *Service) SettleCODOrder(ctx context.Context, orderID string) (*domain.Order, error) {
	orderID = strings.TrimSpace(orderID)
	if orderID == "" {
		return nil, domain.ErrNotFound
	}
	return s.orders.SettleCOD(ctx, orderID)
}

// SettleCODOrders settles each selected COD order independently and reports
// per-order skip reasons instead of failing the whole batch.
func (s *Service) SettleCODOrders(ctx context.Context, ids []string) ([]domain.Order, []domain.OrderStatusSkip, error) {
	updated := make([]domain.Order, 0, len(ids))
	skipped := make([]domain.OrderStatusSkip, 0)
	seen := make(map[string]bool, len(ids))
	for _, rawID := range ids {
		id := strings.TrimSpace(rawID)
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		order, err := s.orders.SettleCOD(ctx, id)
		if err != nil {
			skipped = append(skipped, domain.OrderStatusSkip{OrderID: id, Reason: err.Error()})
			continue
		}
		updated = append(updated, *order)
	}
	return updated, skipped, nil
}

// UpdateOrderDeliveryFee changes the fee on a pending order that has a
// delivery address. Clearing the address clears the fee.
func (s *Service) UpdateOrderDeliveryFee(ctx context.Context, id string, feeCents int64) (*domain.Order, error) {
	if strings.TrimSpace(id) == "" {
		return nil, domain.ErrNotFound
	}
	if feeCents < 0 {
		return nil, fmt.Errorf("%w: delivery fee cannot be negative", domain.ErrInvalidOrder)
	}
	return s.orders.SetDeliveryFee(ctx, strings.TrimSpace(id), feeCents)
}

// UpdateOrderItems replaces the line items on a pending order, adjusting stock
// and recording the changes in the stock audit ledger.
func (s *Service) UpdateOrderItems(ctx context.Context, id string, items []domain.OrderItemUpdate) (*domain.Order, error) {
	if strings.TrimSpace(id) == "" {
		return nil, domain.ErrNotFound
	}
	if len(items) == 0 {
		return nil, fmt.Errorf("%w: order must have at least one line item", domain.ErrInvalidOrder)
	}
	clean := make([]domain.OrderItemUpdate, 0, len(items))
	seen := make(map[string]bool, len(items))
	for _, item := range items {
		item.ItemID = strings.TrimSpace(item.ItemID)
		item.SKU = strings.TrimSpace(item.SKU)
		if item.Quantity <= 0 {
			return nil, fmt.Errorf("%w: quantity must be greater than zero", domain.ErrInvalidOrder)
		}
		if item.Quantity > maxLineQuantity {
			return nil, fmt.Errorf("%w: quantity too large", domain.ErrInvalidOrder)
		}
		if item.ItemID != "" {
			if seen[item.ItemID] {
				return nil, fmt.Errorf("%w: order item %q is duplicated", domain.ErrInvalidOrder, item.ItemID)
			}
			seen[item.ItemID] = true
		} else if item.SKU == "" {
			return nil, fmt.Errorf("%w: SKU is required", domain.ErrInvalidSKU)
		}
		clean = append(clean, item)
	}
	return s.orders.UpdateItems(ctx, strings.TrimSpace(id), clean)
}

// UpdateOrderStatus delegates to the transaction that validates transitions
// and restores stock exactly once when a pending order is cancelled.
func (s *Service) UpdateOrderStatus(ctx context.Context, id string, status domain.OrderStatus) (*domain.Order, error) {
	if strings.TrimSpace(id) == "" {
		return nil, domain.ErrNotFound
	}
	if !validStatus(status) {
		return nil, fmt.Errorf("%w: unknown status %q", domain.ErrInvalidOrder, status)
	}
	return s.orders.UpdateStatus(ctx, id, status)
}

// UpdateOrdersStatus applies one status transition independently to each
// selected order, returning successful updates and explicit skip reasons.
func (s *Service) UpdateOrdersStatus(ctx context.Context, ids []string, status domain.OrderStatus) ([]domain.Order, []domain.OrderStatusSkip, error) {
	if !validStatus(status) {
		return nil, nil, fmt.Errorf("%w: unknown status %q", domain.ErrInvalidOrder, status)
	}
	updated := make([]domain.Order, 0, len(ids))
	skipped := make([]domain.OrderStatusSkip, 0)
	seen := make(map[string]bool, len(ids))
	for _, rawID := range ids {
		id := strings.TrimSpace(rawID)
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		order, err := s.orders.UpdateStatus(ctx, id, status)
		if err != nil {
			skipped = append(skipped, domain.OrderStatusSkip{OrderID: id, Reason: err.Error()})
			continue
		}
		updated = append(updated, *order)
	}
	return updated, skipped, nil
}
