package store_test

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/meridien-engine/meridien-desktop/internal/customer"
	"github.com/meridien-engine/meridien-desktop/internal/domain"
	"github.com/meridien-engine/meridien-desktop/internal/erp"
	"github.com/meridien-engine/meridien-desktop/internal/geo"
	"github.com/meridien-engine/meridien-desktop/internal/store"
)

func TestBuiltinAndImportedCountryPacks(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	repo := store.NewCountryPackRepository(f.st)

	countries, err := repo.ListCountries(ctx)
	if err != nil {
		t.Fatalf("list countries: %v", err)
	}
	if len(countries) != 1 || countries[0].Code != "EG" || !countries[0].Builtin {
		t.Fatalf("expected only built-in EG, got %+v", countries)
	}
	if countries[0].Regions != 27 || countries[0].Cities < 200 || countries[0].UpdatedAt == "" {
		t.Fatalf("unexpected built-in Egypt summary: %+v", countries[0])
	}
	pack, summary, err := repo.GetCountryPack(ctx, " eg ")
	if err != nil {
		t.Fatalf("get built-in pack: %v", err)
	}
	if pack.Code != "EG" || summary.Builtin != true || summary.Regions != 27 {
		t.Fatalf("unexpected pack metadata: %+v / %+v", pack.Code, summary)
	}
	if _, _, err := repo.GetCountryPack(ctx, "ZZ"); !errors.Is(err, domain.ErrInvalidAddress) {
		t.Fatalf("expected ErrInvalidAddress for missing pack, got %v", err)
	}

	custom := `{
		"formatVersion": 1,
		"code": "xy",
		"version": "2026.1",
		"names": {"en": "Exampleland", "ar": "أرض المثال"},
		"labels": {"admin1": {"en": "Province"}, "admin2": {"en": "Town"}, "area": {"en": "Neighborhood"}},
		"source": "test",
		"attribution": "test data",
		"regions": [{
			"id": "XY-1",
			"names": {"en": "North", "ar": "الشمال"},
			"cities": [{
				"id": "XY-1-a",
				"names": {"en": "Alpha", "ar": "ألفا"},
				"areas": [{"id": "XY-1-a-1", "names": {"en": "Centre", "ar": "الوسط"}}]
			}]
		}]
	}`
	imported, err := repo.ImportCountryPack(ctx, []byte(custom))
	if err != nil {
		t.Fatalf("import custom pack: %v", err)
	}
	if imported.Code != "XY" || imported.Builtin || imported.Version != "2026.1" || imported.Areas != 1 {
		t.Fatalf("unexpected imported summary: %+v", imported)
	}
	p, _, err := repo.GetCountryPack(ctx, "XY")
	if err != nil || p.Names["ar"] != "أرض المثال" || p.Regions[0].Cities[0].Areas[0].Names["ar"] != "الوسط" {
		t.Fatalf("imported pack not stored: %+v, %v", p, err)
	}

	// Invalid packs are rejected and the installed pack is untouched.
	invalid := `{"formatVersion":1,"code":"XY","names":{"en":"Broken"},"regions":[]}`
	if _, err := repo.ImportCountryPack(ctx, []byte(invalid)); !errors.Is(err, domain.ErrInvalidCountryPack) {
		t.Fatalf("expected ErrInvalidCountryPack, got %v", err)
	}
	if _, _, err := repo.GetCountryPack(ctx, "XY"); err != nil {
		t.Fatalf("failed import damaged installed pack: %v", err)
	}

	// Re-importing replaces the pack by country code.
	updated := strings.Replace(custom, `"version": "2026.1"`, `"version": "2026.2"`, 1)
	updated = strings.Replace(updated, `"en": "Exampleland"`, `"en": "Exampleland Updated"`, 1)
	reimported, err := repo.ImportCountryPack(ctx, []byte(updated))
	if err != nil || reimported.Version != "2026.2" {
		t.Fatalf("reimport pack: %+v, %v", reimported, err)
	}
	p, _, _ = repo.GetCountryPack(ctx, "XY")
	if p.Names["en"] != "Exampleland Updated" || p.Version != "2026.2" {
		t.Fatalf("reimport did not replace pack: %+v", p)
	}
}

