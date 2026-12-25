package store_test

import (
	"context"
	"errors"
	"path/filepath"
	"testing"

	"github.com/meridien-engine/meridien-desktop/internal/analytics"
	"github.com/meridien-engine/meridien-desktop/internal/customer"
	"github.com/meridien-engine/meridien-desktop/internal/domain"
	"github.com/meridien-engine/meridien-desktop/internal/erp"
	"github.com/meridien-engine/meridien-desktop/internal/export"
	"github.com/meridien-engine/meridien-desktop/internal/store"
)

type fixture struct {
	path         string
	st           *store.Store
	products     *store.ProductRepository
	orders       *store.OrderRepository
	customers    *store.CustomerRepository
	fields       *store.AddressFieldRepository
	settings     *store.SettingsRepository
	analytics    *store.AnalyticsRepository
	erp          *erp.Service
	customerSvc  *customer.Service
	analyticsSvc *analytics.Service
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
		path:      path,
		st:        st,
		products:  store.NewProductRepository(st),
		orders:    store.NewOrderRepository(st),
		customers: store.NewCustomerRepository(st),
		fields:    store.NewAddressFieldRepository(st),
		settings:  store.NewSettingsRepository(st),
		analytics: store.NewAnalyticsRepository(st),
	}
	f.erp = erp.NewService(f.products, f.orders)
	f.customerSvc = customer.NewService(f.customers, f.fields)
	f.analyticsSvc = analytics.NewService(f.analytics)
	return f
}

