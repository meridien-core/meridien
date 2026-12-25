package erp_test

import (
	"context"
	"errors"
	"testing"

	"github.com/meridien-engine/meridien-desktop/internal/domain"
	"github.com/meridien-engine/meridien-desktop/internal/erp"
)

type stubProductRepo struct {
	created *domain.Product
	updated *domain.Product
	gotID   string
	listN   int
}

func (s *stubProductRepo) List(_ context.Context, _ string, _ bool) ([]domain.Product, error) {
	return nil, nil
}
func (s *stubProductRepo) GetByID(_ context.Context, id string) (*domain.Product, error) {
	s.gotID = id
	return &domain.Product{ID: id}, nil
}
func (s *stubProductRepo) GetBySKU(_ context.Context, _ string) (*domain.Product, error) {
	return nil, domain.ErrNotFound
}
func (s *stubProductRepo) Create(_ context.Context, p *domain.Product) (*domain.Product, error) {
	s.created = p
	return p, nil
}
func (s *stubProductRepo) Update(_ context.Context, p *domain.Product) (*domain.Product, error) {
	s.updated = p
	return p, nil
}
func (s *stubProductRepo) Archive(_ context.Context, _ string) error { return nil }
func (s *stubProductRepo) AdjustStock(_ context.Context, _ string, _ int) (*domain.Product, error) {
	return nil, nil
}

type stubOrderRepo struct {
	placed *domain.PlaceOrderCommand
	status *domain.OrderStatus
}

func (s *stubOrderRepo) List(_ context.Context, _, _ string, _, _ int) ([]domain.Order, int, error) {
	return nil, 0, nil
}
func (s *stubOrderRepo) GetByID(_ context.Context, _ string) (*domain.Order, error) {
	return &domain.Order{}, nil
}
func (s *stubOrderRepo) ListByCustomer(_ context.Context, _ string) ([]domain.Order, error) {
	return nil, nil
}
func (s *stubOrderRepo) PlaceOrder(_ context.Context, cmd domain.PlaceOrderCommand) (*domain.Order, error) {
	s.placed = &cmd
	return &domain.Order{ID: "order-1", TotalCents: 100}, nil
}
func (s *stubOrderRepo) UpdateStatus(_ context.Context, _ string, status domain.OrderStatus) (*domain.Order, error) {
	s.status = &status
	return &domain.Order{ID: "order-1", Status: status}, nil
}
func (s *stubOrderRepo) SetCustomer(_ context.Context, orderID, customerID string) (*domain.Order, error) {
	return &domain.Order{ID: orderID, CustomerID: customerID}, nil
}
func (s *stubOrderRepo) SetAddress(_ context.Context, orderID string, req *domain.OrderAddressRequest) (*domain.Order, error) {
	return &domain.Order{ID: orderID}, nil
}

func TestPlaceOrderMergesLinesAndValidates(t *testing.T) {
	ctx := context.Background()
	products := &stubProductRepo{}
	orders := &stubOrderRepo{}
	svc := erp.NewService(products, orders)

	_, err := svc.PlaceOrder(ctx, domain.PlaceOrderCommand{})
	if !errors.Is(err, domain.ErrInvalidOrder) {
		t.Fatalf("empty order: expected ErrInvalidOrder, got %v", err)
	}
	_, err = svc.PlaceOrder(ctx, domain.PlaceOrderCommand{Lines: []domain.OrderLine{{SKU: "A", Quantity: 0}}})
	if !errors.Is(err, domain.ErrInvalidOrder) {
		t.Fatalf("zero qty: expected ErrInvalidOrder, got %v", err)
	}
	_, err = svc.PlaceOrder(ctx, domain.PlaceOrderCommand{Lines: []domain.OrderLine{{SKU: "  ", Quantity: 1}}})
	if !errors.Is(err, domain.ErrInvalidSKU) {
		t.Fatalf("blank sku: expected ErrInvalidSKU, got %v", err)
	}

	order, err := svc.PlaceOrder(ctx, domain.PlaceOrderCommand{
		CustomerID: " cust-1 ",
		Notes:      "  leave at door ",
		Lines: []domain.OrderLine{
			{SKU: " A ", Quantity: 2},
			{SKU: "A", Quantity: 3},
			{SKU: "B", Quantity: 1},
		},
	})
	if err != nil || order.ID != "order-1" {
		t.Fatalf("place order: %+v, %v", order, err)
	}
	if orders.placed == nil {
		t.Fatal("repository was not called")
	}
	cmd := *orders.placed
	if cmd.CustomerID != "cust-1" || cmd.Notes != "leave at door" {
		t.Fatalf("command not trimmed: %+v", cmd)
	}
	if len(cmd.Lines) != 2 || cmd.Lines[0].SKU != "A" || cmd.Lines[0].Quantity != 5 || cmd.Lines[1].SKU != "B" {
		t.Fatalf("duplicate lines not merged: %+v", cmd.Lines)
	}
}