func TestUserImportedPackSurvivesReopen(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "packs.sqlite")
	st, err := store.Open(path)
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	customEG := `{
		"formatVersion": 1, "code": "EG", "version": "custom-1",
		"names": {"en": "Egypt Custom"}, "source": "user",
		"regions": [{"id": "EG-X", "names": {"en": "Custom Region"}, "cities": [
			{"id": "EG-X-1", "names": {"en": "Custom City"}, "areas": []}
		]}]
	}`
	repo := store.NewCountryPackRepository(st)
	summary, err := repo.ImportCountryPack(ctx, []byte(customEG))
	if err != nil || summary.Builtin || summary.Version != "custom-1" {
		t.Fatalf("import custom EG: %+v, %v", summary, err)
	}
	if err := st.Close(); err != nil {
		t.Fatal(err)
	}
	reopened, err := store.Open(path)
	if err != nil {
		t.Fatalf("reopen store: %v", err)
	}
	defer reopened.Close()
	pack, summary, err := store.NewCountryPackRepository(reopened).GetCountryPack(ctx, "EG")
	if err != nil {
		t.Fatalf("get pack after reopen: %v", err)
	}
	if summary.Builtin || summary.Version != "custom-1" || pack.Regions[0].ID != "EG-X" {
		t.Fatalf("built-in seed overwrote user-imported pack: %+v / %+v", summary, pack)
	}
}

