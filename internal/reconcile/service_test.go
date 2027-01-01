package reconcile_test

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/xml"
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/meridien-engine/meridien-desktop/internal/domain"
	"github.com/meridien-engine/meridien-desktop/internal/erp"
	"github.com/meridien-engine/meridien-desktop/internal/reconcile"
	"github.com/meridien-engine/meridien-desktop/internal/store"
)

type rFixture struct {
	st       *store.Store
	erp      *erp.Service
	orders   *store.OrderRepository
	products *store.ProductRepository
	svc      *reconcile.Service
}

func newRF(t *testing.T) *rFixture {
	t.Helper()
	st, err := store.Open(filepath.Join(t.TempDir(), "reconcile.sqlite"))
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })
	products := store.NewProductRepository(st)
	orders := store.NewOrderRepository(st)
	return &rFixture{
		st:       st,
		erp:      erp.NewService(products, orders),
		orders:   orders,
		products: products,
		svc:      reconcile.NewService(orders),
	}
}

func (f *rFixture) createProduct(t *testing.T, sku string, priceCents int64, stock int) domain.Product {
	t.Helper()
	p, err := f.erp.CreateProduct(context.Background(), &domain.Product{
		Name: "Product " + sku, IsActive: true,
		Variants: []domain.ProductVariant{{SKU: sku, PriceCents: priceCents, StockQty: stock, IsActive: true}},
	})
	if err != nil {
		t.Fatalf("create product: %v", err)
	}
	return *p
}

func (f *rFixture) stockOf(t *testing.T, productID string) int {
	t.Helper()
	p, err := f.products.GetByID(context.Background(), productID)
	if err != nil {
		t.Fatalf("get product: %v", err)
	}
	return p.StockQty
}

func (f *rFixture) place(t *testing.T, sku string, qty int, method, paymentStatus string) *domain.Order {
	t.Helper()
	order, err := f.erp.PlaceOrder(context.Background(), domain.PlaceOrderCommand{
		PaymentMethod: method,
		PaymentStatus: paymentStatus,
		Lines:         []domain.OrderLine{{SKU: sku, Quantity: qty}},
	})
	if err != nil {
		t.Fatalf("place order: %v", err)
	}
	return order
}

func (f *rFixture) resolve(t *testing.T, orderID, tracking string, actual *int64) *domain.Order {
	t.Helper()
	order, err := f.erp.ShipOrder(context.Background(), &domain.OrderShipment{
		OrderID:         orderID,
		ProviderCode:    "bosta",
		ProviderName:    "Bosta",
		RegionID:        "r1",
		RegionName:      "Cairo",
		ZoneID:          "z1",
		ZoneName:        "Nasr City",
		CostCents:       2500,
		TrackingNumber:  tracking,
		ActualCostCents: actual,
		Address:         domain.OrderAddress{Line1: "5 Nile Street"},
	})
	if err != nil {
		t.Fatalf("resolve shipment: %v", err)
	}
	return order
}

func (f *rFixture) setStatus(t *testing.T, orderID string, status domain.OrderStatus) *domain.Order {
	t.Helper()
	order, err := f.erp.UpdateOrderStatus(context.Background(), orderID, status)
	if err != nil {
		t.Fatalf("transition order %s to %s: %v", orderID, status, err)
	}
	return order
}

// shippedCOD creates a processing-resolvedCOD order and moves it to shipped.
func (f *rFixture) shippedCOD(t *testing.T, sku string, price int64, qty int, tracking string) (*domain.Order, domain.Product) {
	t.Helper()
	p := f.createProduct(t, sku, price, 10)
	order := f.place(t, sku, qty, domain.PaymentMethodCOD, domain.PaymentStatusUnpaid)
	f.setStatus(t, order.ID, domain.OrderStatusProcessing)
	f.resolve(t, order.ID, tracking, nil)
	return f.setStatus(t, order.ID, domain.OrderStatusShipped), p
}

func writeCSV(t *testing.T, content string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "report.csv")
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatalf("write csv: %v", err)
	}
	return path
}

func intPtr(v int) *int { return &v }

func fullRow(orderID, tracking, status, occurred, actual, codCollected, codSettled, note string) string {
	return strings.Join([]string{orderID, tracking, status, occurred, actual, codCollected, codSettled, note}, ",") + "\n"
}

var fullMapping = domain.ShippingImportMapping{
	OrderIDColumn:      intPtr(0),
	TrackingColumn:     intPtr(1),
	StatusColumn:       intPtr(2),
	OccurredAtColumn:   intPtr(3),
	ActualCostColumn:   intPtr(4),
	CODCollectedColumn: intPtr(5),
	CODSettledColumn:   intPtr(6),
	NoteColumn:         intPtr(7),
}

const fullHeader = "Order ID,Tracking,Status,Occurred At,Actual Carrier Cost,COD Collected,COD Settled,Note\n"

func (f *rFixture) preview(t *testing.T, path string, mapping domain.ShippingImportMapping, options domain.ShippingImportOptions) *domain.ShippingImportPreview {
	t.Helper()
	preview, err := f.svc.Preview(context.Background(), domain.ShippingImportPreviewCommand{
		FilePath: path, Mapping: mapping, Options: options,
	})
	if err != nil {
		t.Fatalf("preview: %v", err)
	}
	return preview
}

