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

// CreateProduct validates a new catalog product and persists it.
func (s *Service) CreateProduct(ctx context.Context, p *domain.Product) (*domain.Product, error) {
	if p == nil {
		return nil, fmt.Errorf("%w: product is required", domain.ErrInvalidProduct)
	}
	clean := *p
	clean.ID = ""
	clean.SKU = strings.TrimSpace(clean.SKU)
	clean.Name = strings.TrimSpace(clean.Name)
	clean.Description = strings.TrimSpace(clean.Description)
	if err := validateProduct(&clean); err != nil {
		return nil, err
	}
	return s.products.Create(ctx, &clean)
}

// UpdateProduct validates editable product fields (stock is changed only via
// AdjustStock so stock movements are explicit).
func (s *Service) UpdateProduct(ctx context.Context, p *domain.Product) (*domain.Product, error) {
	if p == nil || strings.TrimSpace(p.ID) == "" {
		return nil, fmt.Errorf("%w: product id is required", domain.ErrInvalidProduct)
	}
	clean := *p
	clean.ID = strings.TrimSpace(clean.ID)
	clean.SKU = strings.TrimSpace(clean.SKU)
	clean.Name = strings.TrimSpace(clean.Name)
	clean.Description = strings.TrimSpace(clean.Description)
	if err := validateProduct(&clean); err != nil {
		return nil, err
	}
	return s.products.Update(ctx, &clean)
}

func validateProduct(p *domain.Product) error {
	if p.SKU == "" {
		return fmt.Errorf("%w: SKU is required", domain.ErrInvalidProduct)
	}
	if len(p.SKU) > 100 {
		return fmt.Errorf("%w: SKU must be at most 100 characters", domain.ErrInvalidProduct)
	}
	if p.Name == "" {
		return fmt.Errorf("%w: name is required", domain.ErrInvalidProduct)
	}
	if len(p.Name) > 255 {
		return fmt.Errorf("%w: name must be at most 255 characters", domain.ErrInvalidProduct)
	}
	if p.PriceCents < 0 {
		return fmt.Errorf("%w: price cannot be negative", domain.ErrInvalidProduct)
	}
	if p.StockQty < 0 {
		return fmt.Errorf("%w: stock cannot be negative", domain.ErrInvalidProduct)
	}
	return nil
}

func (s *Service) ArchiveProduct(ctx context.Context, id string) error {
	if strings.TrimSpace(id) == "" {
		return domain.ErrNotFound
	}
	return s.products.Archive(ctx, id)
}

func (s *Service) AdjustStock(ctx context.Context, id string, delta int) (*domain.Product, error) {
	if strings.TrimSpace(id) == "" {
		return nil, domain.ErrNotFound
	}
	if delta == 0 {
		return s.products.GetByID(ctx, id)
	}
	return s.products.AdjustStock(ctx, id, delta)
}

// ─── Orders ──────────────────────────────────────────────────────────────────

// PlaceOrder validates the command, merges duplicate SKU lines and delegates
// the atomic stock-decrement + order-insert transaction to the repository.
func (s *Service) PlaceOrder(ctx context.Context, cmd domain.PlaceOrderCommand) (*domain.Order, error) {
	if len(cmd.Lines) == 0 {
		return nil, fmt.Errorf("%w: order must have at least one line item", domain.ErrInvalidOrder)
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
		if i, ok := index[sku]; ok {
			total := merged[i].Quantity + line.Quantity
			if total > maxLineQuantity {
				return nil, fmt.Errorf("%w: quantity too large for SKU %q", domain.ErrInvalidOrder, sku)
			}
			merged[i].Quantity = total
			continue
		}
		index[sku] = len(merged)
		merged = append(merged, domain.OrderLine{SKU: sku, Quantity: line.Quantity})
	}

	cmd.CustomerID = strings.TrimSpace(cmd.CustomerID)
	cmd.Notes = strings.TrimSpace(cmd.Notes)
	cmd.Lines = merged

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

func validStatus(status domain.OrderStatus) bool {
	switch status {
	case domain.OrderStatusPending, domain.OrderStatusCompleted, domain.OrderStatusCancelled:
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