func TestGeographicAddressesValidationSearchAndSnapshots(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	f.createProduct(t, "GEO-1", "Geo Product", 1500, 20)
	repo := store.NewCountryPackRepository(f.st)
	pack, _, err := repo.GetCountryPack(ctx, "EG")
	if err != nil {
		t.Fatalf("get EG pack: %v", err)
	}
	region := pack.Regions[0]
	city := region.Cities[0]
	valid := domain.AddressLocation{
		CountryCode:   "eg",
		GovernorateID: region.ID,
		CityID:        city.ID,
		AreaName:      "  Custom Area  ",
		PostalCode:    " 12345 ",
	}

	// Canonical names come from the embedded pack, not client-supplied text.
	cust, err := f.customerSvc.Create(ctx, &domain.Customer{
		Name: "Geo Customer",
		Addresses: []domain.CustomerAddress{{
			Label:      " Home ",
			Line1:      " 1 Nile St ",
			IsDefault:  true,
			Location:   valid,
			Attributes: map[string]string{},
		}},
	})
	if err != nil {
		t.Fatalf("create customer with location: %v", err)
	}
	loc := cust.Addresses[0].Location
	if loc.CountryCode != "EG" || loc.CountryName != "Egypt" || loc.CountryNameAr != "مصر" ||
		loc.GovernorateID != region.ID || loc.GovernorateName != region.Names["en"] ||
		loc.CityID != city.ID || loc.CityName != city.Names["en"] ||
		loc.AreaID != "" || loc.AreaName != "Custom Area" || loc.AreaNameAr != "Custom Area" ||
		loc.PostalCode != "12345" {
		t.Fatalf("address location not canonicalized: %+v", loc)
	}

	// Listing/searching customers matches the built-in geographic names.
	if found, err := f.customerSvc.List(ctx, region.Names["en"]); err != nil || len(found) != 1 || found[0].ID != cust.ID {
		t.Fatalf("search by governorate: %+v, %v", found, err)
	}
	if found, err := f.customerSvc.List(ctx, city.Names["en"]); err != nil || len(found) != 1 || found[0].ID != cust.ID {
		t.Fatalf("search by city: %+v, %v", found, err)
	}
	if found, err := f.customerSvc.List(ctx, "12345"); err != nil || len(found) != 1 || found[0].ID != cust.ID {
		t.Fatalf("search by postal code: %+v, %v", found, err)
	}

	// Invalid selections are rejected before any write.
	invalidLocations := []domain.AddressLocation{
		{CountryCode: "ZZ", GovernorateID: region.ID, CityID: city.ID},
		{CountryCode: "EG", GovernorateID: region.ID, CityID: "missing"},
		{CountryCode: "EG", GovernorateID: region.ID},
		{CountryCode: "EG", GovernorateID: region.ID, CityID: city.ID, AreaID: "missing"},
	}
	for i, bad := range invalidLocations {
		_, err := f.customerSvc.Create(ctx, &domain.Customer{
			Name:      "Bad Geo",
			Addresses: []domain.CustomerAddress{{Line1: "X", Location: bad, Attributes: map[string]string{}}},
		})
		if !errors.Is(err, domain.ErrInvalidAddress) {
			t.Fatalf("case %d: expected ErrInvalidAddress, got %v", i, err)
		}
	}

	// Order address snapshots freeze the canonical location, both for a saved
	// customer address and for a manually entered address saved to the customer.
	savedOrder, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		CustomerID:      cust.ID,
		Lines:           []domain.OrderLine{{SKU: "GEO-1", Quantity: 1}},
		DeliveryAddress: &domain.OrderAddressRequest{AddressID: cust.Addresses[0].ID},
	})
	if err != nil {
		t.Fatalf("place order with saved geo address: %v", err)
	}
	if savedOrder.DeliveryAddress == nil || savedOrder.DeliveryAddress.Location != loc {
		t.Fatalf("saved address snapshot mismatch: %+v vs %+v", savedOrder.DeliveryAddress, loc)
	}

	manualLoc := domain.AddressLocation{
		CountryCode: "EG", GovernorateID: region.ID, CityID: city.ID,
		AreaName: "Manual Area", PostalCode: "999",
	}
	manualOrder, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		CustomerID: cust.ID,
		Lines:      []domain.OrderLine{{SKU: "GEO-1", Quantity: 1}},
		DeliveryAddress: &domain.OrderAddressRequest{
			Label: "Site", Line1: "2 Delta Rd", Location: manualLoc,
		},
	})
	if err != nil {
		t.Fatalf("place order with manual geo address: %v", err)
	}
	wantManual := domain.AddressLocation{
		CountryCode:     "EG",
		CountryName:     "Egypt",
		CountryNameAr:   "مصر",
		GovernorateID:   region.ID,
		GovernorateName: region.Names["en"],
		GovernorateNameAr: func() string {
			if v := region.Names["ar"]; v != "" {
				return v
			}
			return region.Names["en"]
		}(),
		CityID:   city.ID,
		CityName: city.Names["en"],
		CityNameAr: func() string {
			if v := city.Names["ar"]; v != "" {
				return v
			}
			return city.Names["en"]
		}(),
		AreaName:   "Manual Area",
		AreaNameAr: "Manual Area",
		PostalCode: "999",
	}
	if manualOrder.DeliveryAddress == nil || manualOrder.DeliveryAddress.Location != wantManual {
		t.Fatalf("manual snapshot mismatch: %+v vs %+v", manualOrder.DeliveryAddress, wantManual)
	}
	reloaded, err := f.customerSvc.Get(ctx, cust.ID)
	if err != nil {
		t.Fatalf("reload customer: %v", err)
	}
	if len(reloaded.Addresses) != 2 {
		t.Fatalf("expected manual address saved to customer, got %+v", reloaded.Addresses)
	}
	foundManual := false
	for _, address := range reloaded.Addresses {
		if address.Line1 == "2 Delta Rd" && address.Location == wantManual {
			foundManual = true
		}
	}
	if !foundManual {
		t.Fatalf("saved manual address missing canonical location: %+v", reloaded.Addresses)
	}

	// A valid manual address that repeats on another order is deduplicated.
	if _, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		CustomerID: cust.ID,
		Lines:      []domain.OrderLine{{SKU: "GEO-1", Quantity: 1}},
		DeliveryAddress: &domain.OrderAddressRequest{
			Label: "Site", Line1: "2 Delta Rd", Location: manualLoc,
		},
	}); err != nil {
		t.Fatalf("repeat manual address order: %v", err)
	}
	reloaded, _ = f.customerSvc.Get(ctx, cust.ID)
	if len(reloaded.Addresses) != 2 {
		t.Fatalf("manual address duplicated: %+v", reloaded.Addresses)
	}

	// Invalid manual order locations fail before order creation.
	before := len(reloaded.Addresses)
	_, err = f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		Lines: []domain.OrderLine{{SKU: "GEO-1", Quantity: 1}},
		DeliveryAddress: &domain.OrderAddressRequest{
			Line1: "Bad", Location: domain.AddressLocation{CountryCode: "EG", GovernorateID: "missing", CityID: "missing"},
		},
	})
	if !errors.Is(err, domain.ErrInvalidAddress) {
		t.Fatalf("expected ErrInvalidAddress for invalid order location, got %v", err)
	}
	if after, _ := f.customerSvc.Get(ctx, cust.ID); len(after.Addresses) != before {
		t.Fatalf("failed order changed customer addresses: %+v", after.Addresses)
	}
}