func (f *rFixture) apply(t *testing.T, path string, mapping domain.ShippingImportMapping, options domain.ShippingImportOptions, digest string, selected []int) *domain.ShippingImportApplyResult {
	t.Helper()
	result, err := f.svc.Apply(context.Background(), domain.ShippingImportApplyRequest{
		FilePath: path, Mapping: mapping, Options: options,
		PreviewDigest: digest, SelectedRows: selected,
	})
	if err != nil {
		t.Fatalf("apply: %v", err)
	}
	return result
}

func TestInspectFileSuggestsMappingAndReportsPreviousImport(t *testing.T) {
	f := newRF(t)
	order, _ := f.shippedCOD(t, "INSPECT-1", 5000, 1, "AWB-INS")
	path := writeCSV(t, "Order,Tracking Number,Carrier Status,Delivery Date,Actual Carrier Cost,COD Collected,COD Settled,Notes\n"+
		order.ID+",AWB-INS,delivered,2026-02-01,40.00,50.00,yes,delivered\n")

	inspection, err := f.svc.InspectFile(context.Background(), path)
	if err != nil {
		t.Fatalf("inspect: %v", err)
	}
	if inspection.Format != "csv" || inspection.FileName != "report.csv" || len(inspection.SHA256) != 64 {
		t.Fatalf("unexpected inspection metadata: %+v", inspection)
	}
	if inspection.RowCount != 1 || len(inspection.SampleRows) != 1 || len(inspection.Columns) != 8 {
		t.Fatalf("unexpected sample: %+v", inspection)
	}
	if inspection.PreviouslyImported != nil {
		t.Fatalf("expected no previous import, got %+v", inspection.PreviouslyImported)
	}
	m := inspection.SuggestedMapping
	if m.OrderIDColumn == nil || *m.OrderIDColumn != 0 ||
		m.TrackingColumn == nil || *m.TrackingColumn != 1 ||
		m.StatusColumn == nil || *m.StatusColumn != 2 ||
		m.OccurredAtColumn == nil || *m.OccurredAtColumn != 3 ||
		m.ActualCostColumn == nil || *m.ActualCostColumn != 4 ||
		m.CODCollectedColumn == nil || *m.CODCollectedColumn != 5 ||
		m.CODSettledColumn == nil || *m.CODSettledColumn != 6 ||
		m.NoteColumn == nil || *m.NoteColumn != 7 {
		t.Fatalf("unexpected suggested mapping: %+v", m)
	}

	preview := f.preview(t, path, m, domain.ShippingImportOptions{})
	if preview.Summary.Ready != 1 || len(preview.Rows) != 1 {
		t.Fatalf("unexpected preview: %+v", preview)
	}
	f.apply(t, path, m, domain.ShippingImportOptions{}, preview.PreviewDigest, nil)

	again, err := f.svc.InspectFile(context.Background(), path)
	if err != nil {
		t.Fatalf("inspect again: %v", err)
	}
	if again.PreviouslyImported == nil || again.PreviouslyImported.AppliedCount != 1 {
		t.Fatalf("expected previous import notice, got %+v", again.PreviouslyImported)
	}
}

