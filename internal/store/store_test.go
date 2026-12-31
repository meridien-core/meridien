package store_test

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/meridien-engine/meridien-desktop/internal/analytics"
	"github.com/meridien-engine/meridien-desktop/internal/customer"
	"github.com/meridien-engine/meridien-desktop/internal/domain"
	"github.com/meridien-engine/meridien-desktop/internal/erp"
	"github.com/meridien-engine/meridien-desktop/internal/export"
	inventorysvc "github.com/meridien-engine/meridien-desktop/internal/inventory"
	"github.com/meridien-engine/meridien-desktop/internal/store"
)

type fixture struct {
	path          string
	st            *store.Store
	products      *store.ProductRepository
	inventoryRepo *store.InventoryRepository
	orders        *store.OrderRepository
	customers     *store.CustomerRepository
	fields        *store.AddressFieldRepository
	settings      *store.SettingsRepository
	analytics     *store.AnalyticsRepository
	erp           *erp.Service
	customerSvc   *customer.Service
	analyticsSvc  *analytics.Service
	inventorySvc  *inventorysvc.Service
}

func newFixture(t *testing.T) *fixture {
	t.Helper()
	path := filepath.Join(t.TempDir(), "meridien-test.sqlite")
	st, err := store.Open(path)
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })

	f := &fixture{
		path:          path,
		st:            st,
		products:      store.NewProductRepository(st),
		inventoryRepo: store.NewInventoryRepository(st),
		orders:        store.NewOrderRepository(st),
		customers:     store.NewCustomerRepository(st),
		fields:        store.NewAddressFieldRepository(st),
		settings:      store.NewSettingsRepository(st),
		analytics:     store.NewAnalyticsRepository(st),
	}
	f.erp = erp.NewService(f.products, f.orders)
	f.customerSvc = customer.NewService(f.customers, f.fields)
	f.analyticsSvc = analytics.NewService(f.analytics)
	f.inventorySvc = inventorysvc.NewService(f.inventoryRepo)
	return f
}

func (f *fixture) createProduct(t *testing.T, sku, name string, priceCents int64, stock int) domain.Product {
	t.Helper()
	p, err := f.erp.CreateProduct(context.Background(), &domain.Product{
		Name: name, Description: "test product", IsActive: true,
		Variants: []domain.ProductVariant{
			{SKU: sku, PriceCents: priceCents, StockQty: stock, IsActive: true},
		},
	})
	if err != nil {
		t.Fatalf("create product %s: %v", sku, err)
	}
	return *p
}

// updateSimpleProduct replaces catalog fields for a single-variant product
// while keeping its variant ID (and therefore its stock) intact.
func (f *fixture) updateSimpleProduct(t *testing.T, p domain.Product, sku, name, description string, priceCents int64, active bool) domain.Product {
	t.Helper()
	v := p.Variants[0]
	current, err := f.erp.GetProduct(context.Background(), p.ID)
	if err != nil {
		t.Fatalf("load current product %s: %v", sku, err)
	}
	stock := current.Variants[0].StockQty
	updated, err := f.erp.UpdateProduct(context.Background(), &domain.Product{
		ID: p.ID, Name: name, Description: description, IsActive: active,
		Variants: []domain.ProductVariant{
			{ID: v.ID, SKU: sku, PriceCents: priceCents, StockQty: stock, IsActive: true},
		},
	})
	if err != nil {
		t.Fatalf("update product %s: %v", sku, err)
	}
	return *updated
}

func (f *fixture) createCustomer(t *testing.T, name string) domain.Customer {
	t.Helper()
	c, err := f.customerSvc.Create(context.Background(), &domain.Customer{
		Name: name, Email: "customer@example.com", Phone: "+1 555 0100",
	})
	if err != nil {
		t.Fatalf("create customer: %v", err)
	}
	return *c
}

func TestProductCRUDAndValidation(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)

	p := f.createProduct(t, "WIDGET-01", "Premium Widget", 1250, 10)
	if p.ID == "" || p.CreatedAt.IsZero() || p.UpdatedAt.IsZero() {
		t.Fatalf("created product missing fields: %+v", p)
	}

	// Duplicate SKU is rejected case-insensitively across products.
	_, err := f.erp.CreateProduct(ctx, &domain.Product{
		Name: "Dup", IsActive: true,
		Variants: []domain.ProductVariant{{SKU: "widget-01", PriceCents: 100, IsActive: true}},
	})
	if !errors.Is(err, domain.ErrDuplicateSKU) {
		t.Fatalf("expected ErrDuplicateSKU, got %v", err)
	}

	// Validation rejects negative price and missing name.
	if _, err := f.erp.CreateProduct(ctx, &domain.Product{
		Name: "X", IsActive: true,
		Variants: []domain.ProductVariant{{SKU: "X", PriceCents: -1, IsActive: true}},
	}); !errors.Is(err, domain.ErrInvalidProduct) {
		t.Fatalf("expected ErrInvalidProduct for negative price, got %v", err)
	}
	if _, err := f.erp.CreateProduct(ctx, &domain.Product{
		Name: " ", IsActive: true,
		Variants: []domain.ProductVariant{{SKU: "X", PriceCents: 1, IsActive: true}},
	}); !errors.Is(err, domain.ErrInvalidProduct) {
		t.Fatalf("expected ErrInvalidProduct for empty name, got %v", err)
	}

	// Update changes editable fields while preserving requested stock.
	updated, err := f.erp.UpdateProduct(ctx, &domain.Product{
		ID: p.ID, Name: "Deluxe Widget", Description: "updated", IsActive: true,
		Variants: []domain.ProductVariant{
			{ID: p.Variants[0].ID, SKU: "WIDGET-02", PriceCents: 2000, StockQty: p.Variants[0].StockQty, IsActive: true},
		},
	})
	if err != nil {
		t.Fatalf("update product: %v", err)
	}
	if updated.Variants[0].SKU != "WIDGET-02" || updated.Variants[0].PriceCents != 2000 || updated.StockQty != 10 {
		t.Fatalf("unexpected updated product: %+v", updated)
	}

	// Stock adjustments are explicit, per variant, and cannot go negative.
	adjusted, err := f.inventorySvc.AdjustVariantStock(ctx, p.Variants[0].ID, 5, "Restock", "")
	if err != nil || adjusted.StockQty != 15 || adjusted.Variants[0].StockQty != 15 {
		t.Fatalf("adjust stock +5: %+v, %v", adjusted, err)
	}
	adjusted, err = f.inventorySvc.AdjustVariantStock(ctx, p.Variants[0].ID, -15, "Correction", "")
	if err != nil || adjusted.StockQty != 0 {
		t.Fatalf("adjust stock -15: %+v, %v", adjusted, err)
	}
	if _, err := f.inventorySvc.AdjustVariantStock(ctx, p.Variants[0].ID, -1, "Correction", ""); !errors.Is(err, domain.ErrInsufficientStock) {
		t.Fatalf("expected ErrInsufficientStock, got %v", err)
	}

	// Inactive products are hidden unless requested.
	inactive, err := f.erp.UpdateProduct(ctx, &domain.Product{
		ID: p.ID, Name: "Deluxe Widget", Description: "updated", IsActive: false,
		Variants: []domain.ProductVariant{
			{ID: p.Variants[0].ID, SKU: "WIDGET-02", PriceCents: 2000, StockQty: 0, IsActive: true},
		},
	})
	if err != nil || inactive.IsActive {
		t.Fatalf("deactivate product: %+v, %v", inactive, err)
	}
	activeList, err := f.erp.ListProducts(ctx, "", false)
	if err != nil || len(activeList) != 0 {
		t.Fatalf("expected no active products, got %v, err %v", activeList, err)
	}
	allList, err := f.erp.ListProducts(ctx, "", true)
	if err != nil || len(allList) != 1 {
		t.Fatalf("expected one product with includeInactive, got %v, err %v", allList, err)
	}

	// Archive soft-deletes and hides from both lists.
	if err := f.erp.ArchiveProduct(ctx, p.ID); err != nil {
		t.Fatalf("archive: %v", err)
	}
	allList, err = f.erp.ListProducts(ctx, "", true)
	if err != nil || len(allList) != 0 {
		t.Fatalf("expected archived product hidden, got %v, err %v", allList, err)
	}
	if _, err := f.erp.GetProduct(ctx, p.ID); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("expected ErrNotFound for archived product, got %v", err)
	}
}

func TestPlaceOrderAtomicStockAndSnapshots(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)

	a := f.createProduct(t, "A-1", "Alpha", 1250, 5)
	b := f.createProduct(t, "B-2", "Beta", 300, 2)
	cust := f.createCustomer(t, "Ada Lovelace")

	order, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		CustomerID: cust.ID,
		Notes:      "  deliver upstairs  ",
		Lines: []domain.OrderLine{
			{SKU: "a-1", Quantity: 2}, // case-insensitive SKU resolution
			{SKU: "B-2", Quantity: 1},
		},
	})
	if err != nil {
		t.Fatalf("place order: %v", err)
	}
	if order.TotalCents != 1250*2+300 {
		t.Fatalf("expected total %d, got %d", 1250*2+300, order.TotalCents)
	}
	if order.Status != domain.OrderStatusPending || order.CustomerName != "Ada Lovelace" || order.Notes != "deliver upstairs" {
		t.Fatalf("unexpected order header: %+v", order)
	}
	if len(order.Items) != 2 {
		t.Fatalf("expected 2 items, got %d", len(order.Items))
	}
	if order.Items[0].SKU != "A-1" || order.Items[0].UnitPriceCents != 1250 || order.Items[0].Quantity != 2 {
		t.Fatalf("unexpected first item snapshot: %+v", order.Items[0])
	}

	// Stock decremented atomically.
	pa, _ := f.erp.GetProduct(ctx, a.ID)
	pb, _ := f.erp.GetProduct(ctx, b.ID)
	if pa.StockQty != 3 || pb.StockQty != 1 {
		t.Fatalf("expected stock A=3 B=1, got A=%d B=%d", pa.StockQty, pb.StockQty)
	}

	// Editing the catalog after the sale must not rewrite order history.
	f.updateSimpleProduct(t, a, "A-1", "Alpha v2", "updated", 9999, true)
	reloaded, err := f.erp.GetOrder(ctx, order.ID)
	if err != nil {
		t.Fatalf("reload order: %v", err)
	}
	if reloaded.TotalCents != 2800 || reloaded.Items[0].UnitPriceCents != 1250 || reloaded.Items[0].Name != "Alpha" {
		t.Fatalf("order history changed after catalog edit: %+v", reloaded)
	}

	// Completing an order keeps stock decremented.
	completed, err := f.erp.UpdateOrderStatus(ctx, order.ID, domain.OrderStatusCompleted)
	if err != nil || completed.Status != domain.OrderStatusCompleted {
		t.Fatalf("complete order: %+v, %v", completed, err)
	}
	pa, _ = f.erp.GetProduct(ctx, a.ID)
	if pa.StockQty != 3 {
		t.Fatalf("completing order should not restock; got %d", pa.StockQty)
	}
	// Non-pending orders cannot be cancelled.
	if _, err := f.erp.UpdateOrderStatus(ctx, order.ID, domain.OrderStatusCancelled); !errors.Is(err, domain.ErrInvalidTransition) {
		t.Fatalf("expected ErrInvalidTransition, got %v", err)
	}
}

func TestCancelRestocksOnceAndRollbackIsAtomic(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)

	a := f.createProduct(t, "A", "Alpha", 500, 5)
	b := f.createProduct(t, "B", "Beta", 700, 1)

	// A line that succeeds followed by a failing line must roll back everything.
	_, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{Lines: []domain.OrderLine{
		{SKU: "A", Quantity: 1},
		{SKU: "B", Quantity: 2},
	}})
	if !errors.Is(err, domain.ErrInsufficientStock) {
		t.Fatalf("expected ErrInsufficientStock, got %v", err)
	}
	pa, _ := f.erp.GetProduct(ctx, a.ID)
	pb, _ := f.erp.GetProduct(ctx, b.ID)
	if pa.StockQty != 5 || pb.StockQty != 1 {
		t.Fatalf("rollback failed: stock A=%d B=%d", pa.StockQty, pb.StockQty)
	}
	orders, total, err := f.erp.ListOrders(ctx, "", "", 50, 0)
	if err != nil || total != 0 || len(orders) != 0 {
		t.Fatalf("rollback left an order behind: total=%d orders=%v err=%v", total, orders, err)
	}

	// Duplicate SKU lines are merged before stock validation.
	order, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{Lines: []domain.OrderLine{
		{SKU: "A", Quantity: 2},
		{SKU: "A", Quantity: 1},
	}})
	if err != nil {
		t.Fatalf("place merged order: %v", err)
	}
	if len(order.Items) != 1 || order.Items[0].Quantity != 3 || order.TotalCents != 1500 {
		t.Fatalf("duplicate lines not merged: %+v", order)
	}

	// Unknown and inactive SKUs are rejected.
	if _, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{Lines: []domain.OrderLine{{SKU: "NOPE", Quantity: 1}}}); !errors.Is(err, domain.ErrInvalidSKU) {
		t.Fatalf("expected ErrInvalidSKU, got %v", err)
	}
	f.updateSimpleProduct(t, b, "B", "Beta", "updated", 700, false)
	if _, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{Lines: []domain.OrderLine{{SKU: "B", Quantity: 1}}}); !errors.Is(err, domain.ErrInvalidSKU) {
		t.Fatalf("expected ErrInvalidSKU for inactive product, got %v", err)
	}

	// Cancelling restores stock exactly once.
	cancelled, err := f.erp.UpdateOrderStatus(ctx, order.ID, domain.OrderStatusCancelled)
	if err != nil || cancelled.Status != domain.OrderStatusCancelled {
		t.Fatalf("cancel order: %+v, %v", cancelled, err)
	}
	pa, _ = f.erp.GetProduct(ctx, a.ID)
	if pa.StockQty != 5 {
		t.Fatalf("expected stock restored to 5, got %d", pa.StockQty)
	}
	cancelledAgain, err := f.erp.UpdateOrderStatus(ctx, order.ID, domain.OrderStatusCancelled)
	if err != nil || cancelledAgain.Status != domain.OrderStatusCancelled {
		t.Fatalf("idempotent cancel failed: %+v, %v", cancelledAgain, err)
	}
	pa, _ = f.erp.GetProduct(ctx, a.ID)
	if pa.StockQty != 5 {
		t.Fatalf("idempotent cancel restocked twice: %d", pa.StockQty)
	}
	if _, err := f.erp.UpdateOrderStatus(ctx, order.ID, domain.OrderStatusCompleted); !errors.Is(err, domain.ErrInvalidTransition) {
		t.Fatalf("expected ErrInvalidTransition from cancelled, got %v", err)
	}
}