func (f *fixture) createProduct(t *testing.T, sku, name string, priceCents int64, stock int) domain.Product {
	t.Helper()
	p, err := f.erp.CreateProduct(context.Background(), &domain.Product{
		SKU: sku, Name: name, Description: "test product",
		PriceCents: priceCents, StockQty: stock, IsActive: true,
	})
	if err != nil {
		t.Fatalf("create product %s: %v", sku, err)
	}
	return *p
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

	// Duplicate SKU is rejected case-insensitively.
	_, err := f.erp.CreateProduct(ctx, &domain.Product{SKU: "widget-01", Name: "Dup", PriceCents: 100, IsActive: true})
	if !errors.Is(err, domain.ErrDuplicateSKU) {
		t.Fatalf("expected ErrDuplicateSKU, got %v", err)
	}

	// Validation rejects negative price and missing name.
	if _, err := f.erp.CreateProduct(ctx, &domain.Product{SKU: "X", Name: "X", PriceCents: -1, IsActive: true}); !errors.Is(err, domain.ErrInvalidProduct) {
		t.Fatalf("expected ErrInvalidProduct for negative price, got %v", err)
	}
	if _, err := f.erp.CreateProduct(ctx, &domain.Product{SKU: "X", Name: " ", PriceCents: 1, IsActive: true}); !errors.Is(err, domain.ErrInvalidProduct) {
		t.Fatalf("expected ErrInvalidProduct for empty name, got %v", err)
	}

	// Update changes editable fields but not stock.
	updated, err := f.erp.UpdateProduct(ctx, &domain.Product{
		ID: p.ID, SKU: "WIDGET-02", Name: "Deluxe Widget", Description: "updated",
		PriceCents: 2000, IsActive: true,
	})
	if err != nil {
		t.Fatalf("update product: %v", err)
	}
	if updated.SKU != "WIDGET-02" || updated.PriceCents != 2000 || updated.StockQty != 10 {
		t.Fatalf("unexpected updated product: %+v", updated)
	}

	// Stock adjustments are explicit and cannot go negative.
	adjusted, err := f.erp.AdjustStock(ctx, p.ID, 5)
	if err != nil || adjusted.StockQty != 15 {
		t.Fatalf("adjust stock +5: %+v, %v", adjusted, err)
	}
	adjusted, err = f.erp.AdjustStock(ctx, p.ID, -15)
	if err != nil || adjusted.StockQty != 0 {
		t.Fatalf("adjust stock -15: %+v, %v", adjusted, err)
	}
	if _, err := f.erp.AdjustStock(ctx, p.ID, -1); !errors.Is(err, domain.ErrInsufficientStock) {
		t.Fatalf("expected ErrInsufficientStock, got %v", err)
	}

	// Inactive products are hidden unless requested.
	inactive, err := f.erp.UpdateProduct(ctx, &domain.Product{
		ID: p.ID, SKU: "WIDGET-02", Name: "Deluxe Widget", PriceCents: 2000, IsActive: false,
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
	if _, err := f.erp.UpdateProduct(ctx, &domain.Product{
		ID: a.ID, SKU: "A-1", Name: "Alpha v2", PriceCents: 9999, IsActive: true,
	}); err != nil {
		t.Fatalf("update product: %v", err)
	}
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
	if _, err := f.erp.UpdateProduct(ctx, &domain.Product{ID: b.ID, SKU: "B", Name: "Beta", PriceCents: 700, IsActive: false}); err != nil {
		t.Fatalf("deactivate B: %v", err)
	}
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
	if settings.Currency != "USD" || settings.LowStockThreshold != 5 || settings.BusinessName == "" {
		t.Fatalf("unexpected default settings: %+v", settings)
	}
	if _, err := f.settings.Save(ctx, &domain.Settings{BusinessName: "Shop", Currency: "US", LowStockThreshold: 5}); !errors.Is(err, domain.ErrInvalidSettings) {
		t.Fatalf("expected ErrInvalidSettings for bad currency, got %v", err)
	}
	saved, err := f.settings.Save(ctx, &domain.Settings{BusinessName: "  Shop  ", Currency: "eur", LowStockThreshold: 3})
	if err != nil || saved.BusinessName != "Shop" || saved.Currency != "EUR" || saved.LowStockThreshold != 3 {
		t.Fatalf("save settings: %+v, %v", saved, err)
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
	if overview.TotalOrders != 1 || overview.PendingOrders != 1 || overview.TotalRevenueCents != 2250 {
		t.Fatalf("unexpected overview after order: %+v", overview)
	}

	series, err := f.analyticsSvc.RevenueSeries(ctx, 7)
	if err != nil || len(series) != 7 {
		t.Fatalf("revenue series: len=%d err=%v", len(series), err)
	}
	if series[6].RevenueCents != 2250 || series[6].OrderCount != 1 {
		t.Fatalf("expected today's bucket to hold 2250/1, got %+v", series[6])
	}

	lowStock, err := f.analyticsSvc.LowStock(ctx, 3)
	if err != nil || len(lowStock) != 1 || lowStock[0].ID != low.ID {
		t.Fatalf("low stock: %+v, %v", lowStock, err)
	}
	if lowStock[0].StockQty != 1 {
		t.Fatalf("expected order to decrement low stock to 1, got %d", lowStock[0].StockQty)
	}
	_ = ok

	// Cancelled orders do not count as revenue.
	if _, err := f.erp.UpdateOrderStatus(ctx, order.ID, domain.OrderStatusCancelled); err != nil {
		t.Fatalf("cancel order: %v", err)
	}
	overview, _ = f.analyticsSvc.Overview(ctx, 3)
	if overview.TotalRevenueCents != 0 || overview.CancelledOrders != 1 {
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
	p, err := store.NewProductRepository(backup).GetBySKU(ctx, "BAK-1")
	if err != nil || p.PriceCents != 4200 || p.StockQty != 7 {
		t.Fatalf("backup missing product: %+v, %v", p, err)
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

	// Seeded global fields are present by default.
	fields, err := f.fields.List(ctx)
	if err != nil {
		t.Fatalf("list seeded fields: %v", err)
	}
	if len(fields) != 3 {
		t.Fatalf("expected 3 seeded address fields, got %d", len(fields))
	}
	city := findField(t, fields, "City")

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
	if err := f.customerSvc.ReorderAddressFields(ctx, []string{zone.ID, city.ID, fields[1].ID, fields[2].ID}); err != nil {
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

	fields, _ := f.fields.List(ctx)
	city := findField(t, fields, "City")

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

	fields, err := f.fields.List(ctx)
	if err != nil {
		t.Fatalf("list fields: %v", err)
	}
	city := findField(t, fields, "City")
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
