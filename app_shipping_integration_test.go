package main

import (
	"context"
	"path/filepath"
	"testing"

	"github.com/meridien-engine/meridien-desktop/internal/dto"
)

func TestRemovedBuiltinShippingDatasetStaysRemovedAfterRestart(t *testing.T) {
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "shipping-reset.sqlite")
	t.Setenv("MERIDIEN_DB_PATH", dbPath)

	app, err := NewApp()
	if err != nil {
		t.Fatalf("NewApp: %v", err)
	}
	app.Startup(ctx)
	if err := app.ResetShippingDataset("bosta"); err != nil {
		app.Shutdown(ctx)
		t.Fatalf("ResetShippingDataset: %v", err)
	}
	app.Shutdown(ctx)

	reopened, err := NewApp()
	if err != nil {
		t.Fatalf("reopen NewApp: %v", err)
	}
	reopened.Startup(ctx)
	defer reopened.Shutdown(ctx)
	providers, err := reopened.ListShippingProviders()
	if err != nil {
		t.Fatalf("ListShippingProviders: %v", err)
	}
	for _, provider := range providers {
		if provider.Code == "bosta" && provider.Dataset != nil {
			t.Fatalf("removed built-in dataset was reseeded after restart: %+v", provider.Dataset)
		}
	}
}