func TestOrderValidationAndCustomerLink(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	f.createProduct(t, "A", "Alpha", 100, 5)

	_, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{})
	if !errors.Is(err, domain.ErrInvalidOrder) {
		t.Fatalf("expected ErrInvalidOrder for empty lines, got %v", err)
	}
	_, err = f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{Lines: []domain.OrderLine{{SKU: "A", Quantity: 0}}})
	if !errors.Is(err, domain.ErrInvalidOrder) {
		t.Fatalf("expected ErrInvalidOrder for zero quantity, got %v", err)
	}
	_, err = f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		CustomerID: "missing-customer",
		Lines:      []domain.OrderLine{{SKU: "A", Quantity: 1}},
	})
	if !errors.Is(err, domain.ErrCustomerNotFound) {
		t.Fatalf("expected ErrCustomerNotFound, got %v", err)
	}

	cust := f.createCustomer(t, "Grace Hopper")
	if _, err := f.customerSvc.Create(ctx, &domain.Customer{Name: "  "}); !errors.Is(err, domain.ErrInvalidCustomer) {
		t.Fatalf("expected ErrInvalidCustomer, got %v", err)
	}
	if _, err := f.customerSvc.Create(ctx, &domain.Customer{Name: "Bad Email", Email: "nope"}); !errors.Is(err, domain.ErrInvalidCustomer) {
		t.Fatalf("expected ErrInvalidCustomer for email, got %v", err)
	}

	order, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		CustomerID: cust.ID,
		Lines:      []domain.OrderLine{{SKU: "A", Quantity: 1}},
	})
	if err != nil {
		t.Fatalf("place order with customer: %v", err)
	}
	byCustomer, err := f.erp.ListOrdersByCustomer(ctx, cust.ID)
	if err != nil || len(byCustomer) != 1 || byCustomer[0].ID != order.ID {
		t.Fatalf("list orders by customer: %v, %v", byCustomer, err)
	}

	// Search, status filtering and pagination.
	if orders, total, err := f.erp.ListOrders(ctx, "Grace", "pending", 10, 0); err != nil || total != 1 || len(orders) != 1 {
		t.Fatalf("search orders: total=%d orders=%v err=%v", total, orders, err)
	}
	if orders, total, err := f.erp.ListOrders(ctx, "", "completed", 10, 0); err != nil || total != 0 || len(orders) != 0 {
		t.Fatalf("status filter orders: total=%d orders=%v err=%v", total, orders, err)
	}
	if _, _, err := f.erp.ListOrders(ctx, "", "bogus", 10, 0); !errors.Is(err, domain.ErrInvalidOrder) {
		t.Fatalf("expected ErrInvalidOrder for bad status filter, got %v", err)
	}
	if _, err := f.erp.UpdateOrderStatus(ctx, order.ID, domain.OrderStatus("bogus")); !errors.Is(err, domain.ErrInvalidOrder) {
		t.Fatalf("expected ErrInvalidOrder for bad status, got %v", err)
	}
}

func TestSettingsAnalyticsAndExport(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)

	settings, err := f.settings.Get(ctx)
	if err != nil {
		t.Fatalf("get default settings: %v", err)
	}
	if settings.Currency != "EGP" || settings.LowStockThreshold != 5 || settings.BusinessName == "" {
		t.Fatalf("unexpected default settings: %+v", settings)
	}
	if _, err := f.settings.Save(ctx, &domain.Settings{BusinessName: "Shop", Currency: "US", LowStockThreshold: 5}); !errors.Is(err, domain.ErrInvalidSettings) {
		t.Fatalf("expected ErrInvalidSettings for bad currency, got %v", err)
	}
	saved, err := f.settings.Save(ctx, &domain.Settings{
		BusinessName:            "  Shop  ",
		Currency:                "egp",
		LowStockThreshold:       3,
		BusinessPhone:           "  +20 100 000 0000 ",
		BusinessEmail:           " shop@example.com ",
		BusinessAddress:         " 12 Nile Street, Cairo ",
		TaxRegistrationNumber:   " TRN-123 ",
		DefaultDeliveryFeeCents: 2500,
	})
	if err != nil || saved.BusinessName != "Shop" || saved.Currency != "EGP" || saved.LowStockThreshold != 3 ||
		saved.BusinessPhone != "+20 100 000 0000" || saved.BusinessEmail != "shop@example.com" ||
		saved.BusinessAddress != "12 Nile Street, Cairo" || saved.TaxRegistrationNumber != "TRN-123" ||
		saved.DefaultDeliveryFeeCents != 2500 {
		t.Fatalf("save settings: %+v, %v", saved, err)
	}
	loaded, err := f.settings.Get(ctx)
	if err != nil || loaded.BusinessPhone != "+20 100 000 0000" || loaded.DefaultDeliveryFeeCents != 2500 ||
		loaded.BusinessEmail != "shop@example.com" || loaded.BusinessAddress != "12 Nile Street, Cairo" ||
		loaded.TaxRegistrationNumber != "TRN-123" {
		t.Fatalf("reload settings: %+v, %v", loaded, err)
	}
	if _, err := f.settings.Save(ctx, &domain.Settings{
		BusinessName: "Shop", Currency: "EGP", LowStockThreshold: 5, BusinessPhone: strings.Repeat("1", 51),
	}); !errors.Is(err, domain.ErrInvalidSettings) {
		t.Fatalf("expected ErrInvalidSettings for long phone, got %v", err)
	}
	if _, err := f.settings.Save(ctx, &domain.Settings{
		BusinessName: "Shop", Currency: "EGP", LowStockThreshold: 5, BusinessEmail: "not-an-email",
	}); !errors.Is(err, domain.ErrInvalidSettings) {
		t.Fatalf("expected ErrInvalidSettings for bad email, got %v", err)
	}
	if _, err := f.settings.Save(ctx, &domain.Settings{
		BusinessName: "Shop", Currency: "EGP", LowStockThreshold: 5, DefaultDeliveryFeeCents: -1,
	}); !errors.Is(err, domain.ErrInvalidSettings) {
		t.Fatalf("expected ErrInvalidSettings for negative delivery fee, got %v", err)
	}

	low := f.createProduct(t, "LOW", "Low Stock", 250, 2)
	ok := f.createProduct(t, "OK", "Healthy Stock", 1000, 10)
	cust := f.createCustomer(t, "Linus")

	overview, err := f.analyticsSvc.Overview(ctx, 3)
	if err != nil {
		t.Fatalf("overview: %v", err)
	}
	if overview.TotalProducts != 2 || overview.TotalCustomers != 1 || overview.LowStockCount != 1 {
		t.Fatalf("unexpected overview before orders: %+v", overview)
	}

	order, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		CustomerID: cust.ID,
		Lines:      []domain.OrderLine{{SKU: "LOW", Quantity: 1}, {SKU: "OK", Quantity: 2}},
	})
	if err != nil {
		t.Fatalf("place order: %v", err)
	}
	overview, err = f.analyticsSvc.Overview(ctx, 3)
	if err != nil {
		t.Fatalf("overview after order: %v", err)
	}
	if overview.TotalOrders != 1 || overview.PendingOrders != 1 || overview.GrossSalesCents != 0 ||
		overview.UnsettledCODCents != 0 || overview.CarrierCostCents != 0 {
		t.Fatalf("unexpected overview after order: %+v", overview)
	}

	series, err := f.analyticsSvc.RevenueSeries(ctx, 7)
	if err != nil || len(series) != 7 {
		t.Fatalf("revenue series: len=%d err=%v", len(series), err)
	}
	if series[6].GrossSalesCents != 0 || series[6].OrderCount != 0 {
		t.Fatalf("pending orders should not be revenue yet, got %+v", series[6])
	}

	lowStock, err := f.analyticsSvc.LowStock(ctx, 3)
	if err != nil || len(lowStock) != 1 || lowStock[0].ProductID != low.ID {
		t.Fatalf("low stock: %+v, %v", lowStock, err)
	}
	if lowStock[0].StockQty != 1 || lowStock[0].SKU != "LOW" || lowStock[0].VariantLabel != "" {
		t.Fatalf("expected order to decrement low stock variant to 1, got %+v", lowStock[0])
	}
	_ = ok

	// Cancelled orders do not count as revenue.
	if _, err := f.erp.UpdateOrderStatus(ctx, order.ID, domain.OrderStatusCancelled); err != nil {
		t.Fatalf("cancel order: %v", err)
	}
	overview, _ = f.analyticsSvc.Overview(ctx, 3)
	if overview.GrossSalesCents != 0 || overview.CancelledOrders != 1 {
		t.Fatalf("cancelled order should not count as revenue: %+v", overview)
	}

	// CSV export includes header and formatted total.
	data, err := export.OrdersCSV([]domain.Order{*order}, "EUR")
	if err != nil {
		t.Fatalf("csv export: %v", err)
	}
	if got := string(data); !containsAll(got, []string{"Order ID", order.ID, "22.50", "EUR"}) {
		t.Fatalf("unexpected CSV: %s", got)
	}
}

func TestOrderCustomerLinkingAndCounts(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	f.createProduct(t, "LINK-1", "Linkable", 900, 10)
	cust := f.createCustomer(t, "Katherine Johnson")

	order, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		Lines: []domain.OrderLine{{SKU: "LINK-1", Quantity: 1}},
	})
	if err != nil {
		t.Fatalf("place walk-in order: %v", err)
	}
	if order.CustomerID != "" || order.CustomerName != "" {
		t.Fatalf("expected walk-in order, got %+v", order)
	}

	customers, err := f.customerSvc.List(ctx, "")
	if err != nil || len(customers) != 1 || customers[0].OrderCount != 0 {
		t.Fatalf("expected customer order count 0, got %+v, %v", customers, err)
	}

	// Link the existing walk-in order to the customer after checkout.
	linked, err := f.erp.UpdateOrderCustomer(ctx, order.ID, cust.ID)
	if err != nil {
		t.Fatalf("link order to customer: %v", err)
	}
	if linked.CustomerID != cust.ID || linked.CustomerName != "Katherine Johnson" {
		t.Fatalf("order not linked: %+v", linked)
	}
	if linked.TotalCents != 900 || len(linked.Items) != 1 {
		t.Fatalf("linking must preserve order snapshot: %+v", linked)
	}

	byCustomer, err := f.erp.ListOrdersByCustomer(ctx, cust.ID)
	if err != nil || len(byCustomer) != 1 || byCustomer[0].ID != order.ID {
		t.Fatalf("expected linked order under customer, got %+v, %v", byCustomer, err)
	}
	customers, err = f.customerSvc.List(ctx, "")
	if err != nil || customers[0].OrderCount != 1 {
		t.Fatalf("expected customer order count 1, got %+v, %v", customers, err)
	}
	reloaded, err := f.customerSvc.Get(ctx, cust.ID)
	if err != nil || reloaded.OrderCount != 1 {
		t.Fatalf("expected Get customer order count 1, got %+v, %v", reloaded, err)
	}

	// Detaching makes it a walk-in order again.
	detached, err := f.erp.UpdateOrderCustomer(ctx, order.ID, "")
	if err != nil || detached.CustomerID != "" || detached.CustomerName != "" {
		t.Fatalf("detach order: %+v, %v", detached, err)
	}
	byCustomer, _ = f.erp.ListOrdersByCustomer(ctx, cust.ID)
	if len(byCustomer) != 0 {
		t.Fatalf("detached order still listed under customer: %+v", byCustomer)
	}

	if _, err := f.erp.UpdateOrderCustomer(ctx, order.ID, "missing-customer"); !errors.Is(err, domain.ErrCustomerNotFound) {
		t.Fatalf("expected ErrCustomerNotFound, got %v", err)
	}
	if _, err := f.erp.UpdateOrderCustomer(ctx, "missing-order", cust.ID); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("expected ErrNotFound, got %v", err)
	}
}

func TestBackupToProducesUsableDatabase(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	f.createProduct(t, "BAK-1", "Backup Product", 4200, 7)

	dest := filepath.Join(t.TempDir(), "backups", "snapshot.sqlite")
	if err := f.st.BackupTo(ctx, dest); err != nil {
		t.Fatalf("backup: %v", err)
	}
	backup, err := store.Open(dest)
	if err != nil {
		t.Fatalf("open backup: %v", err)
	}
	defer backup.Close()
	products, err := store.NewProductRepository(backup).List(ctx, "BAK-1", true)
	if err != nil || len(products) != 1 || products[0].Variants[0].PriceCents != 4200 || products[0].StockQty != 7 {
		t.Fatalf("backup missing product: %+v, %v", products, err)
	}
}