func TestProductAndOrderValidation(t *testing.T) {
	ctx := context.Background()
	products := &stubProductRepo{}
	orders := &stubOrderRepo{}
	svc := erp.NewService(products, orders)

	if _, err := svc.CreateProduct(ctx, nil); !errors.Is(err, domain.ErrInvalidProduct) {
		t.Fatalf("nil product: expected ErrInvalidProduct, got %v", err)
	}
	created, err := svc.CreateProduct(ctx, &domain.Product{
		SKU: "  SKU-1 ", Name: " Widget ", PriceCents: 100, StockQty: 2, IsActive: true,
	})
	if err != nil || created.SKU != "SKU-1" || created.Name != "Widget" {
		t.Fatalf("create product not trimmed: %+v, %v", created, err)
	}
	if _, err := svc.CreateProduct(ctx, &domain.Product{SKU: "SKU", Name: "N", PriceCents: 1, StockQty: -1}); !errors.Is(err, domain.ErrInvalidProduct) {
		t.Fatalf("negative stock: expected ErrInvalidProduct, got %v", err)
	}
	if _, err := svc.UpdateProduct(ctx, &domain.Product{SKU: "SKU", Name: "N"}); !errors.Is(err, domain.ErrInvalidProduct) {
		t.Fatalf("missing id: expected ErrInvalidProduct, got %v", err)
	}
	updated, err := svc.UpdateProduct(ctx, &domain.Product{ID: " p1 ", SKU: "SKU", Name: "N", PriceCents: 1, IsActive: true})
	if err != nil || updated.ID != "p1" || products.updated == nil {
		t.Fatalf("update product: %+v, %v", updated, err)
	}

	if _, err := svc.GetProduct(ctx, " "); !errors.Is(err, domain.ErrInvalidProduct) {
		t.Fatalf("blank product id: expected ErrInvalidProduct, got %v", err)
	}
	if _, err := svc.AdjustStock(ctx, "p1", 0); err != nil || products.gotID != "p1" {
		t.Fatalf("zero stock adjustment should fetch product: %q, %v", products.gotID, err)
	}
	if err := svc.ArchiveProduct(ctx, " "); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("blank archive id: expected ErrNotFound, got %v", err)
	}

	if _, _, err := svc.ListOrders(ctx, "", "bogus", 10, 0); !errors.Is(err, domain.ErrInvalidOrder) {
		t.Fatalf("bad status filter: expected ErrInvalidOrder, got %v", err)
	}
	if _, err := svc.UpdateOrderStatus(ctx, "o1", "bogus"); !errors.Is(err, domain.ErrInvalidOrder) {
		t.Fatalf("bad status: expected ErrInvalidOrder, got %v", err)
	}
	order, err := svc.UpdateOrderStatus(ctx, "o1", domain.OrderStatusCompleted)
	if err != nil || order.Status != domain.OrderStatusCompleted || orders.status == nil || *orders.status != domain.OrderStatusCompleted {
		t.Fatalf("update status: %+v, %v", order, err)
	}
	if _, err := svc.GetOrder(ctx, " "); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("blank order id: expected ErrNotFound, got %v", err)
	}
	if _, err := svc.UpdateOrderCustomer(ctx, " ", "cust-1"); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("blank order id for customer update: expected ErrNotFound, got %v", err)
	}
	relinked, err := svc.UpdateOrderCustomer(ctx, " o1 ", " cust-1 ")
	if err != nil || relinked.ID != "o1" || relinked.CustomerID != "cust-1" {
		t.Fatalf("update order customer: %+v, %v", relinked, err)
	}
}