func TestInspectAndPreviewRejectInvalidPaths(t *testing.T) {
	f := newRF(t)
	ctx := context.Background()
	if _, err := f.svc.InspectFile(ctx, ""); !errors.Is(err, domain.ErrInvalidImport) {
		t.Fatalf("empty path: %v", err)
	}
	if _, err := f.svc.InspectFile(ctx, filepath.Join(t.TempDir(), "missing.csv")); !errors.Is(err, domain.ErrInvalidImport) {
		t.Fatalf("missing file: %v", err)
	}
	txt := filepath.Join(t.TempDir(), "notes.txt")
	if err := os.WriteFile(txt, []byte("hello"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.InspectFile(ctx, txt); !errors.Is(err, domain.ErrInvalidImport) || !strings.Contains(err.Error(), "unsupported file type") {
		t.Fatalf("unsupported extension: %v", err)
	}
	if _, err := f.svc.InspectFile(ctx, t.TempDir()); !errors.Is(err, domain.ErrInvalidImport) || !strings.Contains(err.Error(), "folder") {
		t.Fatalf("directory: %v", err)
	}
	empty := writeCSV(t, "Order ID,Status\n")
	if _, err := f.svc.InspectFile(ctx, empty); !errors.Is(err, domain.ErrInvalidImport) {
		t.Fatalf("empty data: %v", err)
	}
}

func TestPreviewApplyDeliveredSettlesAndReimportIsIdempotent(t *testing.T) {
	ctx := context.Background()
	f := newRF(t)
	order, _ := f.shippedCOD(t, "DELIVER-1", 5000, 2, "AWB-DEL")
	path := writeCSV(t, fullHeader+fullRow(order.ID, "AWB-DEL", "delivered", "2026-02-01", "45.50", "100.00", "yes", "handed over"))
	options := domain.ShippingImportOptions{ProviderCode: "bosta"}

	preview := f.preview(t, path, fullMapping, options)
	if preview.Summary.Ready != 1 || preview.Summary.Errors != 0 || preview.Summary.Unchanged != 0 {
		t.Fatalf("summary = %+v", preview.Summary)
	}
	row := preview.Rows[0]
	if row.Outcome != domain.ImportOutcomeReady || row.OrderID != order.ID {
		t.Fatalf("row = %+v", row)
	}
	if row.Before.Status != "shipped" || row.After.Status != "delivered" ||
		row.Before.PaymentStatus != "unpaid" || row.After.PaymentStatus != "settled" ||
		row.After.TrackingNumber != "AWB-DEL" || row.After.ActualCostCents == nil || *row.After.ActualCostCents != 4550 {
		t.Fatalf("unexpected diff: %+v", row)
	}
	for _, action := range []string{"set_actual_cost", "mark_delivered", "collect_cod", "settle_cod"} {
		if !containsString(row.Actions, action) {
			t.Fatalf("actions %v missing %s", row.Actions, action)
		}
	}
	// Preview performs no writes.
	unchangedOrder, _ := f.orders.GetByID(ctx, order.ID)
	if unchangedOrder.Status != domain.OrderStatusShipped || unchangedOrder.PaymentStatus != domain.PaymentStatusUnpaid || unchangedOrder.Shipment.ActualCostCents != nil {
		t.Fatalf("preview mutated order: %+v", unchangedOrder)
	}

	result := f.apply(t, path, fullMapping, options, preview.PreviewDigest, nil)
	if result.Applied != 1 || result.Errors != 0 || result.Skipped != 0 || result.BatchID == "" {
		t.Fatalf("unexpected result: %+v", result)
	}
	updated, err := f.orders.GetByID(ctx, order.ID)
	if err != nil {
		t.Fatalf("reload order: %v", err)
	}
	if updated.Status != domain.OrderStatusDelivered || updated.PaymentStatus != domain.PaymentStatusSettled {
		t.Fatalf("order state after apply: status=%s payment=%s", updated.Status, updated.PaymentStatus)
	}
	if updated.Shipment.ActualCostCents == nil || *updated.Shipment.ActualCostCents != 4550 {
		t.Fatalf("actual cost = %v", updated.Shipment.ActualCostCents)
	}
	var deliveredEvents int
	for _, event := range updated.Shipment.Events {
		if event.Status == domain.ShipmentEventDelivered {
			deliveredEvents++
			if event.Source != "courier_import" || event.SourceRef != result.BatchID+":2" || event.Note != "handed over" {
				t.Fatalf("unexpected delivered event metadata: %+v", event)
			}
			if !event.CreatedAt.Equal(mustDate(t, "2026-02-01T00:00:00Z")) {
				t.Fatalf("delivered event timestamp = %s", event.CreatedAt)
			}
		}
	}
	if deliveredEvents != 1 {
		t.Fatalf("delivered events = %d, want 1: %+v", deliveredEvents, updated.Shipment.Events)
	}
	if !updated.PaymentUpdatedAt.Equal(mustDate(t, "2026-02-01T00:00:00Z")) {
		t.Fatalf("payment updated at = %s", updated.PaymentUpdatedAt)
	}

	// Re-importing the same file is a no-op and emits no duplicate events.
	again := f.preview(t, path, fullMapping, options)
	if again.Summary.Unchanged != 1 || again.Summary.Ready != 0 {
		t.Fatalf("re-import summary = %+v rows=%+v", again.Summary, again.Rows)
	}
	if _, err := f.svc.Apply(ctx, domain.ShippingImportApplyRequest{
		FilePath: path, Mapping: fullMapping, Options: options, PreviewDigest: again.PreviewDigest,
	}); !errors.Is(err, domain.ErrInvalidImport) {
		t.Fatalf("apply with no ready rows should fail, got %v", err)
	}
	reloaded, _ := f.orders.GetByID(ctx, order.ID)
	if len(reloaded.Shipment.Events) != len(updated.Shipment.Events) {
		t.Fatalf("re-import appended events: %+v", reloaded.Shipment.Events)
	}
}

func TestReturnedImportRestoresStockOnceAndRefunds(t *testing.T) {
	ctx := context.Background()
	f := newRF(t)
	order, product := f.shippedCOD(t, "RETURN-1", 3000, 2, "AWB-RET")
	f.setStatus(t, order.ID, domain.OrderStatusDelivered)
	if f.stockOf(t, product.ID) != 8 {
		t.Fatalf("stock before return = %d, want 8", f.stockOf(t, product.ID))
	}
	path := writeCSV(t, fullHeader+fullRow(order.ID, "AWB-RET", "returned", "2026-02-03", "", "", "", ""))
	preview := f.preview(t, path, fullMapping, domain.ShippingImportOptions{})
	if preview.Summary.Ready != 1 || preview.Rows[0].After.Status != "returned" || preview.Rows[0].After.PaymentStatus != "refunded" {
		t.Fatalf("unexpected return preview: %+v", preview.Rows)
	}
	f.apply(t, path, fullMapping, domain.ShippingImportOptions{}, preview.PreviewDigest, nil)

	updated, _ := f.orders.GetByID(ctx, order.ID)
	if updated.Status != domain.OrderStatusReturned || updated.PaymentStatus != domain.PaymentStatusRefunded {
		t.Fatalf("order after return: %+v", updated)
	}
	if f.stockOf(t, product.ID) != 10 {
		t.Fatalf("stock after return = %d, want 10", f.stockOf(t, product.ID))
	}
	again := f.preview(t, path, fullMapping, domain.ShippingImportOptions{})
	if again.Summary.Unchanged != 1 || again.Summary.Ready != 0 {
		t.Fatalf("return re-import = %+v", again.Rows)
	}
	// An already returned order cannot accept progress events.
	conflictPath := writeCSV(t, fullHeader+fullRow(order.ID, "AWB-RET", "in_transit", "", "", "", "", ""))
	conflict := f.preview(t, conflictPath, fullMapping, domain.ShippingImportOptions{})
	if conflict.Rows[0].ErrorCode != "conflicting_terminal_state" {
		t.Fatalf("expected conflicting_terminal_state, got %+v", conflict.Rows[0])
	}
	reloaded, _ := f.orders.GetByID(ctx, order.ID)
	if f.stockOf(t, product.ID) != 10 || len(reloaded.Shipment.Events) != len(updated.Shipment.Events) {
		t.Fatalf("return re-import mutated stock/events")
	}
}

func TestEventOnlyUpdatesAppendIdempotently(t *testing.T) {
	ctx := context.Background()
	f := newRF(t)
	order, _ := f.shippedCOD(t, "EVENT-1", 2500, 1, "AWB-EV")
	path := writeCSV(t, fullHeader+fullRow(order.ID, "AWB-EV", "in_transit", "2027-06-01", "", "", "", "hub scan"))
	preview := f.preview(t, path, fullMapping, domain.ShippingImportOptions{})
	if preview.Summary.Ready != 1 || preview.Rows[0].After.Status != "shipped" || preview.Rows[0].After.EventStatus != "in_transit" {
		t.Fatalf("unexpected event preview: %+v", preview.Rows)
	}
	result := f.apply(t, path, fullMapping, domain.ShippingImportOptions{}, preview.PreviewDigest, nil)
	updated, _ := f.orders.GetByID(ctx, order.ID)
	if updated.Status != domain.OrderStatusShipped {
		t.Fatalf("event-only import changed status to %s", updated.Status)
	}
	if len(updated.Shipment.Events) != 3 {
		t.Fatalf("events after import: %+v", updated.Shipment.Events)
	}
	var importedEvent *domain.ShipmentEvent
	for i := range updated.Shipment.Events {
		if updated.Shipment.Events[i].Status == "in_transit" {
			importedEvent = &updated.Shipment.Events[i]
		}
	}
	if importedEvent == nil || importedEvent.SourceRef != result.BatchID+":2" || importedEvent.Note != "hub scan" {
		t.Fatalf("imported event metadata: %+v", updated.Shipment.Events)
	}
	// Same timestamp suppresses duplicate events.
	again := f.preview(t, path, fullMapping, domain.ShippingImportOptions{})
	if again.Summary.Unchanged != 1 {
		t.Fatalf("same timestamp should be unchanged: %+v", again.Rows)
	}
	// Same status without a timestamp is also suppressed when latest.
	noDate := writeCSV(t, fullHeader+fullRow(order.ID, "AWB-EV", "in_transit", "", "", "", "", "again"))
	if p := f.preview(t, noDate, fullMapping, domain.ShippingImportOptions{}); p.Summary.Unchanged != 1 {
		t.Fatalf("latest same status should be unchanged: %+v", p.Rows)
	}
	// A later different status appends.
	next := writeCSV(t, fullHeader+fullRow(order.ID, "AWB-EV", "out_for_delivery", "2027-07-01", "", "", "", "out"))
	nextPreview := f.preview(t, next, fullMapping, domain.ShippingImportOptions{})
	if nextPreview.Summary.Ready != 1 {
		t.Fatalf("next event should be ready: %+v", nextPreview.Rows)
	}
	f.apply(t, next, fullMapping, domain.ShippingImportOptions{}, nextPreview.PreviewDigest, nil)
	final, _ := f.orders.GetByID(ctx, order.ID)
	foundOut := false
	for _, event := range final.Shipment.Events {
		if event.Status == "out_for_delivery" {
			foundOut = true
		}
	}
	if len(final.Shipment.Events) != 4 || !foundOut {
		t.Fatalf("expected out_for_delivery event, got %+v", final.Shipment.Events)
	}
}

func TestPreviewRowValidationAndLifecycleMatrix(t *testing.T) {
	ctx := context.Background()
	f := newRF(t)
	mismatchA, _ := f.shippedCOD(t, "MATRIX-A", 5000, 1, "AWB-A")
	mismatchB, _ := f.shippedCOD(t, "MATRIX-B", 5000, 1, "AWB-B")
	dateOrder, _ := f.shippedCOD(t, "MATRIX-DATE", 5000, 1, "AWB-DATE")
	moneyOrder, _ := f.shippedCOD(t, "MATRIX-MONEY", 5000, 1, "AWB-MONEY")
	statusOrder, _ := f.shippedCOD(t, "MATRIX-STATUS", 5000, 1, "AWB-STATUS")
	conflictC, _ := f.shippedCOD(t, "MATRIX-C", 5000, 1, "AWB-C")
	dupB, _ := f.shippedCOD(t, "MATRIX-DUPB", 5000, 1, "AWB-DUPB")
	noDeliver, _ := f.shippedCOD(t, "MATRIX-NODELIVER", 5000, 1, "AWB-NODELIVER")
	deliveredWrong, _ := f.shippedCOD(t, "MATRIX-DELIV", 4000, 1, "AWB-DLVD")
	f.setStatus(t, deliveredWrong.ID, domain.OrderStatusDelivered)
	deliveredNoop, _ := f.shippedCOD(t, "MATRIX-NOOP", 4000, 1, "AWB-NOOP")
	f.setStatus(t, deliveredNoop.ID, domain.OrderStatusDelivered)

	// Two orders sharing one tracking number make the tracking ambiguous.
	f.createProduct(t, "MATRIX-DUP1", 1000, 5)
	ambiguous1 := f.place(t, "MATRIX-DUP1", 1, domain.PaymentMethodCOD, domain.PaymentStatusUnpaid)
	f.setStatus(t, ambiguous1.ID, domain.OrderStatusProcessing)
	f.resolve(t, ambiguous1.ID, "AWB-DUP", nil)
	f.setStatus(t, ambiguous1.ID, domain.OrderStatusShipped)
	ambiguous2 := f.place(t, "MATRIX-DUP1", 1, domain.PaymentMethodCOD, domain.PaymentStatusUnpaid)
	f.setStatus(t, ambiguous2.ID, domain.OrderStatusProcessing)
	f.resolve(t, ambiguous2.ID, "AWB-DUP", nil)
	f.setStatus(t, ambiguous2.ID, domain.OrderStatusShipped)

	// Processing resolved order cannot jump straight to delivered.
	f.createProduct(t, "MATRIX-JUMP", 2000, 5)
	jump := f.place(t, "MATRIX-JUMP", 1, domain.PaymentMethodCOD, domain.PaymentStatusUnpaid)
	f.setStatus(t, jump.ID, domain.OrderStatusProcessing)
	f.resolve(t, jump.ID, "AWB-JUMP", nil)
	// Unresolved processing order.
	f.createProduct(t, "MATRIX-UNRES", 2000, 5)
	unresolved := f.place(t, "MATRIX-UNRES", 1, domain.PaymentMethodCOD, domain.PaymentStatusUnpaid)
	// Non-COD order.
	f.createProduct(t, "MATRIX-CASH", 2000, 5)
	cash := f.place(t, "MATRIX-CASH", 1, domain.PaymentMethodCash, domain.PaymentStatusPaid)
	f.setStatus(t, cash.ID, domain.OrderStatusProcessing)
	f.resolve(t, cash.ID, "AWB-CASH", nil)
	cash = f.setStatus(t, cash.ID, domain.OrderStatusShipped)

	rows := []string{
		fullRow("missing-order", "", "delivered", "", "", "", "", ""),                              // 2 order_not_found
		fullRow("", "AWB-NONE", "in_transit", "", "", "", "", ""),                                  // 3 tracking_not_found
		fullRow(mismatchA.ID, mismatchB.Shipment.TrackingNumber, "in_transit", "", "", "", "", ""), // 4 order_tracking_mismatch
		fullRow("", "AWB-DUP", "in_transit", "", "", "", "", ""),                                   // 5 ambiguous_tracking
		fullRow(dateOrder.ID, "AWB-DATE", "delivered", "not-a-date", "", "", "", ""),               // 6 invalid_date
		fullRow(moneyOrder.ID, "AWB-MONEY", "in_transit", "", "-5", "", "", ""),                    // 7 invalid_money
		fullRow(statusOrder.ID, "AWB-STATUS", "teleported", "", "", "", "", ""),                    // 8 invalid_status
		fullRow(jump.ID, "AWB-JUMP", "delivered", "", "", "", "", ""),                              // 9 status_not_allowed
		fullRow(unresolved.ID, "", "in_transit", "", "", "", "", ""),                               // 10 shipment_not_resolved
		fullRow(cash.ID, "AWB-CASH", "delivered", "", "", "20.00", "yes", ""),                      // 11 not_cod_order
		fullRow(deliveredWrong.ID, "AWB-DLVD", "delivered", "", "", "10.00", "yes", ""),            // 12 cod_amount_mismatch
		fullRow(deliveredNoop.ID, "AWB-NOOP", "delivered", "", "", "40.00", "no", ""),              // 13 unchanged
		fullRow(noDeliver.ID, "AWB-NODELIVER", "", "", "", "", "yes", ""),                          // 14 cod_not_delivered
		fullRow(conflictC.ID, "AWB-C", "in_transit", "2026-02-02", "", "", "yes", ""),              // 15 duplicate_order_conflict
		fullRow(conflictC.ID, "AWB-C", "out_for_delivery", "", "", "", "no", ""),                   // 16 duplicate_order_conflict
		fullRow(dupB.ID, "AWB-DUPB", "in_transit", "", "", "", "", "same"),                         // 17 ready
		fullRow(dupB.ID, "AWB-DUPB", "in_transit", "", "", "", "", "same"),                         // 18 duplicate_row
	}
	path := writeCSV(t, fullHeader+strings.Join(rows, ""))
	preview := f.preview(t, path, fullMapping, domain.ShippingImportOptions{})
	if len(preview.Rows) != len(rows) {
		t.Fatalf("rows = %d, want %d", len(preview.Rows), len(rows))
	}
	wantOutcome := map[int]string{
		2:  "order_not_found",
		3:  "tracking_not_found",
		4:  "order_tracking_mismatch",
		5:  "ambiguous_tracking",
		6:  "invalid_date",
		7:  "invalid_money",
		8:  "invalid_status",
		9:  "status_not_allowed",
		10: "shipment_not_resolved",
		11: "not_cod_order",
		12: "cod_amount_mismatch",
		13: "unchanged",
		14: "cod_not_delivered",
		15: "duplicate_order_conflict",
		16: "duplicate_order_conflict",
		17: "ready",
		18: "duplicate_row",
	}
	for _, row := range preview.Rows {
		if want, ok := wantOutcome[row.RowNumber]; ok {
			if want == "unchanged" || want == "ready" {
				if row.Outcome != want {
					t.Errorf("row %d outcome = %s (%s), want %s", row.RowNumber, row.Outcome, row.ErrorCode, want)
				}
			} else if row.Outcome != domain.ImportOutcomeError || row.ErrorCode != want {
				t.Errorf("row %d = %s/%s (%s), want error/%s", row.RowNumber, row.Outcome, row.ErrorCode, row.Detail, want)
			}
		}
	}
	if preview.Summary.Total != len(rows) || preview.Summary.Ready != 1 || preview.Summary.Unchanged != 1 || preview.Summary.Errors != len(rows)-2 {
		t.Fatalf("summary = %+v", preview.Summary)
	}
	// Preview never mutates anything.
	reloadedA, _ := f.orders.GetByID(ctx, mismatchA.ID)
	if reloadedA.Status != domain.OrderStatusShipped {
		t.Fatalf("preview mutated order A: %s", reloadedA.Status)
	}
}

func TestDuplicateExactAndSelectionSubset(t *testing.T) {
	ctx := context.Background()
	f := newRF(t)
	order1, _ := f.shippedCOD(t, "SEL-1", 3000, 1, "AWB-S1")
	order2, _ := f.shippedCOD(t, "SEL-2", 3000, 1, "AWB-S2")
	path := writeCSV(t, fullHeader+
		fullRow(order1.ID, "AWB-S1", "delivered", "", "", "30.00", "yes", "first")+
		fullRow(order2.ID, "AWB-S2", "delivered", "", "", "30.00", "yes", "second"))
	preview := f.preview(t, path, fullMapping, domain.ShippingImportOptions{})
	if preview.Summary.Ready != 2 {
		t.Fatalf("expected 2 ready rows, got %+v", preview.Rows)
	}
	result := f.apply(t, path, fullMapping, domain.ShippingImportOptions{}, preview.PreviewDigest, []int{2})
	if result.Applied != 1 || result.Skipped != 1 || result.Unchanged != 0 || result.Errors != 0 {
		t.Fatalf("selection result = %+v", result)
	}
	one, _ := f.orders.GetByID(ctx, order1.ID)
	two, _ := f.orders.GetByID(ctx, order2.ID)
	if one.Status != domain.OrderStatusDelivered || one.PaymentStatus != domain.PaymentStatusSettled {
		t.Fatalf("selected order not applied: %+v", one)
	}
	if two.Status != domain.OrderStatusShipped || two.PaymentStatus != domain.PaymentStatusUnpaid {
		t.Fatalf("unselected order mutated: %+v", two)
	}

	// Fresh preview now shows row 2 unchanged and row 3 ready.
	fresh := f.preview(t, path, fullMapping, domain.ShippingImportOptions{})
	if fresh.Summary.Unchanged != 1 || fresh.Summary.Ready != 1 {
		t.Fatalf("fresh summary = %+v", fresh.Summary)
	}
	if _, err := f.svc.Apply(ctx, domain.ShippingImportApplyRequest{
		FilePath: path, Mapping: fullMapping, Options: domain.ShippingImportOptions{},
		PreviewDigest: fresh.PreviewDigest, SelectedRows: []int{99},
	}); !errors.Is(err, domain.ErrInvalidImport) {
		t.Fatalf("unknown selection row: %v", err)
	}
	if _, err := f.svc.Apply(ctx, domain.ShippingImportApplyRequest{
		FilePath: path, Mapping: fullMapping, Options: domain.ShippingImportOptions{},
		PreviewDigest: fresh.PreviewDigest, SelectedRows: []int{2},
	}); !errors.Is(err, domain.ErrInvalidImport) {
		t.Fatalf("selecting an unchanged row should fail: %v", err)
	}
	f.apply(t, path, fullMapping, domain.ShippingImportOptions{}, fresh.PreviewDigest, nil)
	reloadedTwo, _ := f.orders.GetByID(ctx, order2.ID)
	if reloadedTwo.Status != domain.OrderStatusDelivered {
		t.Fatalf("second apply did not deliver order 2: %+v", reloadedTwo)
	}

	// Exact duplicates: later duplicate row rejected, first still ready.
	order3, _ := f.shippedCOD(t, "SEL-3", 3000, 1, "AWB-S3")
	dupCSV := writeCSV(t, fullHeader+strings.Repeat(fullRow(order3.ID, "AWB-S3", "in_transit", "", "", "", "", "same"), 2))
	dupPreview := f.preview(t, dupCSV, fullMapping, domain.ShippingImportOptions{})
	if dupPreview.Rows[0].Outcome != domain.ImportOutcomeReady || dupPreview.Rows[1].ErrorCode != "duplicate_row" {
		t.Fatalf("duplicate preview rows: %+v", dupPreview.Rows)
	}
}

func TestStalePreviewDigestAbortsWithoutWrites(t *testing.T) {
	ctx := context.Background()
	f := newRF(t)
	order, _ := f.shippedCOD(t, "STALE-1", 5000, 1, "AWB-ST")
	path := writeCSV(t, fullHeader+fullRow(order.ID, "AWB-ST", "delivered", "2026-02-01", "45.00", "50.00", "yes", ""))
	preview := f.preview(t, path, fullMapping, domain.ShippingImportOptions{})

	// Change the order after previewing.
	if _, err := f.erp.UpdateOrderStatus(ctx, order.ID, domain.OrderStatusDelivered); err != nil {
		t.Fatalf("concurrent transition: %v", err)
	}
	_, err := f.svc.Apply(ctx, domain.ShippingImportApplyRequest{
		FilePath: path, Mapping: fullMapping, Options: domain.ShippingImportOptions{},
		PreviewDigest: preview.PreviewDigest,
	})
	if !errors.Is(err, domain.ErrImportPreviewStale) {
		t.Fatalf("expected ErrImportPreviewStale, got %v", err)
	}
	reloaded, _ := f.orders.GetByID(ctx, order.ID)
	if reloaded.PaymentStatus != domain.PaymentStatusCODCollected || reloaded.Shipment.ActualCostCents != nil {
		t.Fatalf("stale apply partially mutated order: %+v", reloaded)
	}
	if batch, err := f.orders.LatestImportByHash(ctx, preview.SHA256); err != nil || batch != nil {
		t.Fatalf("stale apply recorded batch: %+v, %v", batch, err)
	}
}

func TestStoreApplyIsAtomicOnRowStaleness(t *testing.T) {
	ctx := context.Background()
	f := newRF(t)
	order1, _ := f.shippedCOD(t, "ATOM-1", 5000, 1, "AWB-AT1")
	order2, _ := f.shippedCOD(t, "ATOM-2", 5000, 1, "AWB-AT2")
	path := writeCSV(t, fullHeader+
		fullRow(order1.ID, "AWB-AT1", "delivered", "", "", "50.00", "yes", "")+
		fullRow(order2.ID, "AWB-AT2", "delivered", "", "", "50.00", "yes", ""))
	preview := f.preview(t, path, fullMapping, domain.ShippingImportOptions{})
	rows := make([]domain.ShippingImportApplyRow, 0, len(preview.Rows))
	for _, row := range preview.Rows {
		rows = append(rows, domain.ShippingImportApplyRow{ShippingImportRow: row, Selected: true})
	}
	// Corrupt the second row's expected before-state to simulate a stale row
	// slipping past selection-time validation.
	rows[1].Before.Status = "processing"
	_, err := f.orders.ApplyShippingImport(ctx, domain.ShippingImportApplyBatch{
		FileName: "report.csv", Format: "csv", FileSHA256: preview.SHA256,
		MappingJSON: "{}", OptionsJSON: "{}", Rows: rows,
	})
	if !errors.Is(err, domain.ErrImportPreviewStale) {
		t.Fatalf("expected ErrImportPreviewStale, got %v", err)
	}
	one, _ := f.orders.GetByID(ctx, order1.ID)
	two, _ := f.orders.GetByID(ctx, order2.ID)
	if one.Status != domain.OrderStatusShipped || two.Status != domain.OrderStatusShipped {
		t.Fatalf("atomic rollback failed: order1=%s order2=%s", one.Status, two.Status)
	}
	if batch, err := f.orders.LatestImportByHash(ctx, preview.SHA256); err != nil || batch != nil {
		t.Fatalf("rolled back batch still recorded: %+v, %v", batch, err)
	}
}

func TestProviderFilterAndMappingValidation(t *testing.T) {
	f := newRF(t)
	order, _ := f.shippedCOD(t, "PROV-1", 3000, 1, "AWB-PR")
	path := writeCSV(t, fullHeader+fullRow(order.ID, "AWB-PR", "in_transit", "", "", "", "", ""))
	wrong := f.preview(t, path, fullMapping, domain.ShippingImportOptions{ProviderCode: "aramex"})
	if wrong.Rows[0].ErrorCode != "provider_mismatch" {
		t.Fatalf("expected provider_mismatch, got %+v", wrong.Rows[0])
	}
	ctx := context.Background()
	if _, err := f.svc.Preview(ctx, domain.ShippingImportPreviewCommand{
		FilePath: path, Mapping: domain.ShippingImportMapping{StatusColumn: intPtr(2)},
	}); !errors.Is(err, domain.ErrInvalidImport) || !strings.Contains(err.Error(), "order id or tracking") {
		t.Fatalf("missing key mapping: %v", err)
	}
	if _, err := f.svc.Preview(ctx, domain.ShippingImportPreviewCommand{
		FilePath: path, Mapping: domain.ShippingImportMapping{OrderIDColumn: intPtr(0)},
	}); !errors.Is(err, domain.ErrInvalidImport) || !strings.Contains(err.Error(), "update column") {
		t.Fatalf("missing update mapping: %v", err)
	}
	if _, err := f.svc.Preview(ctx, domain.ShippingImportPreviewCommand{
		FilePath: path, Mapping: domain.ShippingImportMapping{OrderIDColumn: intPtr(0), NoteColumn: intPtr(0)},
	}); !errors.Is(err, domain.ErrInvalidImport) || !strings.Contains(err.Error(), "both") {
		t.Fatalf("duplicate column mapping: %v", err)
	}
	if _, err := f.svc.Preview(ctx, domain.ShippingImportPreviewCommand{
		FilePath: path, Mapping: domain.ShippingImportMapping{OrderIDColumn: intPtr(99), StatusColumn: intPtr(2)},
	}); !errors.Is(err, domain.ErrInvalidImport) || !strings.Contains(err.Error(), "invalid column") {
		t.Fatalf("out of range mapping: %v", err)
	}
}

func TestSearchByTrackingAndOrderIDCaseInsensitive(t *testing.T) {
	f := newRF(t)
	order, _ := f.shippedCOD(t, "CASE-1", 3000, 1, "AWB-CASE")
	path := writeCSV(t, "Tracking,Status,Note\nawb-case,in_transit,by tracking\n")
	mapping := domain.ShippingImportMapping{TrackingColumn: intPtr(0), StatusColumn: intPtr(1), NoteColumn: intPtr(2)}
	preview := f.preview(t, path, mapping, domain.ShippingImportOptions{})
	if preview.Rows[0].OrderID != order.ID || preview.Rows[0].Outcome != domain.ImportOutcomeReady {
		t.Fatalf("tracking match failed: %+v", preview.Rows[0])
	}
	upper := strings.ToUpper(order.ID)
	path2 := writeCSV(t, "Order ID,Status\n#"+upper+",in_transit\n")
	mapping2 := domain.ShippingImportMapping{OrderIDColumn: intPtr(0), StatusColumn: intPtr(1)}
	preview2 := f.preview(t, path2, mapping2, domain.ShippingImportOptions{})
	if preview2.Rows[0].OrderID != order.ID || preview2.Rows[0].Outcome != domain.ImportOutcomeReady {
		t.Fatalf("order id match failed: %+v", preview2.Rows[0])
	}
}

func TestXLSXInspectPreviewApply(t *testing.T) {
	f := newRF(t)
	order, _ := f.shippedCOD(t, "XLSX-1", 4000, 1, "AWB-XLSX")
	path := filepath.Join(t.TempDir(), "report.xlsx")
	writeTestXLSX(t, path, [][]string{
		{"Order ID", "Tracking Number", "Carrier Status", "Actual Carrier Cost", "Note"},
		{order.ID, "AWB-XLSX", "delivered", "33.25", "xlsx delivery"},
	})
	inspection, err := f.svc.InspectFile(context.Background(), path)
	if err != nil {
		t.Fatalf("inspect xlsx: %v", err)
	}
	if inspection.Format != "xlsx" || inspection.RowCount != 1 {
		t.Fatalf("unexpected xlsx inspection: %+v", inspection)
	}
	preview := f.preview(t, path, inspection.SuggestedMapping, domain.ShippingImportOptions{})
	if preview.Summary.Ready != 1 || preview.Rows[0].After.ActualCostCents == nil || *preview.Rows[0].After.ActualCostCents != 3325 {
		t.Fatalf("xlsx preview: %+v", preview.Rows)
	}
	f.apply(t, path, inspection.SuggestedMapping, domain.ShippingImportOptions{}, preview.PreviewDigest, nil)
	updated, _ := f.orders.GetByID(context.Background(), order.ID)
	if updated.Status != domain.OrderStatusDelivered || updated.PaymentStatus != domain.PaymentStatusCODCollected {
		t.Fatalf("xlsx apply result: %+v", updated)
	}
}

func containsString(values []string, want string) bool {
	for _, value := range values {
		if value == want {
			return true
		}
	}
	return false
}

func mustDate(t *testing.T, value string) time.Time {
	t.Helper()
	tm, err := time.Parse(time.RFC3339, value)
	if err != nil {
		t.Fatalf("parse time: %v", err)
	}
	return tm
}

func writeTestXLSX(t *testing.T, dest string, rows [][]string) {
	t.Helper()
	var sheet strings.Builder
	sheet.WriteString(`<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>`)
	for r, row := range rows {
		sheet.WriteString(`<row r="`)
		sheet.WriteString(strconv.Itoa(r + 1))
		sheet.WriteString(`">`)
		for c, value := range row {
			ref := string(rune('A'+c)) + strconv.Itoa(r+1)
			sheet.WriteString(`<c r="` + ref + `" t="inlineStr"><is><t>`)
			var escaped bytes.Buffer
			if err := xml.EscapeText(&escaped, []byte(value)); err != nil {
				t.Fatalf("escape xml: %v", err)
			}
			sheet.WriteString(escaped.String())
			sheet.WriteString(`</t></is></c>`)
		}
		sheet.WriteString(`</row>`)
	}
	sheet.WriteString(`</sheetData></worksheet>`)
	files := map[string]string{
		"xl/workbook.xml":            `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Report" sheetId="1" r:id="rId1"/></sheets></workbook>`,
		"xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
		"xl/worksheets/sheet1.xml":   sheet.String(),
	}
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for name, content := range files {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatalf("create zip entry: %v", err)
		}
		if _, err := w.Write([]byte(content)); err != nil {
			t.Fatalf("write zip entry: %v", err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatalf("close xlsx: %v", err)
	}
	if err := os.WriteFile(dest, buf.Bytes(), 0o600); err != nil {
		t.Fatalf("write xlsx: %v", err)
	}
}