func TestBackupFailurePreservesExistingDestination(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	dest := filepath.Join(t.TempDir(), "snapshot.sqlite")
	if err := os.WriteFile(dest, []byte("previous backup"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := f.st.Close(); err != nil {
		t.Fatal(err)
	}
	if err := f.st.BackupTo(ctx, dest); err == nil {
		t.Fatal("expected backup to fail after closing the database")
	}
	data, err := os.ReadFile(dest)
	if err != nil || string(data) != "previous backup" {
		t.Fatalf("failed backup changed previous destination: %q, err=%v", data, err)
	}
}

func TestBackupRejectsLiveDatabaseDestination(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	if err := f.st.BackupTo(ctx, f.path); err == nil {
		t.Fatal("expected backup to the live database path to fail")
	}
}

func containsAll(haystack string, needles []string) bool {
	for _, needle := range needles {
		if !contains(haystack, needle) {
			return false
		}
	}
	return true
}

func contains(haystack, needle string) bool {
	for i := 0; i+len(needle) <= len(haystack); i++ {
		if haystack[i:i+len(needle)] == needle {
			return true
		}
	}
	return false
}

func findField(t *testing.T, fields []domain.AddressFieldDefinition, name string) domain.AddressFieldDefinition {
	t.Helper()
	for _, f := range fields {
		if f.Name == name {
			return f
		}
	}
	t.Fatalf("field %q not found", name)
	return domain.AddressFieldDefinition{}
}

func TestCustomerAddressesAndPluggableFields(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)

	// Geographic fields are built in; no optional custom fields are seeded.
	fields, err := f.fields.List(ctx)
	if err != nil {
		t.Fatalf("list seeded fields: %v", err)
	}
	if len(fields) != 0 {
		t.Fatalf("expected no seeded custom address fields, got %d", len(fields))
	}
	city, err := f.customerSvc.CreateAddressField(ctx, &domain.AddressFieldDefinition{
		Name: "City", FieldType: domain.AddressFieldText, Enabled: true,
	})
	if err != nil {
		t.Fatalf("create city field: %v", err)
	}

	zone, err := f.customerSvc.CreateAddressField(ctx, &domain.AddressFieldDefinition{
		Name: "  Zone ", FieldType: domain.AddressFieldDropdown, Required: true, Enabled: true,
		Options: []string{" North ", "South", ""},
	})
	if err != nil {
		t.Fatalf("create address field: %v", err)
	}
	if zone.Name != "Zone" || len(zone.Options) != 2 || zone.Options[0] != "North" || zone.Options[1] != "South" {
		t.Fatalf("field not normalized: %+v", zone)
	}

	// Customers may have zero addresses, and blank type defaults to individual.
	zero, err := f.customerSvc.Create(ctx, &domain.Customer{Name: "Zero Address", Phone2: " 222 "})
	if err != nil {
		t.Fatalf("create zero-address customer: %v", err)
	}
	if zero.Type != domain.CustomerTypeIndividual || len(zero.Addresses) != 0 || zero.Phone2 != "222" {
		t.Fatalf("unexpected zero-address customer: %+v", zero)
	}

	// Required custom fields and line 1 are enforced per address.
	_, err = f.customerSvc.Create(ctx, &domain.Customer{
		Type: domain.CustomerTypeBusiness, Name: "Acme",
		Addresses: []domain.CustomerAddress{
			{Line1: "1 Main St", Attributes: map[string]string{zone.ID: "North"}},
			{Line1: "2 Second St"},
		},
	})
	if !errors.Is(err, domain.ErrInvalidAddress) {
		t.Fatalf("expected ErrInvalidAddress for missing required field, got %v", err)
	}
	_, err = f.customerSvc.Create(ctx, &domain.Customer{
		Name: "No Line One", Addresses: []domain.CustomerAddress{{Line2: "Landmark"}},
	})
	if !errors.Is(err, domain.ErrInvalidAddress) {
		t.Fatalf("expected ErrInvalidAddress for blank line 1, got %v", err)
	}

	// Multiple addresses with a single default; first becomes default when none marked.
	created, err := f.customerSvc.Create(ctx, &domain.Customer{
		Type: domain.CustomerTypeBusiness, Name: " Acme ", Phone: "111", Phone2: " 222 ",
		Addresses: []domain.CustomerAddress{
			{
				Label: " Shop ", Line1: " 1 Main St ", Line2: " Near park ", IsDefault: true,
				Attributes: map[string]string{city.ID: " Cairo ", zone.ID: "North"},
			},
			{Line1: "2 Second St", IsDefault: true, Attributes: map[string]string{zone.ID: "South"}},
		},
	})
	if err != nil {
		t.Fatalf("create customer with addresses: %v", err)
	}
	if created.Type != domain.CustomerTypeBusiness || created.Phone2 != "222" || len(created.Addresses) != 2 {
		t.Fatalf("unexpected customer: %+v", created)
	}
	if !created.Addresses[0].IsDefault || created.Addresses[1].IsDefault {
		t.Fatalf("expected only first address default: %+v", created.Addresses)
	}
	if created.Addresses[0].Label != "Shop" || created.Addresses[0].Line1 != "1 Main St" ||
		created.Addresses[0].Attributes[city.ID] != "Cairo" {
		t.Fatalf("address not trimmed/persisted: %+v", created.Addresses[0])
	}

	// Reorder fields and hide a field with values instead of deleting it.
	if err := f.customerSvc.ReorderAddressFields(ctx, []string{zone.ID, city.ID}); err != nil {
		t.Fatalf("reorder fields: %v", err)
	}
	fields, _ = f.fields.List(ctx)
	if fields[0].ID != zone.ID || fields[1].ID != city.ID {
		t.Fatalf("fields not reordered: %+v", fields)
	}

	if _, err := f.customerSvc.UpdateAddressField(ctx, &domain.AddressFieldDefinition{
		ID: zone.ID, Name: "Zone", FieldType: domain.AddressFieldText, Enabled: true,
	}); !errors.Is(err, domain.ErrInvalidAddressField) {
		t.Fatalf("expected type change with values to fail, got %v", err)
	}

	deleted, err := f.customerSvc.RemoveAddressField(ctx, zone.ID)
	if err != nil || deleted {
		t.Fatalf("remove used field: deleted=%v err=%v", deleted, err)
	}
	fields, _ = f.fields.List(ctx)
	hidden := findField(t, fields, "Zone")
	if hidden.Enabled || !hidden.Required {
		t.Fatalf("expected used field hidden with config intact: %+v", hidden)
	}
	if has, _ := f.fields.HasValues(ctx, zone.ID); !has {
		t.Fatal("hidden field values were not preserved")
	}

	// Removing a field with no values deletes it outright.
	unused, err := f.customerSvc.CreateAddressField(ctx, &domain.AddressFieldDefinition{
		Name: "Unused", FieldType: domain.AddressFieldText, Enabled: true,
	})
	if err != nil {
		t.Fatalf("create unused field: %v", err)
	}
	deleted, err = f.customerSvc.RemoveAddressField(ctx, unused.ID)
	if err != nil || !deleted {
		t.Fatalf("remove unused field: deleted=%v err=%v", deleted, err)
	}

	// Update addresses: change default, edit lines, clear an attribute, add one.
	firstID := created.Addresses[0].ID
	secondID := created.Addresses[1].ID
	updated, err := f.customerSvc.Update(ctx, &domain.Customer{
		ID: created.ID, Type: domain.CustomerTypeBusiness, Name: "Acme Ltd",
		Addresses: []domain.CustomerAddress{
			{
				ID: firstID, Label: "Shop", Line1: "1 Main St", Line2: "Near park",
				Attributes: map[string]string{city.ID: "", zone.ID: "North"},
			},
			{
				ID: secondID, Label: "Warehouse", Line1: "2 Second St", IsDefault: true,
				Attributes: map[string]string{city.ID: "Giza", zone.ID: "South"},
			},
			{
				Label: "Office", Line1: "3 Third St",
				Attributes: map[string]string{zone.ID: "North"},
			},
		},
	})
	if err != nil {
		t.Fatalf("update customer addresses: %v", err)
	}
	if len(updated.Addresses) != 3 {
		t.Fatalf("expected 3 addresses after update, got %d", len(updated.Addresses))
	}
	if updated.Addresses[0].IsDefault || !updated.Addresses[1].IsDefault || updated.Addresses[2].IsDefault {
		t.Fatalf("expected second address default only: %+v", updated.Addresses)
	}
	if _, ok := updated.Addresses[0].Attributes[city.ID]; ok {
		t.Fatalf("cleared city attribute was not removed: %+v", updated.Addresses[0].Attributes)
	}
	if updated.Addresses[1].Attributes[city.ID] != "Giza" || updated.Addresses[1].Label != "Warehouse" {
		t.Fatalf("second address not updated: %+v", updated.Addresses[1])
	}

	// Search matches landmark and attribute values.
	byLandmark, err := f.customerSvc.List(ctx, "near park")
	if err != nil || len(byLandmark) != 1 || byLandmark[0].ID != created.ID {
		t.Fatalf("search by landmark: %+v, %v", byLandmark, err)
	}
	byAttr, err := f.customerSvc.List(ctx, "giza")
	if err != nil || len(byAttr) != 1 || byAttr[0].ID != created.ID {
		t.Fatalf("search by attribute: %+v, %v", byAttr, err)
	}

	// Removing the only default by omitting it reassigns default to the first remaining address.
	trimmed, err := f.customerSvc.Update(ctx, &domain.Customer{
		ID: created.ID, Type: domain.CustomerTypeBusiness, Name: "Acme Ltd",
		Addresses: []domain.CustomerAddress{
			{ID: firstID, Line1: "1 Main St", Attributes: map[string]string{zone.ID: "North"}},
		},
	})
	if err != nil {
		t.Fatalf("remove all but one address: %v", err)
	}
	if len(trimmed.Addresses) != 1 || !trimmed.Addresses[0].IsDefault {
		t.Fatalf("expected remaining address to become default: %+v", trimmed.Addresses)
	}
}

func TestAddressFieldValidation(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)

	if _, err := f.customerSvc.CreateAddressField(ctx, &domain.AddressFieldDefinition{
		Name: "  ", FieldType: domain.AddressFieldText,
	}); !errors.Is(err, domain.ErrInvalidAddressField) {
		t.Fatalf("blank field name: %v", err)
	}
	if _, err := f.customerSvc.CreateAddressField(ctx, &domain.AddressFieldDefinition{
		Name: "Bad", FieldType: "color",
	}); !errors.Is(err, domain.ErrInvalidAddressField) {
		t.Fatalf("invalid field type: %v", err)
	}
	if _, err := f.customerSvc.CreateAddressField(ctx, &domain.AddressFieldDefinition{
		Name: "Choices", FieldType: domain.AddressFieldDropdown,
	}); !errors.Is(err, domain.ErrInvalidAddressField) {
		t.Fatalf("dropdown without options: %v", err)
	}
	if err := f.customerSvc.ReorderAddressFields(ctx, []string{"a", "a"}); !errors.Is(err, domain.ErrInvalidAddressField) {
		t.Fatalf("duplicate reorder ids: %v", err)
	}

	city, err := f.customerSvc.CreateAddressField(ctx, &domain.AddressFieldDefinition{
		Name: "City", FieldType: domain.AddressFieldText, Enabled: true,
	})
	if err != nil {
		t.Fatalf("create city field: %v", err)
	}

	// Bad typed values are rejected.
	for _, attrs := range []map[string]string{
		{"missing-field": "x"},
	} {
		if _, err := f.customerSvc.Create(ctx, &domain.Customer{
			Name: "Bad Attr", Addresses: []domain.CustomerAddress{{Line1: "A", Attributes: attrs}},
		}); !errors.Is(err, domain.ErrInvalidAddress) {
			t.Fatalf("unknown attribute field: %v", err)
		}
	}

	numField, err := f.customerSvc.CreateAddressField(ctx, &domain.AddressFieldDefinition{
		Name: "Floor", FieldType: domain.AddressFieldNumber, Enabled: true,
	})
	if err != nil {
		t.Fatalf("create number field: %v", err)
	}
	if _, err := f.customerSvc.Create(ctx, &domain.Customer{
		Name: "Bad Number", Addresses: []domain.CustomerAddress{{
			Line1: "A", Attributes: map[string]string{numField.ID: "abc"},
		}},
	}); !errors.Is(err, domain.ErrInvalidAddress) {
		t.Fatalf("invalid number value: %v", err)
	}

	// Removing a custom field with no values does not remove core fields; city values validate.
	g, err := f.customerSvc.Create(ctx, &domain.Customer{
		Name: "Valid", Addresses: []domain.CustomerAddress{{
			Line1: "A", Attributes: map[string]string{city.ID: "Cairo", numField.ID: "2"},
		}},
	})
	if err != nil || len(g.Addresses) != 1 || !g.Addresses[0].IsDefault {
		t.Fatalf("valid attributes rejected: %+v, %v", g, err)
	}
}

