package main

import (
	"archive/zip"
	"bytes"
	"context"
	"fmt"
	"html"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/meridien-engine/meridien-desktop/internal/dto"
)

type shippingAppFixture struct {
	t        *testing.T
	app      *App
	ctx      context.Context
	region   dto.ShippingRegionDTO
	zone     dto.ShippingZoneDTO
	address  *dto.OrderAddressInput
	customer dto.CustomerDTO
}

func newShippingAppFixture(t *testing.T) *shippingAppFixture {
	t.Helper()
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "meridien.sqlite")
	t.Setenv("MERIDIEN_DB_PATH", dbPath)

	app, err := NewApp()
	if err != nil {
		t.Fatalf("NewApp: %v", err)
	}
	app.Startup(ctx)
	t.Cleanup(func() { app.Shutdown(ctx) })

	if _, err := app.CreateProduct(dto.CreateProductInput{
		Name: "App Shipping Widget", IsActive: true,
		Variants: []dto.ProductVariantInput{
			{SKU: "APP-SHIP-1", PriceCents: 10000, StockQty: 50, IsActive: true},
		},
	}); err != nil {
		t.Fatalf("CreateProduct: %v", err)
	}
	customer, err := app.CreateCustomer(dto.CustomerInput{
		Type:  "individual",
		Name:  "Queue Customer",
		Phone: "+20 100 555 4444",
	})
	if err != nil {
		t.Fatalf("CreateCustomer: %v", err)
	}

	regions, err := app.ListShippingRegions("bosta")
	if err != nil || len(regions) == 0 {
		t.Fatalf("ListShippingRegions: len=%d err=%v", len(regions), err)
	}
	zones, err := app.ListShippingZones("bosta", regions[0].ID)
	if err != nil || len(zones) == 0 {
		t.Fatalf("ListShippingZones: len=%d err=%v", len(zones), err)
	}
	if _, err := app.SetShippingZonePrice(dto.ShippingZonePriceInput{
		ProviderCode: "bosta", RegionID: regions[0].ID, ZoneID: zones[0].ID, PriceCents: 4000,
	}); err != nil {
		t.Fatalf("SetShippingZonePrice: %v", err)
	}

	pack, err := app.GetCountryPack("EG")
	if err != nil || len(pack.Regions) == 0 || len(pack.Regions[0].Cities) == 0 {
		t.Fatalf("GetCountryPack: %+v, %v", pack, err)
	}
	packRegion := pack.Regions[0]
	packCity := packRegion.Cities[0]
	address := &dto.OrderAddressInput{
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
	return &shippingAppFixture{
		t: t, app: app, ctx: ctx, region: regions[0], zone: zones[0], address: address, customer: customer,
	}
}

func (f *shippingAppFixture) placeCOD(paymentStatus string) dto.OrderDTO {
	f.t.Helper()
	order, err := f.app.PlaceOrder(dto.PlaceOrderInput{
		CustomerID:       f.customer.ID,
		Lines:            []dto.OrderLineInput{{SKU: "APP-SHIP-1", Quantity: 1}},
		PaymentMethod:    "cod",
		PaymentStatus:    paymentStatus,
		DeliveryAddress:  f.address,
		DeliveryFeeCents: 1500,
		ShippingMethod:   "fixed",
	})
	if err != nil {
		f.t.Fatalf("PlaceOrder: %v", err)
	}
	return order
}

func (f *shippingAppFixture) processingOrder(paymentStatus string) dto.OrderDTO {
	f.t.Helper()
	order := f.placeCOD(paymentStatus)
	updated, err := f.app.UpdateOrderStatus(order.ID, "processing")
	if err != nil {
		f.t.Fatalf("start processing %s: %v", order.ID, err)
	}
	return updated
}

func (f *shippingAppFixture) shipOrder(orderID, tracking string) dto.OrderDTO {
	f.t.Helper()
	order, err := f.app.ShipOrder(orderID, dto.ShipOrderInput{
		ProviderCode:   "bosta",
		RegionID:       f.region.ID,
		ZoneID:         f.zone.ID,
		TrackingNumber: tracking,
	})
	if err != nil {
		f.t.Fatalf("ShipOrder %s: %v", orderID, err)
	}
	return order
}

