package main

import (
	"context"
	"database/sql"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/meridien-engine/meridien-desktop/internal/dto"
	_ "modernc.org/sqlite"
)

// TestAppUpgradeFromLegacyWorkspace simulates launching Meridien Core over an
// existing pre-EGP workspace (schema v7, seeded USD default) and verifies the
// binding layer migrates defaults while preserving existing business data.
func TestAppUpgradeFromLegacyWorkspace(t *testing.T) {
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "legacy.sqlite")
	db, err := sql.Open("sqlite", "file:"+dbPath+"?_pragma=foreign_keys(1)")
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
	migrations := []string{
		"0001_init.sql",
		"0002_customer_addresses.sql",
		"0003_order_addresses.sql",
		"0004_products_variants.sql",
		"0005_order_delivery_fee.sql",
		"0006_stock_movements.sql",
		"0007_geo_addresses.sql",
	}
	for i, name := range migrations {
		content, err := os.ReadFile(filepath.Join("internal", "store", "migrations", name))
		if err != nil {
			t.Fatalf("read %s: %v", name, err)
		}
		if _, err := db.ExecContext(ctx, string(content)); err != nil {
			t.Fatalf("apply %s: %v", name, err)
		}
		if _, err := db.ExecContext(ctx,
			`INSERT INTO schema_migrations (version, applied_at) VALUES (?, '2025-01-01T00:00:00Z')`,
			i+1,
		); err != nil {
			t.Fatalf("record %s: %v", name, err)
		}
	}
	if _, err := db.ExecContext(ctx, `
		UPDATE settings SET value = 'Old Shop' WHERE key = 'business_name';
		UPDATE settings SET value = 'USD' WHERE key = 'currency';
		INSERT INTO products (id, sku, name, description, price_cents, stock_qty, is_active, created_at, updated_at)
		VALUES ('p-old', 'OLD-1', 'Legacy Widget', 'pre-upgrade product', 1200, 7, 1, '2025-01-02T00:00:00Z', '2025-01-02T00:00:00Z');
		INSERT INTO product_variants (id, product_id, label, options_json, sku, price_cents, stock_qty, is_active, sort_order, created_at, updated_at)
		VALUES ('v-old', 'p-old', '', '{}', 'OLD-1', 1200, 7, 1, 0, '2025-01-02T00:00:00Z', '2025-01-02T00:00:00Z');
		INSERT INTO customers (id, name, phone, email, notes, created_at, updated_at)
		VALUES ('c-old', 'Legacy Customer', '+20 100 111 2222', '', '', '2025-01-02T00:00:00Z', '2025-01-02T00:00:00Z');
	`); err != nil {
		t.Fatalf("seed legacy data: %v", err)
	}
	if err := db.Close(); err != nil {
		t.Fatalf("close legacy db: %v", err)
	}

	t.Setenv("MERIDIEN_DB_PATH", dbPath)
	app, err := NewApp()
	if err != nil {
		t.Fatalf("NewApp on legacy database: %v", err)
	}
	app.Startup(ctx)
	defer app.Shutdown(ctx)

	settings, err := app.GetSettings()
	if err != nil {
		t.Fatalf("GetSettings after upgrade: %v", err)
	}
	if settings.BusinessName != "Old Shop" || settings.Currency != "EGP" {
		t.Fatalf("expected preserved business name and migrated EGP currency, got %+v", settings)
	}

	products, err := app.ListProducts("", false)
	if err != nil || len(products) != 1 || products[0].Name != "Legacy Widget" || len(products[0].Variants) != 1 || products[0].Variants[0].StockQty != 7 {
		t.Fatalf("legacy product did not survive upgrade: %+v, %v", products, err)
	}
	customers, err := app.ListCustomers("")
	if err != nil || len(customers) != 1 || customers[0].Name != "Legacy Customer" {
		t.Fatalf("legacy customer did not survive upgrade: %+v, %v", customers, err)
	}
}