func TestOrderDeliveryAddressSnapshots(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	f.createProduct(t, "A-1", "Alpha", 100, 20)
	logLine := func() []domain.OrderLine { return []domain.OrderLine{{SKU: "A-1", Quantity: 1}} }

	city, err := f.customerSvc.CreateAddressField(ctx, &domain.AddressFieldDefinition{
		Name: "City", FieldType: domain.AddressFieldText, Enabled: true,
	})
	if err != nil {
		t.Fatalf("create city field: %v", err)
	}
	zone, err := f.customerSvc.CreateAddressField(ctx, &domain.AddressFieldDefinition{
		Name: "Zone", FieldType: domain.AddressFieldDropdown, Required: true, Enabled: true,
		Options: []string{"North", "South"},
	})
	if err != nil {
		t.Fatalf("create zone field: %v", err)
	}

	cust, err := f.customerSvc.Create(ctx, &domain.Customer{
		Name: "Dana",
		Addresses: []domain.CustomerAddress{
			{
				Label: "Home", Line1: "1 Home St", Line2: "Near park", IsDefault: true,
				Attributes: map[string]string{city.ID: "Cairo", zone.ID: "North"},
			},
			{
				Label: "Shop", Line1: "2 Shop St",
				Attributes: map[string]string{city.ID: "Giza", zone.ID: "South"},
			},
		},
	})
	if err != nil {
		t.Fatalf("create customer: %v", err)
	}
	other, err := f.customerSvc.Create(ctx, &domain.Customer{
		Name: "Other", Addresses: []domain.CustomerAddress{{
			Line1: "9 Other St", Attributes: map[string]string{zone.ID: "North"},
		}},
	})
	if err != nil {
		t.Fatalf("create other customer: %v", err)
	}
	home, shop := cust.Addresses[0], cust.Addresses[1]

	// Two orders for the same customer can snapshot two different saved addresses.
	orderHome, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		CustomerID: cust.ID, Lines: logLine(),
		DeliveryAddress: &domain.OrderAddressRequest{AddressID: home.ID},
	})
	if err != nil {
		t.Fatalf("place order with home address: %v", err)
	}
	orderShop, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		CustomerID: cust.ID, Lines: logLine(),
		DeliveryAddress: &domain.OrderAddressRequest{AddressID: shop.ID},
	})
	if err != nil {
		t.Fatalf("place order with shop address: %v", err)
	}
	if orderHome.DeliveryAddress == nil || orderHome.DeliveryAddress.Label != "Home" ||
		orderHome.DeliveryAddress.Line1 != "1 Home St" || orderHome.DeliveryAddress.Line2 != "Near park" {
		t.Fatalf("unexpected home snapshot: %+v", orderHome.DeliveryAddress)
	}
	if len(orderHome.DeliveryAddress.Attributes) != 2 ||
		orderHome.DeliveryAddress.Attributes[0].Name != "City" ||
		orderHome.DeliveryAddress.Attributes[0].Value != "Cairo" ||
		orderHome.DeliveryAddress.Attributes[1].Name != "Zone" ||
		orderHome.DeliveryAddress.Attributes[1].Value != "North" {
		t.Fatalf("unexpected home attributes snapshot: %+v", orderHome.DeliveryAddress.Attributes)
	}
	if orderShop.DeliveryAddress == nil || orderShop.DeliveryAddress.Label != "Shop" ||
		orderShop.DeliveryAddress.Line1 != "2 Shop St" ||
		orderShop.DeliveryAddress.Attributes[1].Value != "South" {
		t.Fatalf("unexpected shop snapshot: %+v", orderShop.DeliveryAddress)
	}

	// Walk-in orders work without an address.
	walkIn, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{Lines: logLine()})
	if err != nil {
		t.Fatalf("place walk-in order: %v", err)
	}
	if walkIn.DeliveryAddress != nil {
		t.Fatalf("expected no walk-in address, got %+v", walkIn.DeliveryAddress)
	}

	// Saved addresses must belong to the order's customer.
	if _, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		CustomerID: cust.ID, Lines: logLine(),
		DeliveryAddress: &domain.OrderAddressRequest{AddressID: "missing"},
	}); !errors.Is(err, domain.ErrInvalidAddress) {
		t.Fatalf("expected ErrInvalidAddress for missing saved address, got %v", err)
	}
	otherAddr := other.Addresses[0]
	if _, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		CustomerID: cust.ID, Lines: logLine(),
		DeliveryAddress: &domain.OrderAddressRequest{AddressID: otherAddr.ID},
	}); !errors.Is(err, domain.ErrInvalidAddress) {
		t.Fatalf("expected ErrInvalidAddress for another customer's address, got %v", err)
	}

	// One-off manual address: line 1 and required custom fields are enforced.
	if _, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		CustomerID: cust.ID, Lines: logLine(),
		DeliveryAddress: &domain.OrderAddressRequest{Line1: "  "},
	}); !errors.Is(err, domain.ErrInvalidAddress) {
		t.Fatalf("expected ErrInvalidAddress for blank manual line 1, got %v", err)
	}
	if _, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		CustomerID: cust.ID, Lines: logLine(),
		DeliveryAddress: &domain.OrderAddressRequest{Line1: "5 New Rd", Attributes: map[string]string{city.ID: "Luxor"}},
	}); !errors.Is(err, domain.ErrInvalidAddress) {
		t.Fatalf("expected ErrInvalidAddress for missing required Zone, got %v", err)
	}
	if _, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		CustomerID: cust.ID, Lines: logLine(),
		DeliveryAddress: &domain.OrderAddressRequest{
			Line1: "5 New Rd", Attributes: map[string]string{zone.ID: "West"},
		},
	}); !errors.Is(err, domain.ErrInvalidAddress) {
		t.Fatalf("expected ErrInvalidAddress for invalid dropdown option, got %v", err)
	}
	manual, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		Lines: logLine(), // walk-in may still have an optional manual delivery address
		DeliveryAddress: &domain.OrderAddressRequest{
			Label: "Site", Line1: " 5 New Rd ", Line2: " Gate 2 ",
			Attributes: map[string]string{city.ID: " Luxor ", zone.ID: "North"},
		},
	})
	if err != nil {
		t.Fatalf("place walk-in order with manual address: %v", err)
	}
	if manual.DeliveryAddress == nil || manual.DeliveryAddress.Line1 != "5 New Rd" ||
		manual.DeliveryAddress.Label != "Site" || manual.DeliveryAddress.Line2 != "Gate 2" ||
		manual.DeliveryAddress.Attributes[0].Value != "Luxor" {
		t.Fatalf("unexpected manual snapshot: %+v", manual.DeliveryAddress)
	}

	// Later edits to the customer address and field definitions must not rewrite order history.
	live, err := f.customerSvc.Get(ctx, cust.ID)
	if err != nil {
		t.Fatalf("get customer: %v", err)
	}
	live.Addresses[0].Line1 = "999 Changed St"
	if _, err := f.customerSvc.Update(ctx, live); err != nil {
		t.Fatalf("update customer address: %v", err)
	}
	if _, err := f.customerSvc.UpdateAddressField(ctx, &domain.AddressFieldDefinition{
		ID: city.ID, Name: "Town", FieldType: domain.AddressFieldText, Enabled: true,
	}); err != nil {
		t.Fatalf("rename city field: %v", err)
	}
	reloaded, err := f.erp.GetOrder(ctx, orderHome.ID)
	if err != nil {
		t.Fatalf("reload home order: %v", err)
	}
	if reloaded.DeliveryAddress == nil || reloaded.DeliveryAddress.Line1 != "1 Home St" ||
		reloaded.DeliveryAddress.Attributes[0].Name != "City" ||
		reloaded.DeliveryAddress.Attributes[0].Value != "Cairo" {
		t.Fatalf("order snapshot changed after customer/field edits: %+v", reloaded.DeliveryAddress)
	}

	// Pending orders can switch saved address, replace with manual entry, or clear it.
	switched, err := f.erp.UpdateOrderAddress(ctx, orderHome.ID, &domain.OrderAddressRequest{AddressID: shop.ID})
	if err != nil || switched.DeliveryAddress == nil || switched.DeliveryAddress.Label != "Shop" {
		t.Fatalf("switch pending order address: %+v, %v", switched.DeliveryAddress, err)
	}
	custom, err := f.erp.UpdateOrderAddress(ctx, orderHome.ID, &domain.OrderAddressRequest{
		Label: "Custom", Line1: "7 Custom Rd", Attributes: map[string]string{zone.ID: "South"},
	})
	if err != nil || custom.DeliveryAddress == nil || custom.DeliveryAddress.Line1 != "7 Custom Rd" {
		t.Fatalf("replace with manual address: %+v, %v", custom.DeliveryAddress, err)
	}
	cleared, err := f.erp.UpdateOrderAddress(ctx, orderHome.ID, nil)
	if err != nil || cleared.DeliveryAddress != nil {
		t.Fatalf("clear pending order address: %+v, %v", cleared.DeliveryAddress, err)
	}

	// Completed and cancelled orders freeze their address snapshot.
	if _, err := f.erp.UpdateOrderStatus(ctx, orderShop.ID, domain.OrderStatusCompleted); err != nil {
		t.Fatalf("complete order: %v", err)
	}
	if _, err := f.erp.UpdateOrderAddress(ctx, orderShop.ID, nil); !errors.Is(err, domain.ErrOrderLocked) {
		t.Fatalf("expected ErrOrderLocked editing completed order, got %v", err)
	}
	locked, _ := f.erp.GetOrder(ctx, orderShop.ID)
	if locked.DeliveryAddress == nil || locked.DeliveryAddress.Line1 != "2 Shop St" {
		t.Fatalf("completed order address changed: %+v", locked.DeliveryAddress)
	}
	if _, err := f.erp.UpdateOrderStatus(ctx, manual.ID, domain.OrderStatusCancelled); err != nil {
		t.Fatalf("cancel order: %v", err)
	}
	if _, err := f.erp.UpdateOrderAddress(ctx, manual.ID, &domain.OrderAddressRequest{Line1: "nope"}); !errors.Is(err, domain.ErrOrderLocked) {
		t.Fatalf("expected ErrOrderLocked editing cancelled order, got %v", err)
	}
	cancelled, _ := f.erp.GetOrder(ctx, manual.ID)
	if cancelled.DeliveryAddress == nil || cancelled.DeliveryAddress.Line1 != "5 New Rd" {
		t.Fatalf("cancelled order address changed: %+v", cancelled.DeliveryAddress)
	}

	// Order lists include the snapshot too.
	page, total, err := f.erp.ListOrders(ctx, "", "", 10, 0)
	if err != nil || total != 4 || len(page) != 4 {
		t.Fatalf("list orders: total=%d len=%d err=%v", total, len(page), err)
	}
	foundShop := false
	for _, o := range page {
		if o.ID == orderShop.ID && o.DeliveryAddress != nil && o.DeliveryAddress.Line1 == "2 Shop St" {
			foundShop = true
		}
	}
	if !foundShop {
		t.Fatal("order list did not include delivery address snapshot")
	}
}

func TestOrderDeliveryFees(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	f.createProduct(t, "A-1", "Alpha", 100, 20)
	line := []domain.OrderLine{{SKU: "A-1", Quantity: 2}}
	address := &domain.OrderAddressRequest{Label: "Home", Line1: "1 Main St"}

	// Negative fees and fees without an address are rejected.
	if _, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		Lines: []domain.OrderLine{{SKU: "A-1", Quantity: 1}}, DeliveryFeeCents: -1, DeliveryAddress: address,
	}); !errors.Is(err, domain.ErrInvalidOrder) {
		t.Fatalf("expected ErrInvalidOrder for negative fee, got %v", err)
	}
	if _, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		Lines: []domain.OrderLine{{SKU: "A-1", Quantity: 1}}, DeliveryFeeCents: 100,
	}); !errors.Is(err, domain.ErrInvalidOrder) {
		t.Fatalf("expected ErrInvalidOrder for fee without address, got %v", err)
	}

	// A fee is added to the order total and stored on the order.
	order, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		CustomerID:       f.createCustomer(t, "Fee Buyer").ID,
		Lines:            line,
		DeliveryAddress:  address,
		DeliveryFeeCents: 250,
	})
	if err != nil {
		t.Fatalf("place order with fee: %v", err)
	}
	if order.DeliveryFeeCents != 250 || order.TotalCents != 450 {
		t.Fatalf("expected fee 250 and total 450, got fee=%d total=%d", order.DeliveryFeeCents, order.TotalCents)
	}
	if order.DeliveryAddress == nil || order.DeliveryAddress.Line1 != "1 Main St" {
		t.Fatalf("expected address snapshot on fee order: %+v", order.DeliveryAddress)
	}

	// Free delivery is the default for pickup orders with no address.
	pickup, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{Lines: []domain.OrderLine{{SKU: "A-1", Quantity: 1}}})
	if err != nil {
		t.Fatalf("place pickup order: %v", err)
	}
	if pickup.DeliveryFeeCents != 0 || pickup.TotalCents != 100 {
		t.Fatalf("expected free pickup order, got %+v", pickup)
	}

	// Pending orders can change or clear their fee; no-address orders reject positive fees.
	updated, err := f.erp.UpdateOrderDeliveryFee(ctx, order.ID, 500)
	if err != nil || updated.DeliveryFeeCents != 500 || updated.TotalCents != 700 {
		t.Fatalf("update fee: %+v, %v", updated, err)
	}
	updated, err = f.erp.UpdateOrderDeliveryFee(ctx, order.ID, 0)
	if err != nil || updated.DeliveryFeeCents != 0 || updated.TotalCents != 200 {
		t.Fatalf("clear fee: %+v, %v", updated, err)
	}
	if _, err := f.erp.UpdateOrderDeliveryFee(ctx, pickup.ID, 100); !errors.Is(err, domain.ErrInvalidOrder) {
		t.Fatalf("expected ErrInvalidOrder for fee on pickup order, got %v", err)
	}
	if _, err := f.erp.UpdateOrderDeliveryFee(ctx, order.ID, 300); err != nil {
		t.Fatalf("restore fee: %v", err)
	}

	// Clearing the delivery address clears the fee and adjusts the total.
	cleared, err := f.erp.UpdateOrderAddress(ctx, order.ID, nil)
	if err != nil || cleared.DeliveryAddress != nil || cleared.DeliveryFeeCents != 0 || cleared.TotalCents != 200 {
		t.Fatalf("clear address should clear fee: %+v, %v", cleared, err)
	}
	if _, err := f.erp.UpdateOrderAddress(ctx, order.ID, address); err != nil {
		t.Fatalf("restore address: %v", err)
	}
	if _, err := f.erp.UpdateOrderDeliveryFee(ctx, order.ID, 300); err != nil {
		t.Fatalf("reapply fee: %v", err)
	}

	// Completing an order locks its fee; cancelling preserves fee and total history.
	if _, err := f.erp.UpdateOrderStatus(ctx, order.ID, domain.OrderStatusCompleted); err != nil {
		t.Fatalf("complete order: %v", err)
	}
	if _, err := f.erp.UpdateOrderDeliveryFee(ctx, order.ID, 999); !errors.Is(err, domain.ErrOrderLocked) {
		t.Fatalf("expected ErrOrderLocked editing completed order fee, got %v", err)
	}
	locked, _ := f.erp.GetOrder(ctx, order.ID)
	if locked.DeliveryFeeCents != 300 || locked.TotalCents != 500 {
		t.Fatalf("completed order fee changed: %+v", locked)
	}

	cancelledOrder, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		Lines:            []domain.OrderLine{{SKU: "A-1", Quantity: 1}},
		DeliveryAddress:  address,
		DeliveryFeeCents: 150,
	})
	if err != nil {
		t.Fatalf("place second fee order: %v", err)
	}
	cancelled, err := f.erp.UpdateOrderStatus(ctx, cancelledOrder.ID, domain.OrderStatusCancelled)
	if err != nil || cancelled.DeliveryFeeCents != 150 || cancelled.TotalCents != 250 {
		t.Fatalf("cancel should preserve fee history: %+v, %v", cancelled, err)
	}
	if _, err := f.erp.UpdateOrderDeliveryFee(ctx, cancelledOrder.ID, 0); !errors.Is(err, domain.ErrOrderLocked) {
		t.Fatalf("expected ErrOrderLocked editing cancelled order fee, got %v", err)
	}
}

func TestEditablePendingOrderItemsAndAuditLog(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	widget := f.createProduct(t, "EDIT-A", "Editable Widget", 1000, 10)
	gadget := f.createProduct(t, "EDIT-B", "Editable Gadget", 2500, 5)

	order, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		Lines: []domain.OrderLine{{SKU: "EDIT-A", Quantity: 2}},
	})
	if err != nil {
		t.Fatalf("place order: %v", err)
	}
	if len(order.Items) != 1 || order.TotalCents != 2000 {
		t.Fatalf("unexpected placed order: %+v", order)
	}
	firstItemID := order.Items[0].ID

	// Repricing the catalog must not change a kept line's unit price snapshot.
	f.updateSimpleProduct(t, widget, "EDIT-A", "Editable Widget", "test product", 9999, true)

	// Increase the kept quantity and add a new line from the catalog.
	updated, err := f.erp.UpdateOrderItems(ctx, order.ID, []domain.OrderItemUpdate{
		{ItemID: firstItemID, Quantity: 4},
		{SKU: "EDIT-B", Quantity: 2},
	})
	if err != nil {
		t.Fatalf("update items: %v", err)
	}
	if len(updated.Items) != 2 || updated.TotalCents != 9000 {
		t.Fatalf("unexpected updated order: %+v", updated)
	}
	if updated.Items[0].ID != firstItemID || updated.Items[0].UnitPriceCents != 1000 ||
		updated.Items[0].Quantity != 4 {
		t.Fatalf("kept line snapshot/price changed: %+v", updated.Items[0])
	}
	if updated.Items[1].SKU != "EDIT-B" || updated.Items[1].Name != "Editable Gadget" ||
		updated.Items[1].Quantity != 2 || updated.Items[1].UnitPriceCents != 2500 {
		t.Fatalf("new line snapshot wrong: %+v", updated.Items[1])
	}
	a, _ := f.erp.GetProduct(ctx, widget.ID)
	b, _ := f.erp.GetProduct(ctx, gadget.ID)
	if a.Variants[0].StockQty != 6 || b.Variants[0].StockQty != 3 {
		t.Fatalf("stock after edit wrong: A=%d B=%d", a.Variants[0].StockQty, b.Variants[0].StockQty)
	}

	// Decrease one line and remove the other; both restore stock and log it.
	secondItemID := updated.Items[1].ID
	shrunk, err := f.erp.UpdateOrderItems(ctx, order.ID, []domain.OrderItemUpdate{
		{ItemID: secondItemID, Quantity: 1},
	})
	if err != nil {
		t.Fatalf("remove line and decrease: %v", err)
	}
	if len(shrunk.Items) != 1 || shrunk.Items[0].ID != secondItemID ||
		shrunk.Items[0].Quantity != 1 || shrunk.TotalCents != 2500 {
		t.Fatalf("unexpected shrunk order: %+v", shrunk)
	}
	a, _ = f.erp.GetProduct(ctx, widget.ID)
	b, _ = f.erp.GetProduct(ctx, gadget.ID)
	if a.Variants[0].StockQty != 10 || b.Variants[0].StockQty != 4 {
		t.Fatalf("stock after removal/decrease wrong: A=%d B=%d", a.Variants[0].StockQty, b.Variants[0].StockQty)
	}

	// Every quantity/removal/addition produced an order_edit audit entry.
	movements, err := f.inventorySvc.ListStockMovements(ctx, "", 100)
	if err != nil {
		t.Fatalf("list movements: %v", err)
	}
	editMovements := 0
	for _, movement := range movements {
		if movement.Source == domain.StockSourceOrderEdit && movement.OrderID == order.ID {
			editMovements++
		}
	}
	// Each original placement has one sale movement (2), plus four order edits:
	// A +2, B -2, A +4 removal, B +1 decrease.
	if editMovements != 4 {
		t.Fatalf("expected 4 order_edit movements, got %d: %+v", editMovements, movements)
	}

	// Insufficient stock rolls the whole edit back, leaving order and stock intact.
	if _, err := f.erp.UpdateOrderItems(ctx, order.ID, []domain.OrderItemUpdate{
		{ItemID: secondItemID, Quantity: 999},
	}); !errors.Is(err, domain.ErrInsufficientStock) {
		t.Fatalf("expected ErrInsufficientStock, got %v", err)
	}
	reloaded, _ := f.erp.GetOrder(ctx, order.ID)
	if len(reloaded.Items) != 1 || reloaded.Items[0].Quantity != 1 || reloaded.TotalCents != 2500 {
		t.Fatalf("failed edit partially applied: %+v", reloaded)
	}
	b, _ = f.erp.GetProduct(ctx, gadget.ID)
	if b.Variants[0].StockQty != 4 {
		t.Fatalf("failed edit changed stock: %d", b.Variants[0].StockQty)
	}

	// Validation guards: unknown item, duplicate item and empty result.
	if _, err := f.erp.UpdateOrderItems(ctx, order.ID, []domain.OrderItemUpdate{
		{ItemID: "missing", Quantity: 1},
	}); !errors.Is(err, domain.ErrInvalidOrder) {
		t.Fatalf("unknown item id: expected ErrInvalidOrder, got %v", err)
	}
	if _, err := f.erp.UpdateOrderItems(ctx, order.ID, []domain.OrderItemUpdate{
		{ItemID: secondItemID, Quantity: 1},
		{ItemID: secondItemID, Quantity: 2},
	}); !errors.Is(err, domain.ErrInvalidOrder) {
		t.Fatalf("duplicate item id: expected ErrInvalidOrder, got %v", err)
	}
	if _, err := f.erp.UpdateOrderItems(ctx, order.ID, nil); !errors.Is(err, domain.ErrInvalidOrder) {
		t.Fatalf("empty items: expected ErrInvalidOrder, got %v", err)
	}
	if _, err := f.erp.UpdateOrderItems(ctx, order.ID, []domain.OrderItemUpdate{
		{SKU: "NOPE", Quantity: 1},
	}); !errors.Is(err, domain.ErrInvalidSKU) {
		t.Fatalf("unknown SKU: expected ErrInvalidSKU, got %v", err)
	}

	// Completed and cancelled orders lock their items.
	completed, err := f.erp.UpdateOrderStatus(ctx, order.ID, domain.OrderStatusCompleted)
	if err != nil {
		t.Fatalf("complete order: %v", err)
	}
	if _, err := f.erp.UpdateOrderItems(ctx, completed.ID, []domain.OrderItemUpdate{
		{ItemID: secondItemID, Quantity: 2},
	}); !errors.Is(err, domain.ErrOrderLocked) {
		t.Fatalf("completed order edit: expected ErrOrderLocked, got %v", err)
	}

	other, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		Lines: []domain.OrderLine{{SKU: "EDIT-A", Quantity: 1}},
	})
	if err != nil {
		t.Fatalf("place second order: %v", err)
	}
	if _, err := f.erp.UpdateOrderStatus(ctx, other.ID, domain.OrderStatusCancelled); err != nil {
		t.Fatalf("cancel second order: %v", err)
	}
	otherItemID := other.Items[0].ID
	if _, err := f.erp.UpdateOrderItems(ctx, other.ID, []domain.OrderItemUpdate{
		{ItemID: otherItemID, Quantity: 2},
	}); !errors.Is(err, domain.ErrOrderLocked) {
		t.Fatalf("cancelled order edit: expected ErrOrderLocked, got %v", err)
	}
}