func (f *shippingAppFixture) shippedOrder(tracking string) dto.OrderDTO {
	f.t.Helper()
	order := f.processingOrder("unpaid")
	f.shipOrder(order.ID, tracking)
	shipped, err := f.app.UpdateOrderStatus(order.ID, "shipped")
	if err != nil {
		f.t.Fatalf("mark shipped %s: %v", order.ID, err)
	}
	return shipped
}

func TestShippingQueueAndSettlementBindings(t *testing.T) {
	f := newShippingAppFixture(t)
	needs := f.processingOrder("unpaid")
	ready := f.processingOrder("unpaid")
	f.shipOrder(ready.ID, "TRK-READY-1")
	shipped := f.shippedOrder("TRK-SHIPPED-1")
	delivered := f.processingOrder("unpaid")
	f.shipOrder(delivered.ID, "TRK-DELIVERED-1")
	if _, err := f.app.UpdateOrderStatus(delivered.ID, "shipped"); err != nil {
		t.Fatalf("deliver pipeline shipped: %v", err)
	}
	delivered, err := f.app.UpdateOrderStatus(delivered.ID, "delivered")
	if err != nil {
		t.Fatalf("deliver pipeline delivered: %v", err)
	}
	if delivered.PaymentStatus != "cod_collected" || delivered.TotalCents != 11500 {
		t.Fatalf("unexpected delivered COD order: %+v", delivered)
	}

	needsPage, err := f.app.ListShippingQueue(dto.ShippingQueueQueryInput{
		View: "needs", Page: 1, PageSize: 50,
	})
	if err != nil {
		t.Fatalf("ListShippingQueue needs: %v", err)
	}
	if needsPage.Total != 1 || len(needsPage.Orders) != 1 || needsPage.Orders[0].ID != needs.ID ||
		needsPage.Page != 1 || needsPage.PageSize != 50 {
		t.Fatalf("needs page: %+v", needsPage)
	}
	wantCounts := dto.ShippingQueueCountsDTO{Needs: 1, Ready: 1, Shipped: 1, All: 3}
	if needsPage.Counts != wantCounts {
		t.Fatalf("counts = %+v, want %+v", needsPage.Counts, wantCounts)
	}
	if needsPage.Orders[0].DeliveryAddress == nil || needsPage.Orders[0].DeliveryAddress.Line1 != "5 Nile Street" {
		t.Fatalf("queue order is missing delivery address: %+v", needsPage.Orders[0])
	}

	defaultPage, err := f.app.ListShippingQueue(dto.ShippingQueueQueryInput{View: "needs", Page: 0, PageSize: 0})
	if err != nil {
		t.Fatalf("ListShippingQueue defaults: %v", err)
	}
	if defaultPage.Page != 1 || defaultPage.PageSize != 50 {
		t.Fatalf("defaults page=%d size=%d", defaultPage.Page, defaultPage.PageSize)
	}
	cappedPage, err := f.app.ListShippingQueue(dto.ShippingQueueQueryInput{View: "all", Page: 1, PageSize: 999})
	if err != nil {
		t.Fatalf("ListShippingQueue cap: %v", err)
	}
	if cappedPage.PageSize != 200 || cappedPage.Total != 3 {
		t.Fatalf("capped page size=%d total=%d", cappedPage.PageSize, cappedPage.Total)
	}

	allViews := []struct {
		view string
		id   string
	}{
		{"ready", ready.ID},
		{"shipped", shipped.ID},
	}
	for _, tc := range allViews {
		page, err := f.app.ListShippingQueue(dto.ShippingQueueQueryInput{
			View: tc.view, Page: 1, PageSize: 50,
		})
		if err != nil {
			t.Fatalf("ListShippingQueue %s: %v", tc.view, err)
		}
		if page.Total != 1 || len(page.Orders) != 1 || page.Orders[0].ID != tc.id {
			t.Fatalf("%s page: %+v", tc.view, page)
		}
		if page.Counts != wantCounts {
			t.Fatalf("%s counts changed: %+v", tc.view, page.Counts)
		}
	}
	readyPage, _ := f.app.ListShippingQueue(dto.ShippingQueueQueryInput{View: "ready", Page: 1, PageSize: 50})
	if readyPage.Orders[0].Shipment == nil || readyPage.Orders[0].Shipment.ResolvedAt == "" {
		t.Fatalf("ready page order missing shipment: %+v", readyPage.Orders[0])
	}

	allPage, err := f.app.ListShippingQueue(dto.ShippingQueueQueryInput{View: "all", Page: 1, PageSize: 50})
	if err != nil || allPage.Total != 3 || len(allPage.Orders) != 3 {
		t.Fatalf("all page: %+v, %v", allPage, err)
	}
	// Search matches tracking, order id and customer name; counts follow the query.
	tracked, err := f.app.ListShippingQueue(dto.ShippingQueueQueryInput{
		View: "all", Query: "trk-shipped-1", Page: 1, PageSize: 50,
	})
	if err != nil || tracked.Total != 1 || tracked.Orders[0].ID != shipped.ID {
		t.Fatalf("tracking search: %+v, %v", tracked, err)
	}
	if tracked.Counts != (dto.ShippingQueueCountsDTO{Shipped: 1, All: 1}) {
		t.Fatalf("tracking search counts: %+v", tracked.Counts)
	}
	byCustomer, err := f.app.ListShippingQueue(dto.ShippingQueueQueryInput{
		View: "needs", Query: "queue customer", Page: 1, PageSize: 50,
	})
	if err != nil || byCustomer.Total != 1 || byCustomer.Orders[0].ID != needs.ID {
		t.Fatalf("customer search: %+v, %v", byCustomer, err)
	}
	byOrderID, err := f.app.ListShippingQueue(dto.ShippingQueueQueryInput{
		View: "all", Query: strings.ToUpper(ready.ID[:8]), Page: 1, PageSize: 50,
	})
	if err != nil || byOrderID.Total != 1 || byOrderID.Orders[0].ID != ready.ID {
		t.Fatalf("order id search: %+v, %v", byOrderID, err)
	}

	// Deterministic paging and clamping when requesting beyond the last page.
	seen := map[string]bool{}
	for pageNum := 1; pageNum <= 3; pageNum++ {
		page, err := f.app.ListShippingQueue(dto.ShippingQueueQueryInput{
			View: "all", Page: pageNum, PageSize: 1,
		})
		if err != nil || page.Total != 3 || page.Page != pageNum || len(page.Orders) != 1 {
			t.Fatalf("page %d: %+v, %v", pageNum, page, err)
		}
		if seen[page.Orders[0].ID] {
			t.Fatalf("duplicate order across pages at page %d", pageNum)
		}
		seen[page.Orders[0].ID] = true
	}
	clamped, err := f.app.ListShippingQueue(dto.ShippingQueueQueryInput{
		View: "all", Page: 99, PageSize: 1,
	})
	if err != nil || clamped.Page != 3 || len(clamped.Orders) != 1 {
		t.Fatalf("clamped page: %+v, %v", clamped, err)
	}
	if _, err := f.app.ListShippingQueue(dto.ShippingQueueQueryInput{View: "bogus"}); err == nil ||
		!strings.HasPrefix(err.Error(), "__MERIDIEN_ERROR__") || !strings.Contains(err.Error(), "INVALID_ORDER") {
		t.Fatalf("invalid view error: %v", err)
	}

	// Settlement queue pagination/search/total and bulk settle binding.
	settlement, err := f.app.ListSettlementQueue(dto.SettlementQueueQueryInput{
		Query: "", Page: 1, PageSize: 10,
	})
	if err != nil {
		t.Fatalf("ListSettlementQueue: %v", err)
	}
	if settlement.Total != 1 || len(settlement.Orders) != 1 ||
		settlement.Orders[0].ID != delivered.ID || settlement.TotalCents != delivered.TotalCents {
		t.Fatalf("settlement queue: %+v", settlement)
	}
	byPhone, err := f.app.ListSettlementQueue(dto.SettlementQueueQueryInput{
		Query: "555 4444", Page: 1, PageSize: 10,
	})
	if err != nil || byPhone.Total != 1 || byPhone.TotalCents != delivered.TotalCents {
		t.Fatalf("settlement phone search: %+v, %v", byPhone, err)
	}
	bySettlementTracking, err := f.app.ListSettlementQueue(dto.SettlementQueueQueryInput{
		Query: "TRK-DELIVERED", Page: 1, PageSize: 10,
	})
	if err != nil || bySettlementTracking.Total != 1 {
		t.Fatalf("settlement tracking search: %+v, %v", bySettlementTracking, err)
	}
	noMatch, err := f.app.ListSettlementQueue(dto.SettlementQueueQueryInput{
		Query: "no-such-order", Page: 1, PageSize: 10,
	})
	if err != nil || noMatch.Total != 0 || len(noMatch.Orders) != 0 || noMatch.TotalCents != 0 {
		t.Fatalf("settlement empty search: %+v, %v", noMatch, err)
	}
	clampedSettlement, err := f.app.ListSettlementQueue(dto.SettlementQueueQueryInput{
		Query: "", Page: 5, PageSize: 10,
	})
	if err != nil || clampedSettlement.Page != 1 || clampedSettlement.PageSize != 10 {
		t.Fatalf("clamped settlement page: %+v, %v", clampedSettlement, err)
	}
	settled, err := f.app.SettleCODOrders([]string{delivered.ID})
	if err != nil || len(settled.Updated) != 1 || settled.Updated[0].PaymentStatus != "settled" || len(settled.Skipped) != 0 {
		t.Fatalf("SettleCODOrders: %+v, %v", settled, err)
	}
	afterSettle, err := f.app.ListSettlementQueue(dto.SettlementQueueQueryInput{Query: "", Page: 1, PageSize: 10})
	if err != nil || afterSettle.Total != 0 || afterSettle.TotalCents != 0 {
		t.Fatalf("settlement after settle: %+v, %v", afterSettle, err)
	}
}