func TestReopenBackfillsArabicCityAndGovernorateNames(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "backfill.sqlite")
	st, err := store.Open(path)
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	pack, _, err := store.NewCountryPackRepository(st).GetCountryPack(ctx, "EG")
	if err != nil {
		t.Fatalf("get EG pack: %v", err)
	}
	var region *geo.Region
	var city *geo.City
	for ri := range pack.Regions {
		for ci := range pack.Regions[ri].Cities {
			if pack.Regions[ri].Cities[ci].Names["en"] == "Cairo" {
				region = &pack.Regions[ri]
				city = &pack.Regions[ri].Cities[ci]
				break
			}
		}
		if city != nil {
			break
		}
	}
	if region == nil || city == nil {
		t.Fatal("Cairo not found in built-in pack")
	}
	wantGovAr := region.Names["ar"]
	wantCityAr := city.Names["ar"]
	if wantGovAr == "" || wantCityAr == "" || wantCityAr == city.Names["en"] {
		t.Fatalf("expected Arabic names in pack, got governorate=%q city=%q", wantGovAr, wantCityAr)
	}

	products := store.NewProductRepository(st)
	orders := store.NewOrderRepository(st)
	customers := store.NewCustomerRepository(st)
	fields := store.NewAddressFieldRepository(st)
	customerSvc := customer.NewService(customers, fields)
	erpSvc := erp.NewService(products, orders)
	if _, err := erpSvc.CreateProduct(ctx, &domain.Product{
		Name: "Backfill Product", IsActive: true,
		Variants: []domain.ProductVariant{{SKU: "BF-1", PriceCents: 100, StockQty: 5, IsActive: true}},
	}); err != nil {
		t.Fatalf("create product: %v", err)
	}
	cust, err := customerSvc.Create(ctx, &domain.Customer{
		Name: "Old Arabic Snapshot",
		Addresses: []domain.CustomerAddress{{
			Label: "Home", Line1: "1 Nile St", IsDefault: true, Attributes: map[string]string{},
			Location: domain.AddressLocation{
				CountryCode: "EG", GovernorateID: region.ID, CityID: city.ID,
			},
		}},
	})
	if err != nil {
		t.Fatalf("create customer: %v", err)
	}
	legacy, err := customerSvc.Create(ctx, &domain.Customer{
		Name: "Legacy Customer",
		Addresses: []domain.CustomerAddress{{
			Label: "Old", Line1: "2 Old St", IsDefault: true, Attributes: map[string]string{},
			Location: domain.AddressLocation{CityName: "Old City", CityNameAr: "Old City"},
		}},
	})
	if err != nil {
		t.Fatalf("create legacy customer: %v", err)
	}
	order, err := erpSvc.PlaceOrder(ctx, domain.PlaceOrderCommand{
		CustomerID:      cust.ID,
		Lines:           []domain.OrderLine{{SKU: "BF-1", Quantity: 1}},
		DeliveryAddress: &domain.OrderAddressRequest{AddressID: cust.Addresses[0].ID},
	})
	if err != nil {
		t.Fatalf("place order: %v", err)
	}
	if err := st.Close(); err != nil {
		t.Fatalf("close store: %v", err)
	}

	// Simulate a database created before the Egypt pack had Arabic city names:
	// the Arabic snapshot fields were filled with the English fallback.
	db, err := sql.Open("sqlite", "file:"+path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `
		UPDATE customer_addresses
		SET governorate_name_ar = governorate_name, city_name_ar = city_name
		WHERE country_code = 'EG';
		UPDATE order_addresses
		SET governorate_name_ar = governorate_name, city_name_ar = city_name
		WHERE country_code = 'EG';`); err != nil {
		t.Fatalf("simulate old mirrored Arabic names: %v", err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	reopened, err := store.Open(path)
	if err != nil {
		t.Fatalf("reopen store: %v", err)
	}
	defer reopened.Close()
	gotCustomer, err := store.NewCustomerRepository(reopened).GetByID(ctx, cust.ID)
	if err != nil {
		t.Fatalf("reload customer: %v", err)
	}
	gotLoc := gotCustomer.Addresses[0].Location
	if gotLoc.GovernorateNameAr != wantGovAr || gotLoc.CityNameAr != wantCityAr {
		t.Fatalf("customer address Arabic names not backfilled: %+v", gotLoc)
	}
	gotOrder, err := store.NewOrderRepository(reopened).GetByID(ctx, order.ID)
	if err != nil {
		t.Fatalf("reload order: %v", err)
	}
	if gotOrder.DeliveryAddress == nil ||
		gotOrder.DeliveryAddress.Location.GovernorateNameAr != wantGovAr ||
		gotOrder.DeliveryAddress.Location.CityNameAr != wantCityAr {
		t.Fatalf("order snapshot Arabic names not backfilled: %+v", gotOrder.DeliveryAddress)
	}
	gotLegacy, err := store.NewCustomerRepository(reopened).GetByID(ctx, legacy.ID)
	if err != nil {
		t.Fatalf("reload legacy customer: %v", err)
	}
	if gotLegacy.Addresses[0].Location.CityName != "Old City" ||
		gotLegacy.Addresses[0].Location.CityNameAr != "Old City" {
		t.Fatalf("legacy address should be untouched: %+v", gotLegacy.Addresses[0].Location)
	}
}

func TestMigrationBackfillsGeoFieldsAndRemovesSeededCustomFields(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "legacy-geo.sqlite")
	db, err := sql.Open("sqlite", "file:"+path+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `
		CREATE TABLE schema_migrations (
			version    INTEGER PRIMARY KEY,
			applied_at TEXT NOT NULL
		)`); err != nil {
		t.Fatal(err)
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
	} {
		content, err := os.ReadFile(filepath.Join("migrations", item.file))
		if err != nil {
			t.Fatalf("read %s: %v", item.file, err)
		}
		if _, err := db.ExecContext(ctx, string(content)); err != nil {
			t.Fatalf("apply %s: %v", item.file, err)
		}
		if _, err := db.ExecContext(ctx,
			`INSERT INTO schema_migrations (version, applied_at) VALUES (?, '2025-01-01T00:00:00Z')`, item.version,
		); err != nil {
			t.Fatalf("record %s: %v", item.file, err)
		}
	}

	oldAttrs := `[{"fieldId":"addr-field-city","name":"City","value":"Old Cairo"},{"fieldId":"addr-field-area","name":"Area / District","value":"Old Area"},{"fieldId":"addr-field-postal","name":"Postal code","value":"11111"}]`
	if _, err := db.ExecContext(ctx, `
		INSERT INTO customers (id, name, phone, email, notes, created_at, updated_at, type, phone2)
		VALUES ('c-1', 'Legacy Person', '', '', '', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z', 'individual', '');
		INSERT INTO customer_addresses (id, customer_id, label, line1, line2, is_default, sort_order, created_at, updated_at)
		VALUES ('a-1', 'c-1', 'Home', '1 Old St', 'Near park', 1, 0, '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z');
		INSERT INTO address_attribute_values (address_id, field_id, value) VALUES
			('a-1', 'addr-field-city', 'Old Cairo'),
			('a-1', 'addr-field-area', 'Old Area'),
			('a-1', 'addr-field-postal', '11111');
		INSERT INTO orders (id, customer_id, total_cents, status, notes, created_at, updated_at, delivery_fee_cents)
		VALUES ('o-1', 'c-1', 0, 'pending', '', '2025-01-02T00:00:00Z', '2025-01-02T00:00:00Z', 0);
		INSERT INTO order_addresses (order_id, label, line1, line2, attributes, created_at, updated_at)
		VALUES ('o-1', 'Home', '1 Old St', 'Near park', '`+strings.ReplaceAll(oldAttrs, "'", "''")+`', '2025-01-02T00:00:00Z', '2025-01-02T00:00:00Z');
	`); err != nil {
		t.Fatalf("seed legacy geo data: %v", err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	st, err := store.Open(path)
	if err != nil {
		t.Fatalf("open migrated store: %v", err)
	}
	defer st.Close()
	fields := store.NewAddressFieldRepository(st)
	list, err := fields.List(ctx)
	if err != nil || len(list) != 0 {
		t.Fatalf("seeded custom fields should be removed, got %+v, %v", list, err)
	}
	customers := store.NewCustomerRepository(st)
	cust, err := customers.GetByID(ctx, "c-1")
	if err != nil {
		t.Fatalf("load migrated customer: %v", err)
	}
	if len(cust.Addresses) != 1 {
		t.Fatalf("expected address preserved, got %+v", cust.Addresses)
	}
	addr := cust.Addresses[0]
	if addr.Label != "Home" || addr.Line1 != "1 Old St" || addr.Line2 != "Near park" || !addr.IsDefault {
		t.Fatalf("address core fields changed: %+v", addr)
	}
	if addr.Location.CountryCode != "" || addr.Location.CityID != "" ||
		addr.Location.CityName != "Old Cairo" || addr.Location.CityNameAr != "Old Cairo" ||
		addr.Location.AreaName != "Old Area" || addr.Location.AreaNameAr != "Old Area" ||
		addr.Location.PostalCode != "11111" {
		t.Fatalf("legacy city/area/postal not backfilled: %+v", addr.Location)
	}
	if len(addr.Attributes) != 0 {
		t.Fatalf("old seeded custom values should be removed, got %+v", addr.Attributes)
	}
	if has, err := fields.HasValues(ctx, "addr-field-city"); err != nil || has {
		t.Fatalf("old seeded field values remain: has=%v err=%v", has, err)
	}

	orders := store.NewOrderRepository(st)
	order, err := orders.GetByID(ctx, "o-1")
	if err != nil {
		t.Fatalf("load migrated order: %v", err)
	}
	if order.DeliveryAddress == nil {
		t.Fatal("order address snapshot missing")
	}
	if order.DeliveryAddress.Location.CityName != "Old Cairo" ||
		order.DeliveryAddress.Location.AreaName != "Old Area" ||
		order.DeliveryAddress.Location.PostalCode != "11111" {
		t.Fatalf("legacy order address not backfilled: %+v", order.DeliveryAddress.Location)
	}
	// Historical order snapshot attributes remain immutable.
	if len(order.DeliveryAddress.Attributes) != 3 {
		t.Fatalf("historical snapshot attributes changed: %+v", order.DeliveryAddress.Attributes)
	}
	raw, _ := json.Marshal(order.DeliveryAddress.Attributes)
	if !strings.Contains(string(raw), "Old Cairo") {
		t.Fatalf("historical snapshot value lost: %s", raw)
	}

	// Legacy addresses remain editable without forcing a country.
	updated, err := customers.Update(ctx, &domain.Customer{
		ID:     cust.ID,
		Type:   cust.Type,
		Name:   cust.Name,
		Phone:  cust.Phone,
		Phone2: cust.Phone2,
		Email:  cust.Email,
		Notes:  cust.Notes,
		Addresses: []domain.CustomerAddress{{
			ID:         addr.ID,
			Label:      "Home Updated",
			Line1:      "1 Old St",
			Line2:      "Near park",
			Location:   addr.Location,
			IsDefault:  true,
			Attributes: map[string]string{},
		}},
	})
	if err != nil {
		t.Fatalf("update migrated legacy address: %v", err)
	}
	if got := updated.Addresses[0].Location; got.CityName != "Old Cairo" || got.PostalCode != "11111" {
		t.Fatalf("legacy location lost on edit: %+v", got)
	}
}