func TestOrderManualAddressSavesToCustomer(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	f.createProduct(t, "SAVE-1", "Saveable", 100, 50)
	city, err := f.customerSvc.CreateAddressField(ctx, &domain.AddressFieldDefinition{
		Name: "City", FieldType: domain.AddressFieldText, Enabled: true,
	})
	if err != nil {
		t.Fatalf("create city field: %v", err)
	}
	line := []domain.OrderLine{{SKU: "SAVE-1", Quantity: 1}}
	customer := f.createCustomer(t, "Address Saver")
	if len(customer.Addresses) != 0 {
		t.Fatalf("expected customer with no addresses, got %+v", customer.Addresses)
	}

	home := &domain.OrderAddressRequest{
		Label: "Home", Line1: "1 Main St", Line2: "Near park",
		Attributes: map[string]string{city.ID: "Cairo"},
	}
	first, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		CustomerID: customer.ID, Lines: line, DeliveryAddress: home,
	})
	if err != nil {
		t.Fatalf("place order with manual address: %v", err)
	}
	if first.DeliveryAddress == nil || first.DeliveryAddress.Line1 != "1 Main St" {
		t.Fatalf("order snapshot missing: %+v", first.DeliveryAddress)
	}
	saved, err := f.customerSvc.Get(ctx, customer.ID)
	if err != nil {
		t.Fatalf("reload customer: %v", err)
	}
	if len(saved.Addresses) != 1 {
		t.Fatalf("expected manual order address saved to customer, got %+v", saved.Addresses)
	}
	if !saved.Addresses[0].IsDefault || saved.Addresses[0].Label != "Home" ||
		saved.Addresses[0].Line1 != "1 Main St" || saved.Addresses[0].Line2 != "Near park" ||
		saved.Addresses[0].Attributes[city.ID] != "Cairo" {
		t.Fatalf("unexpected saved customer address: %+v", saved.Addresses[0])
	}

	// Placing another order with the exact same manual address must not duplicate it.
	if _, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		CustomerID: customer.ID, Lines: line, DeliveryAddress: home,
	}); err != nil {
		t.Fatalf("place duplicate manual address order: %v", err)
	}
	saved, _ = f.customerSvc.Get(ctx, customer.ID)
	if len(saved.Addresses) != 1 {
		t.Fatalf("duplicate manual address created extra customer addresses: %+v", saved.Addresses)
	}

	// A second distinct manual address is saved but does not replace the default.
	work := &domain.OrderAddressRequest{Label: "Work", Line1: "2 Office Rd"}
	second, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		CustomerID: customer.ID, Lines: line, DeliveryAddress: work,
	})
	if err != nil {
		t.Fatalf("place second manual address order: %v", err)
	}
	saved, _ = f.customerSvc.Get(ctx, customer.ID)
	if len(saved.Addresses) != 2 || !saved.Addresses[0].IsDefault || saved.Addresses[1].IsDefault {
		t.Fatalf("second manual address should be saved non-default: %+v", saved.Addresses)
	}
	if saved.Addresses[1].Line1 != "2 Office Rd" {
		t.Fatalf("second address not saved correctly: %+v", saved.Addresses[1])
	}

	// Editing a pending order to a new manual address also saves it to the customer.
	updated, err := f.erp.UpdateOrderAddress(ctx, second.ID, &domain.OrderAddressRequest{
		Label: "Warehouse", Line1: "3 Dock St",
	})
	if err != nil {
		t.Fatalf("update order address: %v", err)
	}
	if updated.DeliveryAddress == nil || updated.DeliveryAddress.Line1 != "3 Dock St" {
		t.Fatalf("updated snapshot wrong: %+v", updated.DeliveryAddress)
	}
	saved, _ = f.customerSvc.Get(ctx, customer.ID)
	if len(saved.Addresses) != 3 || !saved.Addresses[0].IsDefault || saved.Addresses[2].Line1 != "3 Dock St" {
		t.Fatalf("updated manual address not saved to customer: %+v", saved.Addresses)
	}

	// Selecting a saved address must not duplicate it.
	if _, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		CustomerID: customer.ID, Lines: line,
		DeliveryAddress: &domain.OrderAddressRequest{AddressID: saved.Addresses[0].ID},
	}); err != nil {
		t.Fatalf("place order with saved address: %v", err)
	}
	saved, _ = f.customerSvc.Get(ctx, customer.ID)
	if len(saved.Addresses) != 3 {
		t.Fatalf("saved address selection duplicated customer addresses: %+v", saved.Addresses)
	}

	// Walk-in manual addresses remain order snapshots only.
	walkIn, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		Lines: line, DeliveryAddress: &domain.OrderAddressRequest{Label: "Site", Line1: "9 Walk Rd"},
	})
	if err != nil || walkIn.DeliveryAddress == nil || walkIn.DeliveryAddress.Line1 != "9 Walk Rd" {
		t.Fatalf("walk-in manual address: %+v, %v", walkIn, err)
	}
	saved, _ = f.customerSvc.Get(ctx, customer.ID)
	if len(saved.Addresses) != 3 {
		t.Fatalf("walk-in address leaked onto a customer: %+v", saved.Addresses)
	}

	// Later customer edits still never rewrite the order snapshot.
	saved.Addresses[0].Line1 = "999 Changed St"
	if _, err := f.customerSvc.Update(ctx, saved); err != nil {
		t.Fatalf("edit customer address: %v", err)
	}
	reloaded, err := f.erp.GetOrder(ctx, first.ID)
	if err != nil || reloaded.DeliveryAddress == nil || reloaded.DeliveryAddress.Line1 != "1 Main St" {
		t.Fatalf("order snapshot rewritten after customer edit: %+v, %v", reloaded, err)
	}
}

func TestEditableStockAndCompleteAuditLog(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	product := f.createProduct(t, "AUDIT-1", "Audit Widget", 500, 5)
	variantID := product.Variants[0].ID

	movements, err := f.inventorySvc.ListStockMovements(ctx, variantID, 50)
	if err != nil {
		t.Fatalf("list initial movements: %v", err)
	}
	if len(movements) != 1 || movements[0].Source != domain.StockSourceOpening ||
		movements[0].PreviousStock != 0 || movements[0].Delta != 5 || movements[0].NewStock != 5 ||
		movements[0].ProductName != "Audit Widget" || movements[0].SKU != "AUDIT-1" {
		t.Fatalf("unexpected opening movement: %+v", movements)
	}

	// Editing stock directly in the product form updates it and logs the delta.
	updated, err := f.erp.UpdateProduct(ctx, &domain.Product{
		ID: product.ID, Name: "Audit Widget", Description: "edited", IsActive: true,
		Variants: []domain.ProductVariant{
			{ID: variantID, SKU: "AUDIT-1", PriceCents: 500, StockQty: 9, IsActive: true},
		},
	})
	if err != nil || updated.Variants[0].StockQty != 9 {
		t.Fatalf("update product stock: %+v, %v", updated, err)
	}
	movements, _ = f.inventorySvc.ListStockMovements(ctx, variantID, 50)
	if len(movements) != 2 || movements[0].Source != domain.StockSourceProductEdit ||
		movements[0].PreviousStock != 5 || movements[0].Delta != 4 || movements[0].NewStock != 9 {
		t.Fatalf("expected product edit movement, got %+v", movements)
	}

	// Manual adjustments store reason and note.
	if _, err := f.inventorySvc.AdjustVariantStock(ctx, variantID, -2, "Damaged / lost", "torn packaging"); err != nil {
		t.Fatalf("manual adjust: %v", err)
	}
	movements, _ = f.inventorySvc.ListStockMovements(ctx, variantID, 50)
	if len(movements) != 3 || movements[0].Source != domain.StockSourceManual ||
		movements[0].Reason != "Damaged / lost" || movements[0].Note != "torn packaging" ||
		movements[0].PreviousStock != 9 || movements[0].Delta != -2 || movements[0].NewStock != 7 {
		t.Fatalf("manual adjustment movement wrong: %+v", movements[0])
	}

	// Orders record sale and cancellation movements linked to the order.
	order, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		Lines: []domain.OrderLine{{SKU: "AUDIT-1", Quantity: 3}},
	})
	if err != nil {
		t.Fatalf("place order: %v", err)
	}
	movements, _ = f.inventorySvc.ListStockMovements(ctx, variantID, 50)
	if len(movements) != 4 || movements[0].Source != domain.StockSourceOrderSale ||
		movements[0].OrderID != order.ID || movements[0].PreviousStock != 7 ||
		movements[0].Delta != -3 || movements[0].NewStock != 4 {
		t.Fatalf("order sale movement wrong: %+v", movements[0])
	}
	if _, err := f.erp.UpdateOrderStatus(ctx, order.ID, domain.OrderStatusCancelled); err != nil {
		t.Fatalf("cancel order: %v", err)
	}
	movements, _ = f.inventorySvc.ListStockMovements(ctx, variantID, 50)
	if len(movements) != 5 || movements[0].Source != domain.StockSourceOrderCancel ||
		movements[0].OrderID != order.ID || movements[0].PreviousStock != 4 ||
		movements[0].Delta != 3 || movements[0].NewStock != 7 {
		t.Fatalf("order cancel movement wrong: %+v", movements[0])
	}

	// History survives variant removal and product archival via snapshots.
	structured, err := f.erp.CreateProduct(ctx, &domain.Product{
		Name: "Removable", IsActive: true,
		Options: []domain.ProductOption{{Name: "Size", Values: []string{"S", "M"}}},
		Variants: []domain.ProductVariant{
			{SKU: "REM-S", Options: map[string]string{"size": "S"}, PriceCents: 100, StockQty: 2, IsActive: true},
			{SKU: "REM-M", Options: map[string]string{"size": "M"}, PriceCents: 100, StockQty: 4, IsActive: true},
		},
	})
	if err != nil {
		t.Fatalf("create structured product: %v", err)
	}
	var removedVariantID string
	var kept domain.ProductVariant
	for _, v := range structured.Variants {
		if v.SKU == "REM-S" {
			removedVariantID = v.ID
		} else {
			kept = v
		}
	}
	if _, err := f.erp.UpdateProduct(ctx, &domain.Product{
		ID: structured.ID, Name: "Removable", IsActive: true,
		Options: []domain.ProductOption{{Key: "size", Name: "Size", Values: []string{"S", "M"}}},
		Variants: []domain.ProductVariant{
			{ID: kept.ID, SKU: "REM-M", Options: map[string]string{"size": "M"}, PriceCents: 100, StockQty: 4, IsActive: true},
		},
	}); err != nil {
		t.Fatalf("remove variant: %v", err)
	}
	removedHistory, err := f.inventorySvc.ListStockMovements(ctx, removedVariantID, 10)
	if err != nil || len(removedHistory) != 1 || removedHistory[0].SKU != "REM-S" ||
		removedHistory[0].Delta != 2 || removedHistory[0].ProductName != "Removable" {
		t.Fatalf("removed variant history missing: %+v, %v", removedHistory, err)
	}

	archived := f.createProduct(t, "ARCH-1", "Archived", 100, 3)
	if err := f.erp.ArchiveProduct(ctx, archived.ID); err != nil {
		t.Fatalf("archive product: %v", err)
	}
	archivedHistory, err := f.inventorySvc.ListStockMovements(ctx, archived.Variants[0].ID, 10)
	if err != nil || len(archivedHistory) != 1 || archivedHistory[0].SKU != "ARCH-1" {
		t.Fatalf("archived product history missing: %+v, %v", archivedHistory, err)
	}

	// The business-wide ledger includes movements across all variants.
	all, err := f.inventorySvc.ListStockMovements(ctx, "", 100)
	if err != nil || len(all) < 6 {
		t.Fatalf("global stock ledger: len=%d err=%v", len(all), err)
	}
}