func writeShippingReportCSV(t *testing.T, name, content string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), name)
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatalf("write report: %v", err)
	}
	return path
}

func writeShippingReportXLSX(t *testing.T, name string, rows [][]string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), name)
	var sheet strings.Builder
	sheet.WriteString(`<?xml version="1.0" encoding="UTF-8"?>`)
	sheet.WriteString(`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>`)
	for rowIndex, row := range rows {
		fmt.Fprintf(&sheet, `<row r="%d">`, rowIndex+1)
		for colIndex, value := range row {
			ref := fmt.Sprintf("%c%d", 'A'+colIndex, rowIndex+1)
			fmt.Fprintf(&sheet, `<c r="%s" t="inlineStr"><is><t>%s</t></is></c>`, ref, html.EscapeString(value))
		}
		sheet.WriteString(`</row>`)
	}
	sheet.WriteString(`</sheetData></worksheet>`)

	files := map[string]string{
		"xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
 xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
 <sheets><sheet name="Report" sheetId="1" r:id="rId1"/></sheets>
</workbook>`,
		"xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
 <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`,
		"xl/worksheets/sheet1.xml": sheet.String(),
	}
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for fileName, content := range files {
		w, err := zw.Create(fileName)
		if err != nil {
			t.Fatalf("create xlsx entry: %v", err)
		}
		if _, err := w.Write([]byte(content)); err != nil {
			t.Fatalf("write xlsx entry: %v", err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatalf("close xlsx: %v", err)
	}
	if err := os.WriteFile(path, buf.Bytes(), 0o600); err != nil {
		t.Fatalf("write xlsx: %v", err)
	}
	return path
}

func TestShippingReconciliationBindings(t *testing.T) {
	f := newShippingAppFixture(t)
	orderA := f.shippedOrder("TRK-REC-1")
	path := writeShippingReportCSV(t, "report.csv",
		"Order ID,Tracking,Carrier Status,Occurred At,Actual Carrier Cost,COD Collected,COD Settled,Note\n"+
			orderA.ID+",TRK-REC-1,delivered,2026-02-01,45.50,115.00,yes,handed over\n")

	inspection, err := f.app.InspectShippingReconciliation(path)
	if err != nil {
		t.Fatalf("InspectShippingReconciliation: %v", err)
	}
	if inspection.Format != "csv" || inspection.RowCount != 1 || len(inspection.Columns) != 8 ||
		inspection.SuggestedMapping.OrderIDColumn == nil || *inspection.SuggestedMapping.OrderIDColumn != 0 ||
		inspection.SuggestedMapping.CODSettledColumn == nil || *inspection.SuggestedMapping.CODSettledColumn != 6 {
		t.Fatalf("unexpected inspection: %+v", inspection)
	}
	if inspection.PreviouslyImported != nil {
		t.Fatalf("unexpected previous import: %+v", inspection.PreviouslyImported)
	}

	// Invalid paths and unsupported extensions surface the stable wire code.
	for _, bad := range []string{
		filepath.Join(t.TempDir(), "missing.csv"),
		writeShippingReportCSV(t, "notes.txt", "hello"),
		t.TempDir(),
	} {
		if _, err := f.app.InspectShippingReconciliation(bad); err == nil ||
			!strings.HasPrefix(err.Error(), "__MERIDIEN_ERROR__") || !strings.Contains(err.Error(), "INVALID_IMPORT") {
			t.Fatalf("InspectShippingReconciliation(%q) error: %v", bad, err)
		}
	}

	previewInput := dto.ShippingImportPreviewInput{
		FilePath: path,
		Mapping:  inspection.SuggestedMapping,
		Options:  dto.ShippingImportOptionsInput{ProviderCode: "bosta"},
	}
	preview, err := f.app.PreviewShippingReconciliation(previewInput)
	if err != nil {
		t.Fatalf("PreviewShippingReconciliation: %v", err)
	}
	if preview.Summary.Total != 1 || preview.Summary.Ready != 1 || preview.Summary.Errors != 0 ||
		preview.PreviewDigest == "" || len(preview.Rows) != 1 {
		t.Fatalf("unexpected preview: %+v", preview)
	}
	row := preview.Rows[0]
	if row.RowNumber != 2 || row.OrderID != orderA.ID || row.Before.Status != "shipped" ||
		row.After.Status != "delivered" || row.Before.PaymentStatus != "unpaid" ||
		row.After.PaymentStatus != "settled" || row.After.ActualCostCents == nil ||
		*row.After.ActualCostCents != 4550 {
		t.Fatalf("unexpected preview row: %+v", row)
	}
	// Preview does not mutate the order.
	unchanged, err := f.app.GetOrder(orderA.ID)
	if err != nil || unchanged.Status != "shipped" || unchanged.PaymentStatus != "unpaid" ||
		unchanged.Shipment == nil || unchanged.Shipment.ActualCostCents != nil {
		t.Fatalf("preview mutated order: %+v, %v", unchanged, err)
	}

	// Stale preview digest aborts the batch with the stable wire code.
	if _, err := f.app.ApplyShippingReconciliation(dto.ShippingImportApplyInput{
		FilePath:      path,
		Mapping:       inspection.SuggestedMapping,
		Options:       previewInput.Options,
		PreviewDigest: "stale-digest",
		SelectedRows:  []int{2},
	}); err == nil || !strings.HasPrefix(err.Error(), "__MERIDIEN_ERROR__") ||
		!strings.Contains(err.Error(), "IMPORT_PREVIEW_STALE") {
		t.Fatalf("stale apply error: %v", err)
	}
	afterStale, err := f.app.GetOrder(orderA.ID)
	if err != nil || afterStale.Status != "shipped" || afterStale.PaymentStatus != "unpaid" {
		t.Fatalf("stale apply mutated order: %+v, %v", afterStale, err)
	}

	result, err := f.app.ApplyShippingReconciliation(dto.ShippingImportApplyInput{
		FilePath:      path,
		Mapping:       inspection.SuggestedMapping,
		Options:       previewInput.Options,
		PreviewDigest: preview.PreviewDigest,
		SelectedRows:  []int{2},
	})
	if err != nil {
		t.Fatalf("ApplyShippingReconciliation: %v", err)
	}
	if result.BatchID == "" || result.Applied != 1 || result.Errors != 0 || result.Skipped != 0 ||
		len(result.Rows) != 1 || result.Rows[0].Outcome != "applied" {
		t.Fatalf("unexpected apply result: %+v", result)
	}
	applied, err := f.app.GetOrder(orderA.ID)
	if err != nil || applied.Status != "delivered" || applied.PaymentStatus != "settled" ||
		applied.Shipment == nil || applied.Shipment.ActualCostCents == nil ||
		*applied.Shipment.ActualCostCents != 4550 {
		t.Fatalf("order after apply: %+v, %v", applied, err)
	}
	deliveredEvents := 0
	for _, event := range applied.Shipment.Events {
		if event.Status == "delivered" {
			deliveredEvents++
			if event.Note != "handed over" {
				t.Fatalf("delivered event note = %q", event.Note)
			}
		}
	}
	if deliveredEvents != 1 {
		t.Fatalf("delivered events = %d: %+v", deliveredEvents, applied.Shipment.Events)
	}

	// Re-inspecting shows the prior import notice and re-previewing is idempotent.
	againInspection, err := f.app.InspectShippingReconciliation(path)
	if err != nil {
		t.Fatalf("InspectShippingReconciliation after apply: %v", err)
	}
	if againInspection.PreviouslyImported == nil || againInspection.PreviouslyImported.ID != result.BatchID ||
		againInspection.PreviouslyImported.AppliedCount != 1 {
		t.Fatalf("previous import notice: %+v", againInspection.PreviouslyImported)
	}
	againPreview, err := f.app.PreviewShippingReconciliation(previewInput)
	if err != nil || againPreview.Summary.Unchanged != 1 || againPreview.Summary.Ready != 0 ||
		againPreview.PreviouslyImported == nil {
		t.Fatalf("re-preview: %+v, %v", againPreview, err)
	}
	if _, err := f.app.ApplyShippingReconciliation(dto.ShippingImportApplyInput{
		FilePath:      path,
		Mapping:       inspection.SuggestedMapping,
		Options:       previewInput.Options,
		PreviewDigest: againPreview.PreviewDigest,
	}); err == nil || !strings.HasPrefix(err.Error(), "__MERIDIEN_ERROR__") ||
		!strings.Contains(err.Error(), "INVALID_IMPORT") {
		t.Fatalf("apply with no ready rows error: %v", err)
	}
	reloaded, err := f.app.GetOrder(orderA.ID)
	if err != nil || len(reloaded.Shipment.Events) != len(applied.Shipment.Events) {
		t.Fatalf("re-import appended events: %+v, %v", reloaded, err)
	}

	// A concurrent change after preview makes the digest stale and aborts.
	orderB := f.shippedOrder("TRK-REC-2")
	pathB := writeShippingReportCSV(t, "report-b.csv",
		"Order ID,Tracking,Carrier Status,Occurred At,Actual Carrier Cost,COD Collected,COD Settled,Note\n"+
			orderB.ID+",TRK-REC-2,delivered,2026-02-02,50.00,115.00,yes,\n")
	inspectionB, err := f.app.InspectShippingReconciliation(pathB)
	if err != nil {
		t.Fatalf("inspect B: %v", err)
	}
	previewB, err := f.app.PreviewShippingReconciliation(dto.ShippingImportPreviewInput{
		FilePath: pathB, Mapping: inspectionB.SuggestedMapping,
	})
	if err != nil || previewB.Summary.Ready != 1 {
		t.Fatalf("preview B: %+v, %v", previewB, err)
	}
	if _, err := f.app.UpdateOrderStatus(orderB.ID, "delivered"); err != nil {
		t.Fatalf("concurrent update B: %v", err)
	}
	if _, err := f.app.ApplyShippingReconciliation(dto.ShippingImportApplyInput{
		FilePath:      pathB,
		Mapping:       inspectionB.SuggestedMapping,
		PreviewDigest: previewB.PreviewDigest,
	}); err == nil || !strings.HasPrefix(err.Error(), "__MERIDIEN_ERROR__") ||
		!strings.Contains(err.Error(), "IMPORT_PREVIEW_STALE") {
		t.Fatalf("stale concurrent apply error: %v", err)
	}
	afterB, err := f.app.GetOrder(orderB.ID)
	if err != nil || afterB.PaymentStatus != "cod_collected" ||
		afterB.Shipment == nil || afterB.Shipment.ActualCostCents != nil {
		t.Fatalf("stale apply partially wrote order B: %+v, %v", afterB, err)
	}

	// XLSX reports flow through the same bindings.
	orderC := f.shippedOrder("TRK-REC-3")
	pathC := writeShippingReportXLSX(t, "report-c.xlsx", [][]string{
		{"Order ID", "Tracking Number", "Carrier Status", "Actual Carrier Cost", "COD Collected", "COD Settled"},
		{orderC.ID, "TRK-REC-3", "delivered", "30.00", "115.00", "yes"},
	})
	inspectionC, err := f.app.InspectShippingReconciliation(pathC)
	if err != nil {
		t.Fatalf("inspect xlsx: %v", err)
	}
	if inspectionC.Format != "xlsx" || inspectionC.RowCount != 1 ||
		inspectionC.SuggestedMapping.ActualCostColumn == nil || *inspectionC.SuggestedMapping.ActualCostColumn != 3 {
		t.Fatalf("unexpected xlsx inspection: %+v", inspectionC)
	}
	previewC, err := f.app.PreviewShippingReconciliation(dto.ShippingImportPreviewInput{
		FilePath: pathC, Mapping: inspectionC.SuggestedMapping,
	})
	if err != nil || previewC.Summary.Ready != 1 {
		t.Fatalf("preview xlsx: %+v, %v", previewC, err)
	}
	resultC, err := f.app.ApplyShippingReconciliation(dto.ShippingImportApplyInput{
		FilePath:      pathC,
		Mapping:       inspectionC.SuggestedMapping,
		PreviewDigest: previewC.PreviewDigest,
	})
	if err != nil || resultC.Applied != 1 || resultC.BatchID == "" {
		t.Fatalf("apply xlsx: %+v, %v", resultC, err)
	}
	afterC, err := f.app.GetOrder(orderC.ID)
	if err != nil || afterC.Status != "delivered" || afterC.PaymentStatus != "settled" ||
		afterC.Shipment == nil || afterC.Shipment.ActualCostCents == nil ||
		*afterC.Shipment.ActualCostCents != 3000 {
		t.Fatalf("order after xlsx apply: %+v, %v", afterC, err)
	}
}

func TestLocalizedReconciliationDialogLabels(t *testing.T) {
	enTitle, enCSV, enXLSX := localizedReconciliationLabels("en")
	if enTitle != "Select courier reconciliation report" || !strings.Contains(enCSV, "*.csv") || !strings.Contains(enXLSX, "*.xlsx") {
		t.Fatalf("unexpected English labels: %q %q %q", enTitle, enCSV, enXLSX)
	}
	arTitle, arCSV, arXLSX := localizedReconciliationLabels("ar")
	if arTitle != "اختيار تقرير تسوية الشحن" || !strings.Contains(arCSV, "*.csv") ||
		!strings.Contains(arXLSX, "*.xlsx") || strings.ContainsRune(arTitle, '\u064d') {
		t.Fatalf("unexpected Arabic labels: %q %q %q", arTitle, arCSV, arXLSX)
	}
}