func TestShippingFlowEndToEnd(t *testing.T) {
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "shipping.sqlite")
	t.Setenv("MERIDIEN_DB_PATH", dbPath)

	app, err := NewApp()
	if err != nil {
		t.Fatalf("NewApp: %v", err)
	}
	app.Startup(ctx)
	defer app.Shutdown(ctx)

	providers, err := app.ListShippingProviders()
	if err != nil {
		t.Fatalf("ListShippingProviders: %v", err)
	}
	var bosta *dto.ShippingProviderDTO
	for i := range providers {
		if providers[i].Code == "bosta" {
			bosta = &providers[i]
		}
	}
	if bosta == nil || bosta.Dataset == nil || bosta.Dataset.RegionCount == 0 || bosta.Dataset.CityCount == 0 {
		t.Fatalf("expected built-in Bosta provider with frozen dataset, got %+v", providers)
	}

	if err := app.SetDefaultShippingProvider("bosta"); err != nil {
		t.Fatalf("SetDefaultShippingProvider: %v", err)
	}
	provider, err := app.UpdateShippingProvider(dto.UpdateShippingProviderInput{
		Code: "bosta", NameEn: "Bosta", NameAr: "بوسطة", IsActive: true, DefaultPriceCents: 2500,
	})
	if err != nil || provider.DefaultPriceCents != 2500 {
		t.Fatalf("UpdateShippingProvider: %+v, %v", provider, err)
	}

	regions, err := app.ListShippingRegions("bosta")
	if err != nil || len(regions) == 0 {
		t.Fatalf("ListShippingRegions: len=%d err=%v", len(regions), err)
	}
	region := regions[0]
	if region.NameEn == "" {
		t.Fatalf("unexpected region: %+v", region)
	}
	zones, err := app.ListShippingZones("bosta", region.ID)
	if err != nil || len(zones) == 0 {
		t.Fatalf("ListShippingZones: len=%d err=%v", len(zones), err)
	}
	zone := zones[0]
	if zone.PriceCents != 2500 || zone.HasOverride {
		t.Fatalf("expected provider default price before override, got %+v", zone)
	}
	zoned, err := app.SetShippingZonePrice(dto.ShippingZonePriceInput{
		ProviderCode: "bosta", RegionID: region.ID, ZoneID: zone.ID, PriceCents: 4000,
	})
	if err != nil || !zoned.HasOverride || zoned.PriceCents != 4000 {
		t.Fatalf("SetShippingZonePrice: %+v, %v", zoned, err)
	}
	cleared, err := app.SetShippingZonePrice(dto.ShippingZonePriceInput{
		ProviderCode: "bosta", RegionID: region.ID, ZoneID: zone.ID, PriceCents: 4200,
	})
	if err != nil || cleared.PriceCents != 4200 {
		t.Fatalf("update override: %+v, %v", cleared, err)
	}

	// Custom carrier with normalized dataset import preserves price overrides.
	custom, err := app.CreateShippingProvider(dto.ShippingProviderInput{
		NameEn: "Nile Express", NameAr: "نايل إكسبريس",
	})
	if err != nil || custom.Code == "" || custom.Dataset != nil {
		t.Fatalf("CreateShippingProvider: %+v, %v", custom, err)
	}
	datasetV1 := `{
		"formatVersion": 1,
		"provider": {"id": "nile", "names": {"en": "Nile Express"}},
		"country": {"code": "EG"},
		"dataset": {"kind": "carrier_dataset", "version": "2026-01", "source": {"url": "local"}, "licenseNote": "local test"},
		"regions": [{
			"id": "r1", "names": {"en": "Cairo", "ar": "القاهرة"},
			"cities": [{
				"id": "z1", "names": {"en": "Central Zone", "ar": "المنطقة المركزية"},
				"areas": [{"id": "a1", "names": {"en": "Downtown", "ar": "وسط البلد"}}]
			}]
		}]
	}`
	if _, err := app.ImportShippingDataset(custom.Code, datasetV1); err != nil {
		t.Fatalf("ImportShippingDataset: %v", err)
	}
	customRegions, err := app.ListShippingRegions(custom.Code)
	if err != nil || len(customRegions) != 1 {
		t.Fatalf("custom regions: %+v, %v", customRegions, err)
	}
	if _, err := app.SetShippingZonePrice(dto.ShippingZonePriceInput{
		ProviderCode: custom.Code, RegionID: "r1", ZoneID: "z1", PriceCents: 3300,
	}); err != nil {
		t.Fatalf("custom SetShippingZonePrice: %v", err)
	}
	datasetV2 := `{
		"formatVersion": 1,
		"provider": {"id": "nile", "names": {"en": "Nile Express"}},
		"country": {"code": "EG"},
		"dataset": {"kind": "carrier_dataset", "version": "2026-02", "source": {"url": "local"}},
		"regions": [{
			"id": "r1", "names": {"en": "Cairo", "ar": "القاهرة"},
			"cities": [{
				"id": "z1", "names": {"en": "Central Zone Updated", "ar": "المنطقة المركزية"},
				"areas": [{"id": "a1", "names": {"en": "Downtown"}}]
			}]
		}]
	}`
	if _, err := app.ImportShippingDataset(custom.Code, datasetV2); err != nil {
		t.Fatalf("re-import dataset: %v", err)
	}
	customZones, err := app.ListShippingZones(custom.Code, "r1")
	if err != nil || len(customZones) != 1 || customZones[0].NameEn != "Central Zone Updated" ||
		customZones[0].PriceCents != 3300 || !customZones[0].HasOverride {
		t.Fatalf("re-import should preserve zone pricing: %+v, %v", customZones, err)
	}

	if _, err := app.CreateProduct(dto.CreateProductInput{
		Name: "Shipping Widget", IsActive: true,
		Variants: []dto.ProductVariantInput{{SKU: "SHIP-1", PriceCents: 10000, StockQty: 20, IsActive: true}},
	}); err != nil {
		t.Fatalf("CreateProduct: %v", err)
	}
	customer, err := app.CreateCustomer(dto.CustomerInput{Type: "individual", Name: "Shipping Customer"})
	if err != nil {
		t.Fatalf("CreateCustomer: %v", err)
	}

	pack, err := app.GetCountryPack("EG")
	if err != nil || len(pack.Regions) == 0 || len(pack.Regions[0].Cities) == 0 {
		t.Fatalf("GetCountryPack: %+v, %v", pack, err)
	}
	packRegion := pack.Regions[0]
	packCity := packRegion.Cities[0]

	// A provider without a dataset falls back to the canonical Egypt map for
	// local address resolution and pricing.
	mapCarrier, err := app.CreateShippingProvider(dto.ShippingProviderInput{NameEn: "Map Carrier"})
	if err != nil {
		t.Fatalf("CreateShippingProvider map carrier: %v", err)
	}
	if _, err := app.UpdateShippingProvider(dto.UpdateShippingProviderInput{
		Code: mapCarrier.Code, NameEn: "Map Carrier", IsActive: true, DefaultPriceCents: 1800,
	}); err != nil {
		t.Fatalf("UpdateShippingProvider map carrier: %v", err)
	}
	mapResolution, err := app.ResolveShippingAddress(mapCarrier.Code, dto.AddressLocationDTO{
		CountryCode:       "EG",
		CountryName:       "Egypt",
		CountryNameAr:     "مصر",
		GovernorateID:     packRegion.ID,
		GovernorateName:   packRegion.Names["en"],
		GovernorateNameAr: packRegion.Names["ar"],
		CityID:            packCity.ID,
		CityName:          packCity.Names["en"],
		CityNameAr:        packCity.Names["ar"],
	})
	if err != nil {
		t.Fatalf("ResolveShippingAddress canonical fallback: %v", err)
	}
	if !mapResolution.RegionMatched || mapResolution.RegionID != packRegion.ID ||
		!mapResolution.ZoneMatched || mapResolution.ZoneID != packCity.ID ||
		mapResolution.AreaMatched || !mapResolution.HasPrice || mapResolution.PriceCents != 1800 {
		t.Fatalf("unexpected canonical fallback resolution: %+v", mapResolution)
	}

	// Imported carrier resolution normalizes case, separators and Arabic forms.
	customResolution, err := app.ResolveShippingAddress(custom.Code, dto.AddressLocationDTO{
		CountryCode:       "EG",
		CountryName:       "Egypt",
		GovernorateName:   "CAIRO",
		GovernorateNameAr: "القاهره",
		CityName:          "central-zone",
		AreaName:          "Downtown",
	})
	if err != nil {
		t.Fatalf("ResolveShippingAddress custom: %v", err)
	}
	if !customResolution.RegionMatched || customResolution.RegionID != "r1" ||
		customResolution.RegionName != "Cairo" || customResolution.RegionNameAr != "القاهرة" ||
		!customResolution.ZoneMatched || customResolution.ZoneID != "z1" ||
		customResolution.ZoneName != "Central Zone Updated" ||
		!customResolution.AreaMatched || customResolution.AreaID != "a1" ||
		!customResolution.HasPrice || customResolution.PriceCents != 3300 {
		t.Fatalf("unexpected custom resolution: %+v", customResolution)
	}

	unresolved, err := app.ResolveShippingAddress(custom.Code, dto.AddressLocationDTO{
		CountryCode:     "EG",
		GovernorateName: "Cairo",
		CityName:        "Imaginary Zone",
	})
	if err != nil {
		t.Fatalf("ResolveShippingAddress unresolved: %v", err)
	}
	if !unresolved.RegionMatched || unresolved.ZoneMatched || unresolved.ZoneID != "" ||
		unresolved.HasPrice || unresolved.PriceCents != 0 || unresolved.AreaMatched {
		t.Fatalf("unresolved zone should be surfaced for manual choice: %+v", unresolved)
	}

	areaID, areaName, areaNameAr := "", "", ""
	areas, err := app.ListShippingAreas("bosta", zone.ID)
	if err != nil {
		t.Fatalf("ListShippingAreas: %v", err)
	}
	if len(areas) > 0 {
		areaID, areaName, areaNameAr = areas[0].ID, areas[0].NameEn, areas[0].NameAr
	}
	addressInput := &dto.OrderAddressInput{
		Line1: "5 Nile Street",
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

	fixed, err := app.PlaceOrder(dto.PlaceOrderInput{
		CustomerID:       customer.ID,
		Lines:            []dto.OrderLineInput{{SKU: "SHIP-1", Quantity: 1}},
		DeliveryAddress:  addressInput,
		DeliveryFeeCents: 1500,
		ShippingMethod:   "fixed",
	})
	if err != nil || fixed.DeliveryFeeCents != 1500 || fixed.TotalCents != 11500 ||
		fixed.ShippingMethod != "fixed" || fixed.ShippingProviderCode != "" {
		t.Fatalf("unexpected fixed order: %+v, %v", fixed, err)
	}

	free, err := app.PlaceOrder(dto.PlaceOrderInput{
		CustomerID:       customer.ID,
		Lines:            []dto.OrderLineInput{{SKU: "SHIP-1", Quantity: 1}},
		DeliveryAddress:  addressInput,
		DeliveryFeeCents: 500,
		ShippingMethod:   "free",
	})
	if err != nil || free.DeliveryFeeCents != 0 || free.TotalCents != 10000 || free.ShippingMethod != "free" {
		t.Fatalf("unexpected free order: %+v, %v", free, err)
	}

	if _, err := app.UpdateOrderStatus(fixed.ID, "processing"); err != nil {
		t.Fatalf("start processing: %v", err)
	}
	resolved, err := app.ShipOrder(fixed.ID, dto.ShipOrderInput{
		ProviderCode: "bosta",
		RegionID:     region.ID,
		ZoneID:       zone.ID,
		AreaID:       areaID,
		Address: &dto.OrderAddressDTO{
			Line1:      "7 Confirmed Street",
			Line2:      "Apt 3",
			Location:   addressInput.Location,
			Attributes: []dto.OrderAddressAttributeDTO{},
		},
	})
	if err != nil {
		t.Fatalf("ShipOrder: %v", err)
	}
	if resolved.Status != "processing" {
		t.Fatalf("resolving shipping should keep the order processing: %+v", resolved)
	}
	if resolved.Shipment == nil || resolved.Shipment.ProviderCode != "bosta" ||
		resolved.Shipment.RegionID != region.ID || resolved.Shipment.ZoneID != zone.ID ||
		resolved.Shipment.ZoneName != zone.NameEn || resolved.Shipment.AreaID != areaID ||
		resolved.Shipment.AreaName != areaName || resolved.Shipment.AreaNameAr != areaNameAr ||
		resolved.Shipment.CostCents != 4200 ||
		resolved.Shipment.Address.Line1 != "7 Confirmed Street" ||
		resolved.Shipment.ResolvedAt == "" {
		t.Fatalf("unexpected resolved shipment: %+v", resolved.Shipment)
	}
	if resolved.DeliveryFeeCents != 1500 || resolved.TotalCents != 11500 || resolved.ShippingMethod != "fixed" {
		t.Fatalf("resolving shipping must not change customer-facing fee: %+v", resolved)
	}
	shipped, err := app.UpdateOrderStatus(fixed.ID, "shipped")
	if err != nil || shipped.Status != "shipped" {
		t.Fatalf("mark shipped: %+v, %v", shipped, err)
	}

	reloaded, err := app.GetOrder(fixed.ID)
	if err != nil || reloaded.Shipment == nil || reloaded.Shipment.ProviderName != "Bosta" ||
		reloaded.Shipment.CostCents != 4200 {
		t.Fatalf("GetOrder persisted shipment: %+v, %v", reloaded, err)
	}

	// Later price/default changes must not rewrite the frozen shipment snapshot.
	if _, err := app.SetShippingZonePrice(dto.ShippingZonePriceInput{
		ProviderCode: "bosta", RegionID: region.ID, ZoneID: zone.ID, PriceCents: 5000,
	}); err != nil {
		t.Fatalf("change override: %v", err)
	}
	afterPriceChange, err := app.GetOrder(fixed.ID)
	if err != nil || afterPriceChange.Shipment == nil || afterPriceChange.Shipment.CostCents != 4200 {
		t.Fatalf("price change must not rewrite shipped cost snapshot: %+v, %v", afterPriceChange, err)
	}
	if _, err := app.ClearShippingZonePrice(dto.ShippingZonePriceInput{
		ProviderCode: "bosta", RegionID: region.ID, ZoneID: zone.ID,
	}); err != nil {
		t.Fatalf("ClearShippingZonePrice: %v", err)
	}
	afterClear, err := app.ListShippingZones("bosta", region.ID)
	if err != nil || len(afterClear) == 0 || afterClear[0].PriceCents != 2500 || afterClear[0].HasOverride {
		t.Fatalf("clearing override should restore provider default: %+v, %v", afterClear, err)
	}
	afterClearOrder, err := app.GetOrder(fixed.ID)
	if err != nil || afterClearOrder.Shipment == nil || afterClearOrder.Shipment.CostCents != 4200 {
		t.Fatalf("clearing price must not rewrite shipped cost snapshot: %+v, %v", afterClearOrder, err)
	}
	if _, err := app.UpdateShippingProvider(dto.UpdateShippingProviderInput{
		Code: "bosta", NameEn: "Bosta", NameAr: "بوسطة", IsActive: true, DefaultPriceCents: 3000,
	}); err != nil {
		t.Fatalf("change provider default: %v", err)
	}
	afterDefaultZones, err := app.ListShippingZones("bosta", region.ID)
	if err != nil || len(afterDefaultZones) == 0 || afterDefaultZones[0].PriceCents != 3000 {
		t.Fatalf("new provider default should apply to unoverridden zones: %+v, %v", afterDefaultZones, err)
	}
	afterDefaultOrder, err := app.GetOrder(fixed.ID)
	if err != nil || afterDefaultOrder.Shipment == nil || afterDefaultOrder.Shipment.CostCents != 4200 ||
		afterDefaultOrder.DeliveryFeeCents != 1500 {
		t.Fatalf("default price change must not rewrite shipped cost or customer fee: %+v, %v", afterDefaultOrder, err)
	}
}