func TestStructuredVariantsCatalogStockAndHistory(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)

	product, err := f.erp.CreateProduct(ctx, &domain.Product{
		Name: "Tee", Description: "Cotton", IsActive: true,
		Options: []domain.ProductOption{
			{Name: "Color", Values: []string{"Red", "Blue"}},
			{Name: "Size", Values: []string{"S", "M"}},
		},
		Variants: []domain.ProductVariant{
			{SKU: "TS-RED-S", Options: map[string]string{"color": "Red", "size": "S"}, PriceCents: 1200, StockQty: 5, IsActive: true},
			{SKU: "TS-RED-M", Options: map[string]string{"color": "Red", "size": "M"}, PriceCents: 1300, StockQty: 2, IsActive: true},
			{SKU: "TS-BLUE-S", Options: map[string]string{"color": "Blue", "size": "S"}, PriceCents: 1200, StockQty: 3, IsActive: true},
			{SKU: "TS-BLUE-M", Options: map[string]string{"color": "Blue", "size": "M"}, PriceCents: 1300, StockQty: 1, IsActive: true},
		},
	})
	if err != nil {
		t.Fatalf("create variant product: %v", err)
	}
	if len(product.Options) != 2 || product.Options[0].Key != "color" || product.Options[1].Key != "size" {
		t.Fatalf("unexpected normalized options: %+v", product.Options)
	}
	if len(product.Variants) != 4 || product.StockQty != 11 {
		t.Fatalf("unexpected variants/stock: %+v stock=%d", product.Variants, product.StockQty)
	}
	labels := []string{"Red / S", "Red / M", "Blue / S", "Blue / M"}
	for i, want := range labels {
		if product.Variants[i].Label != want {
			t.Fatalf("variant %d label = %q, want %q", i, product.Variants[i].Label, want)
		}
	}
	byID := func(sku string) domain.ProductVariant {
		for _, v := range product.Variants {
			if v.SKU == sku {
				return v
			}
		}
		t.Fatalf("variant %s not found in %+v", sku, product.Variants)
		return domain.ProductVariant{}
	}
	redS, redM, blueS, blueM := byID("TS-RED-S"), byID("TS-RED-M"), byID("TS-BLUE-S"), byID("TS-BLUE-M")
	if blueS.ID == "" {
		t.Fatal("blueS missing id")
	}

	// Search matches variant SKU and variant label.
	if found, err := f.erp.ListProducts(ctx, "ts-blue", false); err != nil || len(found) != 1 || found[0].ID != product.ID {
		t.Fatalf("search by variant SKU: %+v, %v", found, err)
	}
	if found, err := f.erp.ListProducts(ctx, "blue / m", false); err != nil || len(found) != 1 || found[0].ID != product.ID {
		t.Fatalf("search by variant label: %+v, %v", found, err)
	}

	// Low stock tracks variants individually.
	overview, err := f.analyticsSvc.Overview(ctx, 2)
	if err != nil || overview.LowStockCount != 2 {
		t.Fatalf("expected 2 low-stock variants, got %+v err=%v", overview, err)
	}
	low, err := f.analyticsSvc.LowStock(ctx, 2)
	if err != nil || len(low) != 2 {
		t.Fatalf("low stock variants: %+v, %v", low, err)
	}
	if low[0].SKU != "TS-BLUE-M" || low[0].VariantLabel != "Blue / M" || low[0].ProductName != "Tee" {
		t.Fatalf("unexpected low stock item: %+v", low[0])
	}

	// Explicit variant stock adjustments.
	adjusted, err := f.inventorySvc.AdjustVariantStock(ctx, redM.ID, 3, "Restock", "")
	if err != nil || adjusted.StockQty != 14 {
		t.Fatalf("adjust redM +3: %+v, %v", adjusted, err)
	}
	if _, err := f.inventorySvc.AdjustVariantStock(ctx, blueM.ID, -2, "Damaged / lost", ""); !errors.Is(err, domain.ErrInsufficientStock) {
		t.Fatalf("expected ErrInsufficientStock, got %v", err)
	}

	// Ordering resolves the variant SKU and decrements only that variant's stock.
	order, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		CustomerID: f.createCustomer(t, "Buyer").ID,
		Lines: []domain.OrderLine{
			{SKU: "ts-red-s", Quantity: 2},
			{SKU: "TS-BLUE-M", Quantity: 1},
		},
	})
	if err != nil {
		t.Fatalf("place variant order: %v", err)
	}
	if order.TotalCents != 2*1200+1300 || len(order.Items) != 2 {
		t.Fatalf("unexpected order totals/items: %+v", order)
	}
	item := order.Items[0]
	if item.VariantID != redS.ID || item.VariantLabel != "Red / S" || item.SKU != "TS-RED-S" ||
		item.Name != "Tee" || item.UnitPriceCents != 1200 {
		t.Fatalf("unexpected item snapshot: %+v", item)
	}
	if len(item.VariantOptions) != 2 ||
		item.VariantOptions[0].Key != "color" || item.VariantOptions[0].Name != "Color" || item.VariantOptions[0].Value != "Red" ||
		item.VariantOptions[1].Key != "size" || item.VariantOptions[1].Name != "Size" || item.VariantOptions[1].Value != "S" {
		t.Fatalf("unexpected option snapshot: %+v", item.VariantOptions)
	}
	reloaded, _ := f.erp.GetProduct(ctx, product.ID)
	for _, v := range reloaded.Variants {
		switch v.SKU {
		case "TS-RED-S":
			if v.StockQty != 3 {
				t.Fatalf("redS stock should be 3, got %d", v.StockQty)
			}
		case "TS-RED-M":
			if v.StockQty != 5 {
				t.Fatalf("redM stock should stay 5, got %d", v.StockQty)
			}
		case "TS-BLUE-S":
			if v.StockQty != 3 {
				t.Fatalf("blueS stock should stay 3, got %d", v.StockQty)
			}
		case "TS-BLUE-M":
			if v.StockQty != 0 {
				t.Fatalf("blueM stock should be 0, got %d", v.StockQty)
			}
		}
	}

	// Update: rename option value, change prices, drop unused variants, add a
	// new variant and keep requested stock values. Order history stays frozen.
	updated, err := f.erp.UpdateProduct(ctx, &domain.Product{
		ID: product.ID, Name: "Tee Premium", Description: "Soft cotton", IsActive: true,
		Options: []domain.ProductOption{
			{Key: "color", Name: "Colour", Values: []string{"Crimson", "Blue"}},
			{Key: "size", Name: "Size", Values: []string{"S", "M", "L"}},
		},
		Variants: []domain.ProductVariant{
			{ID: redS.ID, SKU: "TS-RED-S", Options: map[string]string{"color": "Crimson", "size": "S"}, PriceCents: 9999, StockQty: 3, IsActive: true},
			{ID: blueM.ID, SKU: "TS-BLUE-M", Options: map[string]string{"color": "Blue", "size": "M"}, PriceCents: 1500, StockQty: 0, IsActive: true},
			{SKU: "TS-BLUE-L", Options: map[string]string{"color": "Blue", "size": "L"}, PriceCents: 1600, StockQty: 7, IsActive: true},
		},
	})
	if err != nil {
		t.Fatalf("update variant product: %v", err)
	}
	if len(updated.Variants) != 3 {
		t.Fatalf("expected 3 remaining variants, got %+v", updated.Variants)
	}
	for _, v := range updated.Variants {
		switch v.SKU {
		case "TS-RED-S":
			if v.StockQty != 3 || v.PriceCents != 9999 || v.Label != "Crimson / S" {
				t.Fatalf("redS update wrong: %+v", v)
			}
		case "TS-BLUE-M":
			if v.StockQty != 0 || v.PriceCents != 1500 || v.Label != "Blue / M" {
				t.Fatalf("blueM update wrong: %+v", v)
			}
		case "TS-BLUE-L":
			if v.StockQty != 7 || v.Label != "Blue / L" {
				t.Fatalf("blueL new variant wrong: %+v", v)
			}
		default:
			t.Fatalf("unexpected variant after update: %+v", v)
		}
	}
	// Removed unused variants are hard-deleted; their SKUs can be reused.
	if _, err := f.erp.CreateProduct(ctx, &domain.Product{
		Name: "Reuse SKUs", IsActive: true,
		Options: []domain.ProductOption{{Name: "Size", Values: []string{"S", "M"}}},
		Variants: []domain.ProductVariant{
			{SKU: "TS-RED-M", Options: map[string]string{"size": "S"}, PriceCents: 1, IsActive: true},
			{SKU: "TS-BLUE-S", Options: map[string]string{"size": "M"}, PriceCents: 1, IsActive: true},
		},
	}); err != nil {
		t.Fatalf("reuse removed variant SKUs: %v", err)
	}

	// Old order still shows the original snapshot even after catalog edits.
	reloadedOrder, err := f.erp.GetOrder(ctx, order.ID)
	if err != nil {
		t.Fatalf("reload order: %v", err)
	}
	item = reloadedOrder.Items[0]
	if item.VariantLabel != "Red / S" || item.Name != "Tee" || item.UnitPriceCents != 1200 ||
		item.VariantOptions[0].Name != "Color" || item.VariantOptions[0].Value != "Red" {
		t.Fatalf("order history was rewritten: %+v", item)
	}

	// Removing a variant that appears in orders archives it instead of deleting.
	removed, err := f.erp.UpdateProduct(ctx, &domain.Product{
		ID: product.ID, Name: "Tee Premium", IsActive: true,
		Options: []domain.ProductOption{
			{Key: "color", Name: "Colour", Values: []string{"Crimson", "Blue"}},
			{Key: "size", Name: "Size", Values: []string{"S", "M", "L"}},
		},
		Variants: []domain.ProductVariant{
			{ID: blueM.ID, SKU: "TS-BLUE-M", Options: map[string]string{"color": "Blue", "size": "M"}, PriceCents: 1500, StockQty: 0, IsActive: true},
			{SKU: "TS-BLUE-L", Options: map[string]string{"color": "Blue", "size": "L"}, PriceCents: 1600, StockQty: 7, IsActive: true},
		},
	})
	if err != nil {
		t.Fatalf("remove used variant: %v", err)
	}
	if len(removed.Variants) != 2 {
		t.Fatalf("expected used variant hidden, got %+v", removed.Variants)
	}
	if _, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{Lines: []domain.OrderLine{{SKU: "TS-RED-S", Quantity: 1}}}); !errors.Is(err, domain.ErrInvalidSKU) {
		t.Fatalf("archived variant should not be orderable, got %v", err)
	}
	// Archived variant's SKU is freed for future products too.
	if _, err := f.erp.CreateProduct(ctx, &domain.Product{
		Name: "Reuse archived SKU", IsActive: true,
		Variants: []domain.ProductVariant{{SKU: "TS-RED-S", PriceCents: 1, IsActive: true}},
	}); err != nil {
		t.Fatalf("reuse archived variant SKU: %v", err)
	}

	// Cancelling restores stock on the archived variant without needing it listed.
	cancelled, err := f.erp.UpdateOrderStatus(ctx, order.ID, domain.OrderStatusCancelled)
	if err != nil || cancelled.Status != domain.OrderStatusCancelled {
		t.Fatalf("cancel variant order: %+v, %v", cancelled, err)
	}

	// Inactive variants cannot be ordered and do not count as low stock.
	inactiveProduct, err := f.erp.CreateProduct(ctx, &domain.Product{
		Name: "Inactive Variant Product", IsActive: true,
		Options: []domain.ProductOption{{Name: "Edition", Values: []string{"A", "B"}}},
		Variants: []domain.ProductVariant{
			{SKU: "IV-A", Options: map[string]string{"edition": "A"}, PriceCents: 100, StockQty: 10, IsActive: true},
			{SKU: "IV-B", Options: map[string]string{"edition": "B"}, PriceCents: 100, StockQty: 1, IsActive: false},
		},
	})
	if err != nil {
		t.Fatalf("create inactive variant product: %v", err)
	}
	if _, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{Lines: []domain.OrderLine{{SKU: "IV-B", Quantity: 1}}}); !errors.Is(err, domain.ErrInvalidSKU) {
		t.Fatalf("inactive variant should not be orderable, got %v", err)
	}
	overview, err = f.analyticsSvc.Overview(ctx, 2)
	if err != nil {
		t.Fatalf("overview after inactive variant: %v", err)
	}
	activeLow, err := f.analyticsSvc.LowStock(ctx, 2)
	if err != nil {
		t.Fatalf("low stock after inactive variant: %v", err)
	}
	for _, entry := range activeLow {
		if entry.VariantID == inactiveProduct.Variants[1].ID || entry.SKU == "IV-B" {
			t.Fatalf("inactive variant counted as low stock: %+v", entry)
		}
	}
}

