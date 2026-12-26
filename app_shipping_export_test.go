package main

import (
	"context"
	"path/filepath"
	"strings"
	"testing"

	"github.com/meridien-engine/meridien-desktop/internal/dto"
)

func TestShippingExportSelectionValidatesReadyOrders(t *testing.T) {
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "shipping-export.sqlite")
	t.Setenv("MERIDIEN_DB_PATH", dbPath)

	app, err := NewApp()
	if err != nil {
		t.Fatalf("NewApp: %v", err)
	}
	app.Startup(ctx)
	defer app.Shutdown(ctx)

	if _, err := app.CreateProduct(dto.CreateProductInput{
		Name: "Export Widget", IsActive: true,
		Variants: []dto.ProductVariantInput{{SKU: "EXP-1", PriceCents: 10000, StockQty: 10, IsActive: true}},
	}); err != nil {
		t.Fatalf("CreateProduct: %v", err)
	}
	customer, err := app.CreateCustomer(dto.CustomerInput{
		Type: "individual", Name: "Export Customer", Phone: "+20 100 777 8888",
	})
	if err != nil {
		t.Fatalf("CreateCustomer: %v", err)
	}
	pack, err := app.GetCountryPack("EG")
	if err != nil || len(pack.Regions) == 0 || len(pack.Regions[0].Cities) == 0 {
		t.Fatalf("GetCountryPack: %+v, %v", pack, err)
	}
	packRegion := pack.Regions[0]
	packCity := packRegion.Cities[0]
	regions, err := app.ListShippingRegions("bosta")
	if err != nil || len(regions) == 0 {
		t.Fatalf("ListShippingRegions: len=%d err=%v", len(regions), err)
	}
	zones, err := app.ListShippingZones("bosta", regions[0].ID)
	if err != nil || len(zones) == 0 {
		t.Fatalf("ListShippingZones: len=%d err=%v", len(zones), err)
	}
	zone := zones[0]
	if _, err := app.SetShippingZonePrice(dto.ShippingZonePriceInput{
		ProviderCode: "bosta", RegionID: regions[0].ID, ZoneID: zone.ID, PriceCents: 4200,
	}); err != nil {
		t.Fatalf("SetShippingZonePrice: %v", err)
	}
	addressInput := &dto.OrderAddressInput{
		Line1: "5 Order Street",
		Location: dto.AddressLocationDTO{
			CountryCode:       "EG",
			CountryName:       "Egypt",
			CountryNameAr:     "مصر",
			GovernorateID:     packRegion.ID,
			GovernorateName:   packRegion.Names["en"],
			GovernorateNameAr: packRegion.Names["ar"],
			CityID:            packCity.ID,
			CityName:          packCity.Names["en"],
			CityNameAr:        packCity.Names["ar"],
		},
		Attributes: map[string]string{},
	}
	place := func() dto.OrderDTO {
		t.Helper()
		order, err := app.PlaceOrder(dto.PlaceOrderInput{
			CustomerID:       customer.ID,
			Lines:            []dto.OrderLineInput{{SKU: "EXP-1", Quantity: 2}},
			DeliveryAddress:  addressInput,
			DeliveryFeeCents: 1500,
			ShippingMethod:   "fixed",
		})
		if err != nil {
			t.Fatalf("PlaceOrder: %v", err)
		}
		return order
	}
	ready := place()
	pending := place()

	if _, err := app.UpdateOrderStatus(ready.ID, "processing"); err != nil {
		t.Fatalf("start processing: %v", err)
	}
	resolved, err := app.ShipOrder(ready.ID, dto.ShipOrderInput{
		ProviderCode: "bosta",
		RegionID:     regions[0].ID,
		ZoneID:       zone.ID,
		Address: &dto.OrderAddressDTO{
			Line1:    "7 Confirmed Street",
			Location: addressInput.Location,
		},
	})
	if err != nil {
		t.Fatalf("ShipOrder: %v", err)
	}
	if resolved.Status != "processing" || resolved.Shipment == nil || resolved.Shipment.ResolvedAt == "" {
		t.Fatalf("unexpected resolved order: %+v", resolved)
	}

	all, err := app.shippingOrdersForExport(ctx, nil)
	if err != nil || len(all) != 1 {
		t.Fatalf("list export orders: len=%d err=%v", len(all), err)
	}
	got := all[0]
	if got.ID != ready.ID || got.CustomerPhone != "+20 100 777 8888" ||
		got.Shipment == nil || got.Shipment.CostCents != 4200 ||
		got.Shipment.Address.Line1 != "7 Confirmed Street" || len(got.Items) != 1 {
		t.Fatalf("export order missing snapshot/items/phone: %+v", got)
	}
	selected, err := app.shippingOrdersForExport(ctx, []string{ready.ID, ready.ID})
	if err != nil || len(selected) != 1 || selected[0].ID != ready.ID {
		t.Fatalf("selected export orders: %+v, %v", selected, err)
	}
	if _, err := app.shippingOrdersForExport(ctx, []string{pending.ID}); err == nil {
		t.Fatalf("pending order must not be exportable")
	}
	if _, err := app.ExportShippingOrders(nil, "pdf", "en"); err == nil ||
		!strings.Contains(err.Error(), "unsupported shipping export format") {
		t.Fatalf("expected unsupported format error, got %v", err)
	}

	if _, err := app.UpdateOrderStatus(ready.ID, "shipped"); err != nil {
		t.Fatalf("mark shipped: %v", err)
	}
	if _, err := app.shippingOrdersForExport(ctx, []string{ready.ID}); err == nil {
		t.Fatalf("shipped order must not be exportable as ready to ship")
	}
	if all, err := app.shippingOrdersForExport(ctx, nil); err == nil || len(all) != 0 {
		t.Fatalf("expected no ready orders after shipping, got %+v, %v", all, err)
	}
}