func TestAppBindingEndToEndFlow(t *testing.T) {
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "meridien.sqlite")
	t.Setenv("MERIDIEN_DB_PATH", dbPath)

	app, err := NewApp()
	if err != nil {
		t.Fatalf("NewApp: %v", err)
	}
	app.Startup(ctx)

	if got := app.GetAppVersion(); got != appVersion {
		t.Fatalf("GetAppVersion: got %q, want %q", got, appVersion)
	}

	settings, err := app.GetSettings()
	if err != nil {
		t.Fatalf("GetSettings: %v", err)
	}
	if settings.Currency != "EGP" || settings.LowStockThreshold != 5 ||
		settings.BusinessName != "My Business" || settings.DefaultDeliveryFeeCents != 0 {
		t.Fatalf("unexpected defaults: %+v", settings)
	}

	saved, err := app.SaveSettings(dto.SettingsInput{
		BusinessName:            "Cairo Roasters",
		Currency:                "EGP",
		LowStockThreshold:       4,
		BusinessPhone:           "+20 100 000 0000",
		BusinessEmail:           "hello@cairo.example",
		BusinessAddress:         "12 Nile Street, Cairo",
		TaxRegistrationNumber:   "TRN-123",
		DefaultDeliveryFeeCents: 2500,
	})
	if err != nil {
		t.Fatalf("SaveSettings: %v", err)
	}
	if saved.BusinessName != "Cairo Roasters" || saved.BusinessPhone != "+20 100 000 0000" ||
		saved.BusinessEmail != "hello@cairo.example" || saved.BusinessAddress != "12 Nile Street, Cairo" ||
		saved.TaxRegistrationNumber != "TRN-123" || saved.DefaultDeliveryFeeCents != 2500 {
		t.Fatalf("unexpected saved settings: %+v", saved)
	}

	if _, err := app.SaveSettings(dto.SettingsInput{
		BusinessName: "Cairo Roasters", Currency: "US", LowStockThreshold: 4,
	}); err == nil || !strings.HasPrefix(err.Error(), "__MERIDIEN_ERROR__") {
		t.Fatalf("expected encoded INVALID_SETTINGS sentinel, got %v", err)
	}

	countries, err := app.ListCountries()
	if err != nil || len(countries) == 0 {
		t.Fatalf("ListCountries: len=%d err=%v", len(countries), err)
	}
	foundEgypt := false
	for _, country := range countries {
		if country.Code == "EG" && country.Builtin && country.Regions == 27 && country.Cities == 353 {
			foundEgypt = true
			break
		}
	}
	if !foundEgypt {
		t.Fatalf("expected built-in Egypt pack with 27 regions and 353 cities, got %+v", countries)
	}

	pack, err := app.GetCountryPack("EG")
	if err != nil || len(pack.Regions) == 0 || len(pack.Regions[0].Cities) == 0 {
		t.Fatalf("GetCountryPack EG: %+v, %v", pack, err)
	}

	product, err := app.CreateProduct(dto.CreateProductInput{
		Name:        "Shawarma Wrap",
		Description: "Fresh daily",
		IsActive:    true,
		Variants: []dto.ProductVariantInput{{
			SKU: "SH-1", PriceCents: 4500, StockQty: 10, IsActive: true,
		}},
	})
	if err != nil || len(product.Variants) != 1 {
		t.Fatalf("CreateProduct: %+v, %v", product, err)
	}

	customer, err := app.CreateCustomer(dto.CustomerInput{
		Type:  "individual",
		Name:  "Mona Hassan",
		Phone: "+20 111 222 3333",
		Email: "mona@example.com",
	})
	if err != nil || customer.ID == "" {
		t.Fatalf("CreateCustomer: %+v, %v", customer, err)
	}

	region := pack.Regions[0]
	city := region.Cities[0]
	location := dto.AddressLocationDTO{
		CountryCode:       "EG",
		CountryName:       pack.Names["en"],
		CountryNameAr:     pack.Names["ar"],
		GovernorateID:     region.ID,
		GovernorateName:   region.Names["en"],
		GovernorateNameAr: region.Names["ar"],
		CityID:            city.ID,
		CityName:          city.Names["en"],
		CityNameAr:        city.Names["ar"],
		PostalCode:        "11511",
	}

	order, err := app.PlaceOrder(dto.PlaceOrderInput{
		CustomerID:       customer.ID,
		Notes:            "Ring the bell",
		Lines:            []dto.OrderLineInput{{SKU: "SH-1", Quantity: 2}},
		DeliveryFeeCents: 2500,
		DeliveryAddress: &dto.OrderAddressInput{
			Line1:      "5 Nile Street",
			Location:   location,
			Attributes: map[string]string{},
		},
	})
	if err != nil {
		t.Fatalf("PlaceOrder: %v", err)
	}
	if order.TotalCents != 11500 || order.DeliveryFeeCents != 2500 || order.ItemCount != 1 ||
		order.Status != "pending" || order.CustomerName != "Mona Hassan" || order.DeliveryAddress == nil {
		t.Fatalf("unexpected order: %+v", order)
	}
	if order.DeliveryAddress.Location.CityNameAr != city.Names["ar"] {
		t.Fatalf("expected localized city snapshot, got %+v", order.DeliveryAddress.Location)
	}

	inventory, err := app.ListInventory("SH-1", false)
	if err != nil || len(inventory) != 1 || inventory[0].StockQty != 8 {
		t.Fatalf("ListInventory after order: %+v, %v", inventory, err)
	}

	overview, err := app.GetOverview()
	if err != nil || overview.TotalOrders != 1 || overview.GrossSalesCents != 0 ||
		overview.UnsettledCODCents != 0 || overview.CarrierCostCents != 0 ||
		overview.PendingOrders != 1 ||
		overview.TotalCustomers != 1 || overview.TotalProducts != 1 {
		t.Fatalf("GetOverview pending: %+v, %v", overview, err)
	}

	page, err := app.ListOrders("", "", 50, 0)
	if err != nil || page.Total != 1 || len(page.Orders) != 1 {
		t.Fatalf("ListOrders: %+v, %v", page, err)
	}

	completed, err := app.UpdateOrderStatus(order.ID, "completed")
	if err != nil || completed.Status != "completed" {
		t.Fatalf("UpdateOrderStatus: %+v, %v", completed, err)
	}
	overview, err = app.GetOverview()
	if err != nil || overview.GrossSalesCents != 11500 || overview.CompletedOrders != 1 {
		t.Fatalf("GetOverview completed: %+v, %v", overview, err)
	}

	movements, err := app.ListStockMovements(product.Variants[0].ID, 20)
	if err != nil || len(movements) < 2 {
		t.Fatalf("ListStockMovements: %+v, %v", movements, err)
	}

	// Reopen the same database through a fresh App instance to simulate a
	// desktop restart and verify persistence through the binding layer.
	app.Shutdown(ctx)
	reopened, err := NewApp()
	if err != nil {
		t.Fatalf("reopen NewApp: %v", err)
	}
	reopened.Startup(ctx)
	defer reopened.Shutdown(ctx)

	persisted, err := reopened.GetSettings()
	if err != nil {
		t.Fatalf("GetSettings after reopen: %v", err)
	}
	if persisted != saved {
		t.Fatalf("settings did not persist across reopen: got %+v, want %+v", persisted, saved)
	}
	reopenedOrders, err := reopened.ListOrders("", "completed", 50, 0)
	if err != nil || reopenedOrders.Total != 1 || reopenedOrders.Orders[0].ID != order.ID {
		t.Fatalf("orders did not persist across reopen: %+v, %v", reopenedOrders, err)
	}
	reopenedInventory, err := reopened.ListInventory("SH-1", false)
	if err != nil || len(reopenedInventory) != 1 || reopenedInventory[0].StockQty != 8 {
		t.Fatalf("stock did not persist across reopen: %+v, %v", reopenedInventory, err)
	}
}