func TestMigrationUpdatesLegacyDefaultCurrencyToEGP(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "legacy-currency.sqlite")
	db, err := sql.Open("sqlite", "file:"+path+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatalf("open legacy sqlite: %v", err)
	}
	if _, err := db.ExecContext(ctx, `
		CREATE TABLE schema_migrations (
			version    INTEGER PRIMARY KEY,
			applied_at TEXT NOT NULL
		)`); err != nil {
		t.Fatalf("create schema_migrations: %v", err)
	}
	for _, item := range []struct {
		version int
		file    string
	}{
		{1, "0001_init.sql"},
		{2, "0002_customer_addresses.sql"},
		{3, "0003_order_addresses.sql"},
		{4, "0004_products_variants.sql"},
		{5, "0005_order_delivery_fee.sql"},
		{6, "0006_stock_movements.sql"},
		{7, "0007_geo_addresses.sql"},
	} {
		content, err := os.ReadFile(filepath.Join("migrations", item.file))
		if err != nil {
			t.Fatalf("read %s: %v", item.file, err)
		}
		if _, err := db.ExecContext(ctx, string(content)); err != nil {
			t.Fatalf("apply %s: %v", item.file, err)
		}
		if _, err := db.ExecContext(ctx,
			`INSERT INTO schema_migrations (version, applied_at) VALUES (?, '2025-01-01T00:00:00Z')`,
			item.version,
		); err != nil {
			t.Fatalf("record %s: %v", item.file, err)
		}
	}
	if _, err := db.ExecContext(ctx, `UPDATE settings SET value = 'USD' WHERE key = 'currency'`); err != nil {
		t.Fatalf("seed legacy USD: %v", err)
	}
	if err := db.Close(); err != nil {
		t.Fatalf("close legacy db: %v", err)
	}

	st, err := store.Open(path)
	if err != nil {
		t.Fatalf("open migrated store: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })
	settings, err := store.NewSettingsRepository(st).Get(ctx)
	if err != nil {
		t.Fatalf("get migrated settings: %v", err)
	}
	if settings.Currency != "EGP" {
		t.Fatalf("expected migrated default currency EGP, got %q", settings.Currency)
	}
}

func TestMigrationBackfillsLegacyProductsAndOrders(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "legacy.sqlite")

	// Build a database at the schema version before product variants existed,
	// with a live product, an archived product and historical order items.
	db, err := sql.Open("sqlite", "file:"+path+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatalf("open legacy sqlite: %v", err)
	}
	if _, err := db.ExecContext(ctx, `
		CREATE TABLE schema_migrations (
			version    INTEGER PRIMARY KEY,
			applied_at TEXT NOT NULL
		)`); err != nil {
		t.Fatalf("create schema_migrations: %v", err)
	}
	for _, item := range []struct {
		version int
		file    string
	}{
		{1, "0001_init.sql"},
		{2, "0002_customer_addresses.sql"},
		{3, "0003_order_addresses.sql"},
	} {
		content, err := os.ReadFile(filepath.Join("migrations", item.file))
		if err != nil {
			t.Fatalf("read %s: %v", item.file, err)
		}
		if _, err := db.ExecContext(ctx, string(content)); err != nil {
			t.Fatalf("apply %s: %v", item.file, err)
		}
		if _, err := db.ExecContext(ctx,
			`INSERT INTO schema_migrations (version, applied_at) VALUES (?, '2025-01-01T00:00:00Z')`,
			item.version,
		); err != nil {
			t.Fatalf("record %s: %v", item.file, err)
		}
	}
	if _, err := db.ExecContext(ctx, `
		INSERT INTO products (
			id, sku, name, description, price_cents, stock_qty, is_active,
			created_at, updated_at, deleted_at
		) VALUES
		('p-live', 'OLD-1', 'Old Widget', 'legacy desc', 4200, 7, 1,
		 '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z', NULL),
		('p-arch', 'OLD-2', 'Old Archived', '', 100, 3, 1,
		 '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z', '2025-01-03T00:00:00Z');

		INSERT INTO orders (id, customer_id, total_cents, status, notes, created_at, updated_at)
		VALUES ('o-1', NULL, 8400, 'completed', 'legacy order',
		 '2025-01-02T00:00:00Z', '2025-01-02T00:00:00Z');

		INSERT INTO order_items (id, order_id, product_id, sku, name, quantity, unit_price_cents)
		VALUES ('oi-1', 'o-1', 'p-live', 'OLD-1', 'Old Widget', 2, 4200);
	`); err != nil {
		t.Fatalf("seed legacy data: %v", err)
	}
	if err := db.Close(); err != nil {
		t.Fatalf("close legacy db: %v", err)
	}

	st, err := store.Open(path)
	if err != nil {
		t.Fatalf("open migrated store: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })
	products := store.NewProductRepository(st)
	inventoryRepo := store.NewInventoryRepository(st)
	orders := store.NewOrderRepository(st)

	live, err := products.GetByID(ctx, "p-live")
	if err != nil {
		t.Fatalf("get migrated product: %v", err)
	}
	if len(live.Options) != 0 || len(live.Variants) != 1 {
		t.Fatalf("legacy product should have one default variant: %+v", live)
	}
	variant := live.Variants[0]
	if variant.SKU != "OLD-1" || variant.PriceCents != 4200 || variant.StockQty != 7 ||
		variant.Label != "" || len(variant.Options) != 0 || !variant.IsActive {
		t.Fatalf("legacy variant fields not preserved: %+v", variant)
	}
	if _, err := products.GetByID(ctx, "p-arch"); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("archived legacy product should stay archived, got %v", err)
	}
	seeded, err := inventoryRepo.ListStockMovements(ctx, variant.ID, 10)
	if err != nil || len(seeded) != 1 || seeded[0].Source != domain.StockSourceOpeningBalance ||
		seeded[0].PreviousStock != 0 || seeded[0].Delta != 7 || seeded[0].NewStock != 7 ||
		seeded[0].ProductName != "Old Widget" || seeded[0].SKU != "OLD-1" {
		t.Fatalf("expected seeded opening-balance movement, got %+v, %v", seeded, err)
	}
	if listed, err := products.List(ctx, "", true); err != nil || len(listed) != 1 || listed[0].ID != "p-live" {
		t.Fatalf("list migrated products: %+v, %v", listed, err)
	}

	historical, err := orders.GetByID(ctx, "o-1")
	if err != nil {
		t.Fatalf("get migrated order: %v", err)
	}
	if historical.DeliveryFeeCents != 0 || historical.TotalCents != 8400 {
		t.Fatalf("legacy order should default to free delivery: %+v", historical)
	}
	if len(historical.Items) != 1 {
		t.Fatalf("migrated order items: %+v", historical.Items)
	}
	item := historical.Items[0]
	if item.VariantID != variant.ID || item.VariantLabel != "" || len(item.VariantOptions) != 0 ||
		item.SKU != "OLD-1" || item.Name != "Old Widget" || item.Quantity != 2 || item.UnitPriceCents != 4200 {
		t.Fatalf("legacy order item not backfilled correctly: %+v", item)
	}

	// The migrated catalog can still be ordered and cancelled normally.
	svc := erp.NewService(products, orders)
	placed, err := svc.PlaceOrder(ctx, domain.PlaceOrderCommand{
		Lines: []domain.OrderLine{{SKU: "old-1", Quantity: 1}},
	})
	if err != nil {
		t.Fatalf("place order on migrated product: %v", err)
	}
	if len(placed.Items) != 1 || placed.Items[0].VariantID != variant.ID || placed.Items[0].UnitPriceCents != 4200 {
		t.Fatalf("new order did not resolve legacy variant: %+v", placed.Items)
	}
	afterOrder, _ := products.GetByID(ctx, "p-live")
	if afterOrder.StockQty != 6 {
		t.Fatalf("legacy stock should decrement to 6, got %d", afterOrder.StockQty)
	}
	if _, err := svc.UpdateOrderStatus(ctx, placed.ID, domain.OrderStatusCancelled); err != nil {
		t.Fatalf("cancel order on migrated product: %v", err)
	}
	afterCancel, _ := products.GetByID(ctx, "p-live")
	if afterCancel.StockQty != 7 {
		t.Fatalf("legacy stock should restore to 7, got %d", afterCancel.StockQty)
	}
	history, err := inventoryRepo.ListStockMovements(ctx, variant.ID, 10)
	if err != nil || len(history) != 3 || history[0].Source != domain.StockSourceOrderCancel ||
		history[1].Source != domain.StockSourceOrderSale ||
		history[2].Source != domain.StockSourceOpeningBalance {
		t.Fatalf("unexpected migrated stock history: %+v, %v", history, err)
	}

	// Reopening an already-migrated database must not seed opening balances again.
	if err := st.Close(); err != nil {
		t.Fatalf("close migrated store: %v", err)
	}
	reopened, err := store.Open(path)
	if err != nil {
		t.Fatalf("reopen migrated store: %v", err)
	}
	t.Cleanup(func() { _ = reopened.Close() })
	reopenedProducts := store.NewProductRepository(reopened)
	reopenedInventory := store.NewInventoryRepository(reopened)
	again, err := reopenedInventory.ListStockMovements(ctx, variant.ID, 10)
	if err != nil || len(again) != 3 {
		t.Fatalf("reopen reseeded or lost stock history: len=%d err=%v history=%+v",
			len(again), err, again)
	}
	if _, err := reopenedInventory.AdjustVariantStock(ctx, variant.ID, 2, "Restock", "after reopen"); err != nil {
		t.Fatalf("adjust stock after reopen: %v", err)
	}
	afterReopen, _ := reopenedProducts.GetByID(ctx, "p-live")
	afterHistory, _ := reopenedInventory.ListStockMovements(ctx, variant.ID, 10)
	if afterReopen.StockQty != 9 || len(afterHistory) != 4 ||
		afterHistory[0].PreviousStock != 7 || afterHistory[0].NewStock != 9 {
		t.Fatalf("post-reopen ledger mismatch: stock=%d history=%+v",
			afterReopen.StockQty, afterHistory)
	}
}

func TestUnifiedOrderLifecycleStockAndHistory(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	product := f.createProduct(t, "LIFE-1", "Lifecycle Widget", 1000, 10)
	stock := func() int {
		t.Helper()
		p, err := f.erp.GetProduct(ctx, product.ID)
		if err != nil {
			t.Fatalf("get product: %v", err)
		}
		return p.StockQty
	}
	place := func(qty int) *domain.Order {
		t.Helper()
		o, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
			Lines: []domain.OrderLine{{SKU: "LIFE-1", Quantity: qty}},
		})
		if err != nil {
			t.Fatalf("place order: %v", err)
		}
		return o
	}

	// Pending and processing orders can be cancelled, restoring stock once.
	order := place(3)
	if stock() != 7 || order.Status != domain.OrderStatusPending {
		t.Fatalf("expected pending order with stock 7, got %s stock=%d", order.Status, stock())
	}
	if _, err := f.erp.UpdateOrderStatus(ctx, order.ID, domain.OrderStatusProcessing); err != nil {
		t.Fatalf("start processing: %v", err)
	}
	if stock() != 7 {
		t.Fatalf("starting processing must not change stock, got %d", stock())
	}
	if _, err := f.erp.UpdateOrderStatus(ctx, order.ID, domain.OrderStatusCancelled); err != nil {
		t.Fatalf("cancel processing order: %v", err)
	}
	if stock() != 10 {
		t.Fatalf("cancel should restore stock to 10, got %d", stock())
	}
	if _, err := f.erp.UpdateOrderStatus(ctx, order.ID, domain.OrderStatusCancelled); err != nil {
		t.Fatalf("idempotent cancel: %v", err)
	}
	if stock() != 10 {
		t.Fatalf("repeated cancel must not restore twice, got %d", stock())
	}
	if _, err := f.erp.UpdateOrderStatus(ctx, order.ID, domain.OrderStatusReturned); !errors.Is(err, domain.ErrInvalidTransition) {
		t.Fatalf("cancelled order cannot be returned later, got %v", err)
	}

	// Completed orders can be returned and restock exactly once.
	completed := place(2)
	if _, err := f.erp.UpdateOrderStatus(ctx, completed.ID, domain.OrderStatusCompleted); err != nil {
		t.Fatalf("complete: %v", err)
	}
	if stock() != 8 {
		t.Fatalf("completion keeps stock deducted, got %d", stock())
	}
	if _, err := f.erp.UpdateOrderStatus(ctx, completed.ID, domain.OrderStatusReturned); err != nil {
		t.Fatalf("return completed order: %v", err)
	}
	if stock() != 10 {
		t.Fatalf("return should restore stock to 10, got %d", stock())
	}
	if _, err := f.erp.UpdateOrderStatus(ctx, completed.ID, domain.OrderStatusReturned); err != nil {
		t.Fatalf("idempotent return: %v", err)
	}
	if stock() != 10 {
		t.Fatalf("repeated return must not restore twice, got %d", stock())
	}

	// Processing orders cannot ship until a shipment snapshot is resolved.
	shipping := place(1)
	if _, err := f.erp.UpdateOrderStatus(ctx, shipping.ID, domain.OrderStatusShipped); !errors.Is(err, domain.ErrInvalidTransition) {
		t.Fatalf("pending -> shipped must be rejected, got %v", err)
	}
	if _, err := f.erp.UpdateOrderStatus(ctx, shipping.ID, domain.OrderStatusProcessing); err != nil {
		t.Fatalf("start processing shipping order: %v", err)
	}
	if _, err := f.erp.UpdateOrderStatus(ctx, shipping.ID, domain.OrderStatusShipped); !errors.Is(err, domain.ErrInvalidTransition) {
		t.Fatalf("processing -> shipped without resolution must be rejected, got %v", err)
	}
	resolved, err := f.erp.ShipOrder(ctx, &domain.OrderShipment{
		OrderID:      shipping.ID,
		ProviderCode: "bosta",
		ProviderName: "Bosta",
		RegionID:     "r1",
		ZoneID:       "z1",
		CostCents:    250,
		Address:      domain.OrderAddress{Line1: "1 Test Street"},
	})
	if err != nil {
		t.Fatalf("resolve shipping: %v", err)
	}
	if resolved.Status != domain.OrderStatusProcessing || resolved.Shipment == nil || resolved.Shipment.ResolvedAt.IsZero() {
		t.Fatalf("resolution must keep processing with a resolved shipment: %+v", resolved)
	}
	for _, next := range []domain.OrderStatus{
		domain.OrderStatusShipped,
		domain.OrderStatusDelivered,
		domain.OrderStatusCompleted,
	} {
		updated, err := f.erp.UpdateOrderStatus(ctx, shipping.ID, next)
		if err != nil || updated.Status != next {
			t.Fatalf("transition to %s: %+v, %v", next, updated, err)
		}
	}
	if stock() != 9 {
		t.Fatalf("sold order should keep stock deducted at 9, got %d", stock())
	}
	if _, err := f.erp.UpdateOrderStatus(ctx, shipping.ID, domain.OrderStatusReturned); err != nil {
		t.Fatalf("return shipped order: %v", err)
	}
	if stock() != 10 {
		t.Fatalf("return should restore sold stock, got %d", stock())
	}

	// Status history records the initial status and every transition.
	historyDB, err := sql.Open("sqlite", "file:"+f.path)
	if err != nil {
		t.Fatalf("open history db: %v", err)
	}
	defer historyDB.Close()
	rows, err := historyDB.QueryContext(ctx,
		`SELECT from_status, to_status FROM order_status_history WHERE order_id = ? ORDER BY rowid`, order.ID)
	if err != nil {
		t.Fatalf("query history: %v", err)
	}
	defer rows.Close()
	var transitions []string
	for rows.Next() {
		var from, to string
		if err := rows.Scan(&from, &to); err != nil {
			t.Fatalf("scan history: %v", err)
		}
		transitions = append(transitions, from+"->"+to)
	}
	if got := strings.Join(transitions, ","); got != "->pending,pending->processing,processing->cancelled" {
		t.Fatalf("unexpected status history %q", got)
	}
}

func TestBulkOrderStatusReportsSkippedReasons(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	f.createProduct(t, "BULK-1", "Bulk Widget", 500, 10)
	place := func() *domain.Order {
		t.Helper()
		o, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
			Lines: []domain.OrderLine{{SKU: "BULK-1", Quantity: 1}},
		})
		if err != nil {
			t.Fatalf("place order: %v", err)
		}
		return o
	}
	pending := place()
	completed := place()
	if _, err := f.erp.UpdateOrderStatus(ctx, completed.ID, domain.OrderStatusCompleted); err != nil {
		t.Fatalf("complete order: %v", err)
	}

	updated, skipped, err := f.erp.UpdateOrdersStatus(ctx, []string{pending.ID, completed.ID, "missing-id"}, domain.OrderStatusCancelled)
	if err != nil {
		t.Fatalf("bulk cancel: %v", err)
	}
	if len(updated) != 1 || updated[0].ID != pending.ID || updated[0].Status != domain.OrderStatusCancelled {
		t.Fatalf("unexpected bulk updates: %+v", updated)
	}
	if len(skipped) != 2 {
		t.Fatalf("expected two skipped orders, got %+v", skipped)
	}
	reasons := map[string]string{}
	for _, item := range skipped {
		reasons[item.OrderID] = item.Reason
	}
	if reasons[completed.ID] == "" || !strings.Contains(reasons[completed.ID], "cannot change order") {
		t.Fatalf("expected transition skip reason for completed order, got %+v", skipped)
	}
	if reasons["missing-id"] == "" {
		t.Fatalf("expected not-found skip reason, got %+v", skipped)
	}
}

