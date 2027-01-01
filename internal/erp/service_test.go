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
}

func (s *stubProductRepo) List(_ context.Context, _ string, _ bool) ([]domain.Product, error) {
	return nil, nil
}
func (s *stubProductRepo) GetByID(_ context.Context, id string) (*domain.Product, error) {
	s.gotID = id
	return &domain.Product{ID: id}, nil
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

type stubOrderRepo struct {
	placed           *domain.PlaceOrderCommand
	status           *domain.OrderStatus
	items            []domain.OrderItemUpdate
	queueFilter      domain.ShippingQueueFilter
	settlementFilter domain.SettlementQueueFilter
	queuePage        domain.ShippingQueuePage
	settlementPage   domain.SettlementQueuePage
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
func (s *stubOrderRepo) ListReadyToShip(_ context.Context) ([]domain.Order, error) {
	return nil, nil
}
func (s *stubOrderRepo) ListAwaitingSettlement(_ context.Context) ([]domain.Order, error) {
	return nil, nil
}
func (s *stubOrderRepo) ListShippingQueue(_ context.Context, filter domain.ShippingQueueFilter) (domain.ShippingQueuePage, error) {
	s.queueFilter = filter
	return s.queuePage, nil
}
func (s *stubOrderRepo) ListSettlementQueue(_ context.Context, filter domain.SettlementQueueFilter) (domain.SettlementQueuePage, error) {
	s.settlementFilter = filter
	return s.settlementPage, nil
}
func (s *stubOrderRepo) PlaceOrder(_ context.Context, cmd domain.PlaceOrderCommand) (*domain.Order, error) {
	s.placed = &cmd
	return &domain.Order{ID: "order-1", TotalCents: 100}, nil
}
func (s *stubOrderRepo) UpdateItems(_ context.Context, id string, items []domain.OrderItemUpdate) (*domain.Order, error) {
	s.items = items
	return &domain.Order{ID: id, Items: nil}, nil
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
func (s *stubOrderRepo) SetDeliveryFee(_ context.Context, orderID string, feeCents int64) (*domain.Order, error) {
	return &domain.Order{ID: orderID, DeliveryFeeCents: feeCents}, nil
}
func (s *stubOrderRepo) SetShipment(_ context.Context, shipment *domain.OrderShipment) (*domain.Order, error) {
	return &domain.Order{ID: shipment.OrderID, Shipment: shipment}, nil
}
func (s *stubOrderRepo) UpdateShipmentDetails(_ context.Context, orderID, _ string, _ *int64) (*domain.Order, error) {
	return &domain.Order{ID: orderID}, nil
}
func (s *stubOrderRepo) RecordShipmentEvent(_ context.Context, orderID, _, _ string) (*domain.Order, error) {
	return &domain.Order{ID: orderID}, nil
}
func (s *stubOrderRepo) SetPayment(_ context.Context, orderID, method, status string) (*domain.Order, error) {
	return &domain.Order{ID: orderID, PaymentMethod: method, PaymentStatus: status}, nil
}
func (s *stubOrderRepo) SettleCOD(_ context.Context, orderID string) (*domain.Order, error) {
	return &domain.Order{ID: orderID, PaymentMethod: domain.PaymentMethodCOD, PaymentStatus: domain.PaymentStatusSettled}, nil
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
	if _, err := svc.PlaceOrder(ctx, domain.PlaceOrderCommand{
		Lines:            []domain.OrderLine{{SKU: "A", Quantity: 1}},
		DeliveryFeeCents: -1,
		DeliveryAddress:  &domain.OrderAddressRequest{Line1: "1 Main St"},
	}); !errors.Is(err, domain.ErrInvalidOrder) {
		t.Fatalf("negative delivery fee: expected ErrInvalidOrder, got %v", err)
	}
	if _, err := svc.PlaceOrder(ctx, domain.PlaceOrderCommand{
		Lines:            []domain.OrderLine{{SKU: "A", Quantity: 1}},
		DeliveryFeeCents: 500,
	}); !errors.Is(err, domain.ErrInvalidOrder) {
		t.Fatalf("delivery fee without address: expected ErrInvalidOrder, got %v", err)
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
		Name: " Widget ", IsActive: true,
		Variants: []domain.ProductVariant{
			{SKU: "  SKU-1 ", PriceCents: 100, StockQty: 2, IsActive: true},
		},
	})
	if err != nil || created.Name != "Widget" || len(created.Variants) != 1 || created.Variants[0].SKU != "SKU-1" {
		t.Fatalf("create product not trimmed: %+v, %v", created, err)
	}
	if _, err := svc.CreateProduct(ctx, &domain.Product{
		Name: "N",
		Variants: []domain.ProductVariant{
			{SKU: "SKU", PriceCents: 1, StockQty: -1},
		},
	}); !errors.Is(err, domain.ErrInvalidProduct) {
		t.Fatalf("negative stock: expected ErrInvalidProduct, got %v", err)
	}
	if _, err := svc.UpdateProduct(ctx, &domain.Product{
		Name: "N",
		Variants: []domain.ProductVariant{
			{SKU: "SKU", PriceCents: 1},
		},
	}); !errors.Is(err, domain.ErrInvalidProduct) {
		t.Fatalf("missing id: expected ErrInvalidProduct, got %v", err)
	}
	updated, err := svc.UpdateProduct(ctx, &domain.Product{
		ID: " p1 ", Name: "N", IsActive: true,
		Variants: []domain.ProductVariant{
			{SKU: "SKU", PriceCents: 1, IsActive: true},
		},
	})
	if err != nil || updated.ID != "p1" || products.updated == nil {
		t.Fatalf("update product: %+v, %v", updated, err)
	}

	if _, err := svc.GetProduct(ctx, " "); !errors.Is(err, domain.ErrInvalidProduct) {
		t.Fatalf("blank product id: expected ErrInvalidProduct, got %v", err)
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

func variant(name string, opts map[string]string) domain.ProductVariant {
	return domain.ProductVariant{SKU: name, Options: opts, PriceCents: 100, StockQty: 1, IsActive: true}
}

func TestUpdateOrderItemsValidation(t *testing.T) {
	ctx := context.Background()
	products := &stubProductRepo{}
	orders := &stubOrderRepo{}
	svc := erp.NewService(products, orders)

	if _, err := svc.UpdateOrderItems(ctx, " ", []domain.OrderItemUpdate{{SKU: "A", Quantity: 1}}); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("blank order id: expected ErrNotFound, got %v", err)
	}
	if _, err := svc.UpdateOrderItems(ctx, "o1", nil); !errors.Is(err, domain.ErrInvalidOrder) {
		t.Fatalf("empty items: expected ErrInvalidOrder, got %v", err)
	}
	if _, err := svc.UpdateOrderItems(ctx, "o1", []domain.OrderItemUpdate{{ItemID: "i1", Quantity: 10}}); err != nil {
		t.Fatalf("update existing quantity: %v", err)
	}
	if len(orders.items) != 1 || orders.items[0].ItemID != "i1" || orders.items[0].Quantity != 10 {
		t.Fatalf("unexpected delegated update: %+v", orders.items)
	}
	if _, err := svc.UpdateOrderItems(ctx, "o1", []domain.OrderItemUpdate{{SKU: " A ", Quantity: 2}}); err != nil ||
		orders.items[0].SKU != "A" {
		t.Fatalf("add line normalization: %+v, %v", orders.items, err)
	}
	if _, err := svc.UpdateOrderItems(ctx, "o1", []domain.OrderItemUpdate{{ItemID: "i1", Quantity: 0}}); !errors.Is(err, domain.ErrInvalidOrder) {
		t.Fatalf("zero quantity: expected ErrInvalidOrder, got %v", err)
	}
	if _, err := svc.UpdateOrderItems(ctx, "o1", []domain.OrderItemUpdate{{ItemID: "i1", Quantity: 1}, {ItemID: " i1 ", Quantity: 2}}); !errors.Is(err, domain.ErrInvalidOrder) {
		t.Fatalf("duplicate item id: expected ErrInvalidOrder, got %v", err)
	}
	if _, err := svc.UpdateOrderItems(ctx, "o1", []domain.OrderItemUpdate{{Quantity: 1}}); !errors.Is(err, domain.ErrInvalidSKU) {
		t.Fatalf("missing SKU for new line: expected ErrInvalidSKU, got %v", err)
	}
}

func TestStructuredVariantGenerationAndValidation(t *testing.T) {
	ctx := context.Background()
	products := &stubProductRepo{}
	orders := &stubOrderRepo{}
	svc := erp.NewService(products, orders)

	options := []domain.ProductOption{
		{Name: "Color", Values: []string{" Red ", "Blue", "red", ""}},
		{Name: "Size", Values: []string{"S", "M"}},
	}

	// Missing combination value, unknown value and duplicate combination are rejected.
	if _, err := svc.CreateProduct(ctx, &domain.Product{
		Name: "Tee", Options: options,
		Variants: []domain.ProductVariant{variant("T1", map[string]string{"color": "Red"})},
	}); !errors.Is(err, domain.ErrInvalidProduct) {
		t.Fatalf("missing option value: expected ErrInvalidProduct, got %v", err)
	}
	if _, err := svc.CreateProduct(ctx, &domain.Product{
		Name: "Tee", Options: options,
		Variants: []domain.ProductVariant{variant("T1", map[string]string{"color": "Green", "size": "S"})},
	}); !errors.Is(err, domain.ErrInvalidProduct) {
		t.Fatalf("unknown option value: expected ErrInvalidProduct, got %v", err)
	}
	if _, err := svc.CreateProduct(ctx, &domain.Product{
		Name: "Tee", Options: options,
		Variants: []domain.ProductVariant{
			variant("T1", map[string]string{"color": "Red", "size": "S"}),
			variant("T2", map[string]string{"color": "red", "size": "s"}),
		},
	}); !errors.Is(err, domain.ErrInvalidProduct) {
		t.Fatalf("duplicate combination: expected ErrInvalidProduct, got %v", err)
	}
	if _, err := svc.CreateProduct(ctx, &domain.Product{
		Name: "Tee", Options: options,
		Variants: []domain.ProductVariant{
			variant("DUP", map[string]string{"color": "Red", "size": "S"}),
			variant("dup", map[string]string{"color": "Blue", "size": "S"}),
		},
	}); !errors.Is(err, domain.ErrDuplicateSKU) {
		t.Fatalf("duplicate SKU: expected ErrDuplicateSKU, got %v", err)
	}

	// Too many options, duplicate option names and empty values are rejected.
	if _, err := svc.CreateProduct(ctx, &domain.Product{
		Name: "Too Many",
		Options: []domain.ProductOption{
			{Name: "A", Values: []string{"1"}},
			{Name: "B", Values: []string{"1"}},
			{Name: "C", Values: []string{"1"}},
			{Name: "D", Values: []string{"1"}},
		},
		Variants: []domain.ProductVariant{variant("X", map[string]string{"a": "1", "b": "1", "c": "1", "d": "1"})},
	}); !errors.Is(err, domain.ErrInvalidProduct) {
		t.Fatalf("too many options: expected ErrInvalidProduct, got %v", err)
	}
	if _, err := svc.CreateProduct(ctx, &domain.Product{
		Name: "Dup Options",
		Options: []domain.ProductOption{
			{Name: "Color", Values: []string{"Red"}},
			{Name: " color ", Values: []string{"Blue"}},
		},
		Variants: []domain.ProductVariant{variant("X", map[string]string{"color": "Red"})},
	}); !errors.Is(err, domain.ErrInvalidProduct) {
		t.Fatalf("duplicate option names: expected ErrInvalidProduct, got %v", err)
	}
	if _, err := svc.CreateProduct(ctx, &domain.Product{
		Name:     "Empty Values",
		Options:  []domain.ProductOption{{Name: "Color", Values: []string{" ", ""}}},
		Variants: []domain.ProductVariant{variant("X", map[string]string{"color": "Red"})},
	}); !errors.Is(err, domain.ErrInvalidProduct) {
		t.Fatalf("empty option values: expected ErrInvalidProduct, got %v", err)
	}

	// Simple products must have exactly one optionless variant.
	if _, err := svc.CreateProduct(ctx, &domain.Product{
		Name: "Simple",
		Variants: []domain.ProductVariant{
			variant("S1", nil), variant("S2", nil),
		},
	}); !errors.Is(err, domain.ErrInvalidProduct) {
		t.Fatalf("simple product multiple variants: expected ErrInvalidProduct, got %v", err)
	}

	// Valid product: options normalized, keys generated, labels derived in option order.
	created, err := svc.CreateProduct(ctx, &domain.Product{
		Name: " Tee ", Description: " cotton ", IsActive: true,
		Options: options,
		Variants: []domain.ProductVariant{
			variant(" TS-RED-S ", map[string]string{"color": " red ", "size": "s"}),
			variant("TS-BLUE-M", map[string]string{"color": "Blue", "size": "M"}),
		},
	})
	if err != nil {
		t.Fatalf("create structured product: %v", err)
	}
	if created.Name != "Tee" || len(created.Options) != 2 {
		t.Fatalf("product not normalized: %+v", created)
	}
	if created.Options[0].Key != "color" || created.Options[1].Key != "size" ||
		len(created.Options[0].Values) != 2 || created.Options[0].Values[0] != "Red" {
		t.Fatalf("options not normalized: %+v", created.Options)
	}
	if created.Variants[0].Label != "Red / S" || created.Variants[0].SKU != "TS-RED-S" ||
		created.Variants[0].Options["color"] != "Red" || created.Variants[0].Options["size"] != "S" {
		t.Fatalf("first variant not normalized: %+v", created.Variants[0])
	}
	if created.Variants[1].Label != "Blue / M" {
		t.Fatalf("second variant label: %+v", created.Variants[1])
	}

	// Updating preserves explicit option keys even when the name changes.
	updated, err := svc.UpdateProduct(ctx, &domain.Product{
		ID: " p1 ", Name: "Tee 2", IsActive: true,
		Options: []domain.ProductOption{
			{Key: "color", Name: "Colour", Values: []string{"Red", "Blue"}},
		},
		Variants: []domain.ProductVariant{
			{ID: " v1 ", SKU: "TS-RED", Options: map[string]string{"color": "Red"}, PriceCents: 50, IsActive: true},
		},
	})
	if err != nil {
		t.Fatalf("update structured product: %v", err)
	}
	if updated.Options[0].Key != "color" || updated.Variants[0].Label != "Red" || updated.Variants[0].ID != "v1" {
		t.Fatalf("updated product not normalized: %+v", updated)
	}
}

func TestShippingQueueServiceValidationAndNormalization(t *testing.T) {
	ctx := context.Background()
	products := &stubProductRepo{}
	orders := &stubOrderRepo{queuePage: domain.ShippingQueuePage{Total: 2, Page: 1, PageSize: 50}}
	svc := erp.NewService(products, orders)

	page, err := svc.ListShippingQueue(ctx, domain.ShippingQueueFilter{
		View: " READY ", Query: "  trk-1  ", Page: 0, PageSize: 0,
	})
	if err != nil {
		t.Fatalf("ListShippingQueue: %v", err)
	}
	if page.Total != 2 || page.Page != 1 || page.PageSize != 50 {
		t.Fatalf("unexpected page passthrough: %+v", page)
	}
	if orders.queueFilter.View != domain.ShippingViewReady || orders.queueFilter.Query != "trk-1" ||
		orders.queueFilter.Page != 1 || orders.queueFilter.PageSize != 50 {
		t.Fatalf("normalized filter = %+v", orders.queueFilter)
	}

	emptyView, err := svc.ListShippingQueue(ctx, domain.ShippingQueueFilter{PageSize: 500})
	if err != nil {
		t.Fatalf("empty view: %v", err)
	}
	if orders.queueFilter.View != domain.ShippingViewNeeds || orders.queueFilter.PageSize != 200 || emptyView.PageSize != 50 {
		t.Fatalf("default/cap filter = %+v", orders.queueFilter)
	}
	// Stub returns a fixed page; service returns it unchanged.
	if _, err := svc.ListShippingQueue(ctx, domain.ShippingQueueFilter{View: "bogus"}); !errors.Is(err, domain.ErrInvalidOrder) {
		t.Fatalf("expected ErrInvalidOrder, got %v", err)
	}

	settlement, err := svc.ListSettlementQueue(ctx, domain.SettlementQueueFilter{Query: "  phone  ", Page: -1, PageSize: 999})
	if err != nil {
		t.Fatalf("ListSettlementQueue: %v", err)
	}
	if settlement.Page != 0 {
		t.Fatalf("stub page should pass through: %+v", settlement)
	}
	if orders.settlementFilter.Query != "phone" || orders.settlementFilter.Page != 1 || orders.settlementFilter.PageSize != 200 {
		t.Fatalf("normalized settlement filter = %+v", orders.settlementFilter)
	}
}
