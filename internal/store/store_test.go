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
		settings:  store.NewSettingsRepository(st),
		analytics: store.NewAnalyticsRepository(st),
	}
	f.erp = erp.NewService(f.products, f.orders)
	f.customerSvc = customer.NewService(f.customers)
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