func TestMigrationUnifiedOrderLifecycle(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "before-lifecycle.sqlite")
	db, err := sql.Open("sqlite", "file:"+path+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatalf("open legacy sqlite: %v", err)
	}
	if _, err := db.ExecContext(ctx, `
		CREATE TABLE schema_migrations (
			version    INTEGER PRIMARY KEY,
			applied_at TEXT NOT NULL
		)`); err != nil {
		t.Fatalf("create migrations: %v", err)
	}
	for _, item := range []struct {
		version int
		file    string
	}{
		{1, "0001_init.sql"}, {2, "0002_customer_addresses.sql"},
		{3, "0003_order_addresses.sql"}, {4, "0004_products_variants.sql"},
		{5, "0005_order_delivery_fee.sql"}, {6, "0006_stock_movements.sql"},
		{7, "0007_geo_addresses.sql"}, {8, "0008_egp_default_currency.sql"},
		{9, "0009_shipping.sql"}, {10, "0010_shipment_cost.sql"},
	} {
		content, err := os.ReadFile(filepath.Join("migrations", item.file))
		if err != nil {
			t.Fatalf("read %s: %v", item.file, err)
		}
		if _, err := db.ExecContext(ctx, string(content)); err != nil {
			t.Fatalf("apply %s: %v", item.file, err)
		}
		if _, err := db.ExecContext(ctx,
			`INSERT INTO schema_migrations (version, applied_at) VALUES (?, '2025-01-01T00:00:00Z')`,
			item.version,
		); err != nil {
			t.Fatalf("record %s: %v", item.file, err)
		}
	}
	if _, err := db.ExecContext(ctx, `
		INSERT INTO orders (id, customer_id, total_cents, status, notes, created_at, updated_at) VALUES
			('pending-with-shipment', NULL, 1000, 'pending', '', '2025-01-02T00:00:00Z', '2025-01-02T00:00:00Z'),
			('pending-no-shipment', NULL, 1000, 'pending', '', '2025-01-02T00:00:00Z', '2025-01-02T00:00:00Z'),
			('completed-order', NULL, 1000, 'completed', '', '2025-01-02T00:00:00Z', '2025-01-02T00:00:00Z'),
			('cancelled-order', NULL, 1000, 'cancelled', '', '2025-01-02T00:00:00Z', '2025-01-02T00:00:00Z');

		INSERT INTO order_shipments (
			id, order_id, provider_code, provider_name, status,
			region_id, zone_id, cost_cents, address_json, created_at, updated_at
		) VALUES (
			'ship-1', 'pending-with-shipment', 'bosta', 'Bosta', 'created',
			'r1', 'z1', 400, '{"Line1":"5 Nile Street"}',
			'2025-01-02T00:00:00Z', '2025-01-03T00:00:00Z'
		);
	`); err != nil {
		t.Fatalf("seed orders: %v", err)
	}
	if err := db.Close(); err != nil {
		t.Fatalf("close legacy db: %v", err)
	}

	st, err := store.Open(path)
	if err != nil {
		t.Fatalf("open migrated store: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })
	orders := store.NewOrderRepository(st)
	getStatus := func(id string) domain.OrderStatus {
		t.Helper()
		o, err := orders.GetByID(ctx, id)
		if err != nil {
			t.Fatalf("get %s: %v", id, err)
		}
		return o.Status
	}
	if got := getStatus("pending-with-shipment"); got != domain.OrderStatusProcessing {
		t.Fatalf("pending order with shipment should become processing, got %s", got)
	}
	if got := getStatus("pending-no-shipment"); got != domain.OrderStatusPending {
		t.Fatalf("pending order without shipment should stay pending, got %s", got)
	}
	if got := getStatus("completed-order"); got != domain.OrderStatusCompleted {
		t.Fatalf("completed order should stay completed, got %s", got)
	}
	if got := getStatus("cancelled-order"); got != domain.OrderStatusCancelled {
		t.Fatalf("cancelled order should stay cancelled, got %s", got)
	}
	migrated, err := orders.GetByID(ctx, "pending-with-shipment")
	if err != nil {
		t.Fatalf("get migrated shipment order: %v", err)
	}
	if migrated.Shipment == nil || migrated.Shipment.ResolvedAt.IsZero() ||
		migrated.Shipment.CostCents != 400 || migrated.Shipment.Address.Line1 != "5 Nile Street" {
		t.Fatalf("existing shipment should be marked resolved and preserved: %+v", migrated.Shipment)
	}

	// The new lifecycle statuses are accepted after migration.
	statusDB, err := sql.Open("sqlite", "file:"+path)
	if err != nil {
		t.Fatalf("open migrated db: %v", err)
	}
	defer statusDB.Close()
	if _, err := statusDB.ExecContext(ctx,
		`UPDATE orders SET status = 'shipped' WHERE id = 'pending-with-shipment'`); err != nil {
		t.Fatalf("shipped status should be allowed after migration: %v", err)
	}
}

func TestCompletedOrderMetricsSplitGrossSalesAndCarrierCost(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	f.createProduct(t, "NET-1", "Net Widget", 1000, 10)
	address := &domain.OrderAddressRequest{Line1: "5 Nile Street"}
	order, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		Lines:            []domain.OrderLine{{SKU: "NET-1", Quantity: 2}},
		DeliveryAddress:  address,
		DeliveryFeeCents: 500,
	})
	if err != nil {
		t.Fatalf("place order: %v", err)
	}
	if order.TotalCents != 2500 || order.DeliveryFeeCents != 500 {
		t.Fatalf("customer paid should include delivery fee: %+v", order)
	}
	if _, err := f.erp.UpdateOrderStatus(ctx, order.ID, domain.OrderStatusProcessing); err != nil {
		t.Fatalf("processing: %v", err)
	}
	if _, err := f.erp.ShipOrder(ctx, &domain.OrderShipment{
		OrderID: order.ID, ProviderCode: "bosta", ProviderName: "Bosta",
		RegionID: "r1", ZoneID: "z1", CostCents: 400,
		Address: domain.OrderAddress{Line1: "5 Nile Street"},
	}); err != nil {
		t.Fatalf("resolve shipping: %v", err)
	}
	for _, next := range []domain.OrderStatus{
		domain.OrderStatusShipped,
		domain.OrderStatusDelivered,
		domain.OrderStatusCompleted,
	} {
		if _, err := f.erp.UpdateOrderStatus(ctx, order.ID, next); err != nil {
			t.Fatalf("transition to %s: %v", next, err)
		}
	}

	overview, err := f.analyticsSvc.Overview(ctx, 3)
	if err != nil {
		t.Fatalf("overview: %v", err)
	}
	if overview.GrossSalesCents != 2500 || overview.CarrierCostCents != 400 || overview.UnsettledCODCents != 0 ||
		overview.CompletedOrders != 1 ||
		overview.TotalOrders != 1 || overview.PendingOrders != 0 ||
		overview.ProcessingOrders != 0 || overview.ShippedOrders != 0 ||
		overview.DeliveredOrders != 0 || overview.ReturnedOrders != 0 {
		t.Fatalf("completed metrics should separate gross sales 2500 and carrier cost 400: %+v", overview)
	}
	series, err := f.analyticsSvc.RevenueSeries(ctx, 7)
	if err != nil || len(series) != 7 {
		t.Fatalf("revenue series: len=%d err=%v", len(series), err)
	}
	if series[6].GrossSalesCents != 2500 || series[6].OrderCount != 1 {
		t.Fatalf("series should recognize gross sales for delivered/completed orders: %+v", series[6])
	}
}

func TestOrderListsIncludeShipmentSnapshots(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	f.createProduct(t, "LIST-1", "List Widget", 1000, 5)
	customer := f.createCustomer(t, "List Customer")
	order, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		CustomerID: customer.ID,
		Lines:      []domain.OrderLine{{SKU: "LIST-1", Quantity: 1}},
	})
	if err != nil {
		t.Fatalf("place order: %v", err)
	}
	if _, err := f.erp.UpdateOrderStatus(ctx, order.ID, domain.OrderStatusProcessing); err != nil {
		t.Fatalf("start processing: %v", err)
	}
	if _, err := f.erp.ShipOrder(ctx, &domain.OrderShipment{
		OrderID:      order.ID,
		ProviderCode: "bosta",
		ProviderName: "Bosta",
		RegionID:     "r1",
		RegionName:   "Cairo",
		ZoneID:       "z1",
		ZoneName:     "Nasr City",
		CostCents:    4200,
		Address: domain.OrderAddress{
			Line1: "5 Resolved Street",
			Location: domain.AddressLocation{
				CountryName: "Egypt", GovernorateName: "Cairo", CityName: "Cairo",
			},
		},
	}); err != nil {
		t.Fatalf("resolve shipping: %v", err)
	}

	assertShipment := func(label string, got *domain.OrderShipment, wantLine string) {
		t.Helper()
		if got == nil || got.ResolvedAt.IsZero() || got.CostCents != 4200 ||
			got.ProviderName != "Bosta" || got.Address.Line1 != wantLine {
			t.Fatalf("%s shipment snapshot missing: %+v", label, got)
		}
	}

	listed, total, err := f.orders.List(ctx, "", "processing", 50, 0)
	if err != nil || total != 1 || len(listed) != 1 {
		t.Fatalf("list processing orders: total=%d len=%d err=%v", total, len(listed), err)
	}
	assertShipment("processing list", listed[0].Shipment, "5 Resolved Street")

	byCustomer, err := f.orders.ListByCustomer(ctx, customer.ID)
	if err != nil || len(byCustomer) != 1 {
		t.Fatalf("list customer orders: len=%d err=%v", len(byCustomer), err)
	}
	assertShipment("customer list", byCustomer[0].Shipment, "5 Resolved Street")

	ready, err := f.orders.ListReadyToShip(ctx)
	if err != nil || len(ready) != 1 || len(ready[0].Items) != 1 || ready[0].CustomerPhone == "" {
		t.Fatalf("list ready to ship: %+v, %v", ready, err)
	}
	assertShipment("ready-to-ship list", ready[0].Shipment, "5 Resolved Street")

	if _, err := f.erp.UpdateOrderStatus(ctx, order.ID, domain.OrderStatusShipped); err != nil {
		t.Fatalf("mark shipped: %v", err)
	}
	shipped, _, err := f.orders.List(ctx, "", "shipped", 50, 0)
	if err != nil || len(shipped) != 1 {
		t.Fatalf("list shipped orders: len=%d err=%v", len(shipped), err)
	}
	assertShipment("shipped list", shipped[0].Shipment, "5 Resolved Street")
	ready, err = f.orders.ListReadyToShip(ctx)
	if err != nil || len(ready) != 0 {
		t.Fatalf("shipped orders must leave ready-to-ship list: %+v, %v", ready, err)
	}
}

func TestShipOrderValidatesRequiredAddressFields(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	f.createProduct(t, "SHIP-REQ-1", "Required Field Widget", 1000, 5)
	customer := f.createCustomer(t, "Required Field Customer")
	field, err := f.customerSvc.CreateAddressField(ctx, &domain.AddressFieldDefinition{
		Name: "National ID", FieldType: domain.AddressFieldText, Required: true, Enabled: true,
	})
	if err != nil {
		t.Fatalf("create address field: %v", err)
	}
	order, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		CustomerID: customer.ID,
		Lines:      []domain.OrderLine{{SKU: "SHIP-REQ-1", Quantity: 1}},
	})
	if err != nil {
		t.Fatalf("place order: %v", err)
	}
	if _, err := f.erp.UpdateOrderStatus(ctx, order.ID, domain.OrderStatusProcessing); err != nil {
		t.Fatalf("start processing: %v", err)
	}
	shipment := &domain.OrderShipment{
		OrderID: order.ID, ProviderCode: "bosta", ProviderName: "Bosta",
		RegionID: "r1", RegionName: "Cairo", ZoneID: "z1", ZoneName: "Nasr City",
		Address: domain.OrderAddress{Line1: "1 Missing Field Street"},
	}
	if _, err := f.erp.ShipOrder(ctx, shipment); !errors.Is(err, domain.ErrInvalidAddress) {
		t.Fatalf("expected missing required field to be rejected, got %v", err)
	}
	shipment.Address.Attributes = []domain.OrderAddressAttribute{{FieldID: field.ID, Value: "12345"}}
	if _, err := f.erp.ShipOrder(ctx, shipment); err != nil {
		t.Fatalf("ship with required field: %v", err)
	}
}

func TestSavedAddressOrderRevalidatesRequiredFields(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	f.createProduct(t, "SAVED-REQ-1", "Saved Address Widget", 1000, 5)
	customer, err := f.customerSvc.Create(ctx, &domain.Customer{
		Name: "Saved Address Customer",
		Addresses: []domain.CustomerAddress{{
			Label: "Home", Line1: "10 Saved Street", IsDefault: true,
		}},
	})
	if err != nil {
		t.Fatalf("create customer with address: %v", err)
	}
	if _, err := f.customerSvc.CreateAddressField(ctx, &domain.AddressFieldDefinition{
		Name: "National ID", FieldType: domain.AddressFieldText, Required: true, Enabled: true,
	}); err != nil {
		t.Fatalf("create required field: %v", err)
	}
	_, err = f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		CustomerID:      customer.ID,
		Lines:           []domain.OrderLine{{SKU: "SAVED-REQ-1", Quantity: 1}},
		DeliveryAddress: &domain.OrderAddressRequest{AddressID: customer.Addresses[0].ID},
	})
	if !errors.Is(err, domain.ErrInvalidAddress) {
		t.Fatalf("expected saved address missing new required field to be rejected, got %v", err)
	}
}

func TestStockAdjustmentTruncatesArabicTextSafely(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	product := f.createProduct(t, "UTF-8-1", "Arabic Note Widget", 1000, 5)
	reason := strings.Repeat("ع", 120)
	note := strings.Repeat("م", 600)
	if _, err := f.inventorySvc.AdjustVariantStock(ctx, product.Variants[0].ID, 1, reason, note); err != nil {
		t.Fatalf("adjust stock: %v", err)
	}
	movements, err := f.inventoryRepo.ListMovements(ctx, domain.StockMovementFilter{
		VariantID: product.Variants[0].ID, Source: domain.StockSourceManual, Limit: 1,
	})
	if err != nil || len(movements) != 1 {
		t.Fatalf("load movement: %+v, %v", movements, err)
	}
	if movements[0].Reason != strings.Repeat("ع", 100) ||
		movements[0].Note != strings.Repeat("م", 500) {
		t.Fatalf("unexpected truncated unicode text: reason=%q note length=%d",
			movements[0].Reason, len([]rune(movements[0].Note)))
	}
}
