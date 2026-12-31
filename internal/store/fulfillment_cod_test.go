package store_test

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/meridien-engine/meridien-desktop/internal/domain"
	"github.com/meridien-engine/meridien-desktop/internal/store"
)

func placeTestOrder(t *testing.T, f *fixture, sku string, qty int, cmd domain.PlaceOrderCommand) *domain.Order {
	t.Helper()
	cmd.Lines = []domain.OrderLine{{SKU: sku, Quantity: qty}}
	order, err := f.erp.PlaceOrder(context.Background(), cmd)
	if err != nil {
		t.Fatalf("place order: %v", err)
	}
	return order
}

func resolveTestShipment(t *testing.T, f *fixture, orderID string, costCents int64, tracking string, actualCost *int64) *domain.Order {
	t.Helper()
	order, err := f.erp.ShipOrder(context.Background(), &domain.OrderShipment{
		OrderID:         orderID,
		ProviderCode:    "bosta",
		ProviderName:    "Bosta",
		RegionID:        "r1",
		RegionName:      "Cairo",
		ZoneID:          "z1",
		ZoneName:        "Nasr City",
		CostCents:       costCents,
		TrackingNumber:  tracking,
		ActualCostCents: actualCost,
		Address:         domain.OrderAddress{Line1: "5 Nile Street"},
	})
	if err != nil {
		t.Fatalf("resolve shipping: %v", err)
	}
	return order
}

func transitionOrder(t *testing.T, f *fixture, orderID string, statuses ...domain.OrderStatus) *domain.Order {
	t.Helper()
	var current *domain.Order
	var err error
	for _, status := range statuses {
		current, err = f.erp.UpdateOrderStatus(context.Background(), orderID, status)
		if err != nil {
			t.Fatalf("transition to %s: %v", status, err)
		}
	}
	return current
}

func TestMigrationFulfillmentCODPreservesLegacyOrders(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "before-cod.sqlite")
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
		{1, "0001_init.sql"}, {2, "0002_customer_addresses.sql"},
		{3, "0003_order_addresses.sql"}, {4, "0004_products_variants.sql"},
		{5, "0005_order_delivery_fee.sql"}, {6, "0006_stock_movements.sql"},
		{7, "0007_geo_addresses.sql"}, {8, "0008_egp_default_currency.sql"},
		{9, "0009_shipping.sql"}, {10, "0010_shipment_cost.sql"},
		{11, "0011_order_lifecycle.sql"},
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
			('legacy-completed', NULL, 5000, 'completed', '', '2025-01-02T00:00:00Z', '2025-01-02T00:00:00Z'),
			('legacy-delivered', NULL, 2500, 'delivered', '', '2025-01-03T00:00:00Z', '2025-01-03T00:00:00Z'),
			('legacy-processing', NULL, 1800, 'processing', '', '2025-01-04T00:00:00Z', '2025-01-04T00:00:00Z');

		INSERT INTO order_shipments (
			id, order_id, provider_code, provider_name,
			region_id, zone_id, cost_cents, address_json,
			resolved_at, created_at, updated_at
		) VALUES
			('ship-delivered', 'legacy-delivered', 'bosta', 'Bosta',
			 'r1', 'z1', 450, '{"Line1":"1 Old St"}',
			 '2025-01-03T10:00:00Z', '2025-01-03T00:00:00Z', '2025-01-03T10:00:00Z'),
			('ship-processing', 'legacy-processing', 'bosta', 'Bosta',
			 'r1', 'z1', 300, '{"Line1":"2 Old St"}',
			 '2025-01-04T11:00:00Z', '2025-01-04T00:00:00Z', '2025-01-04T11:00:00Z');
	`); err != nil {
		t.Fatalf("seed legacy orders: %v", err)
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

	for _, id := range []string{"legacy-completed", "legacy-delivered", "legacy-processing"} {
		order, err := orders.GetByID(ctx, id)
		if err != nil {
			t.Fatalf("get migrated %s: %v", id, err)
		}
		if order.PaymentMethod != "" || order.PaymentStatus != "" || !order.PaymentUpdatedAt.IsZero() {
			t.Fatalf("legacy order %s must keep empty payment fields: %+v", id, order)
		}
		if order.Shipment != nil {
			if order.Shipment.TrackingNumber != "" || order.Shipment.ActualCostCents != nil {
				t.Fatalf("legacy shipment %s must not invent tracking/actual cost: %+v", id, order.Shipment)
			}
			if len(order.Shipment.Events) != 1 || order.Shipment.Events[0].Status != domain.ShipmentEventPrepared {
				t.Fatalf("legacy shipment %s should backfill one prepared event: %+v", id, order.Shipment.Events)
			}
		}
	}

	awaiting, err := orders.ListAwaitingSettlement(ctx)
	if err != nil {
		t.Fatalf("list awaiting settlement: %v", err)
	}
	if len(awaiting) != 0 {
		t.Fatalf("legacy orders must never appear in the COD settlement queue: %+v", awaiting)
	}
	overview, err := store.NewAnalyticsRepository(st).Overview(ctx, 5)
	if err != nil {
		t.Fatalf("overview: %v", err)
	}
	if overview.UnsettledCODCents != 0 || overview.GrossSalesCents != 7500 || overview.CarrierCostCents != 450 {
		t.Fatalf("legacy dashboard metrics incorrectly classify payment: %+v", overview)
	}
}

func TestShipmentTrackingEventsSearchAndReResolution(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	f.createProduct(t, "TRACK-1", "Tracked Widget", 1000, 10)

	order := placeTestOrder(t, f, "TRACK-1", 1, domain.PlaceOrderCommand{
		PaymentMethod: domain.PaymentMethodCOD,
	})
	if order.PaymentStatus != domain.PaymentStatusUnpaid || order.PaymentUpdatedAt.IsZero() {
		t.Fatalf("COD order should default to unpaid: %+v", order)
	}
	if _, err := f.erp.UpdateOrderStatus(ctx, order.ID, domain.OrderStatusProcessing); err != nil {
		t.Fatalf("processing: %v", err)
	}
	actual := int64(350)
	order = resolveTestShipment(t, f, order.ID, 400, "AWB-123", &actual)
	if order.Shipment == nil || order.Shipment.TrackingNumber != "AWB-123" ||
		order.Shipment.ActualCostCents == nil || *order.Shipment.ActualCostCents != 350 {
		t.Fatalf("resolved shipment missing tracking/actual cost: %+v", order.Shipment)
	}
	if len(order.Shipment.Events) != 1 || order.Shipment.Events[0].Status != domain.ShipmentEventPrepared {
		t.Fatalf("resolving shipment should create initial prepared event: %+v", order.Shipment.Events)
	}

	updatedActual := int64(425)
	order, err := f.erp.UpdateShipmentDetails(ctx, order.ID, "awb-999", &updatedActual)
	if err != nil {
		t.Fatalf("update shipment details: %v", err)
	}
	if order.Shipment.TrackingNumber != "awb-999" || order.Shipment.ActualCostCents == nil ||
		*order.Shipment.ActualCostCents != 425 {
		t.Fatalf("shipment details not updated: %+v", order.Shipment)
	}

	order, err = f.erp.RecordShipmentEvent(ctx, order.ID, domain.ShipmentEventInTransit, "Left Cairo hub")
	if err != nil {
		t.Fatalf("record shipment event: %v", err)
	}
	if order.Status != domain.OrderStatusProcessing {
		t.Fatalf("manual shipment events must not change order status: %s", order.Status)
	}
	if len(order.Shipment.Events) != 2 || order.Shipment.Events[1].Status != domain.ShipmentEventInTransit ||
		order.Shipment.Events[1].Note != "Left Cairo hub" {
		t.Fatalf("unexpected shipment timeline: %+v", order.Shipment.Events)
	}

	order = transitionOrder(t, f, order.ID, domain.OrderStatusShipped)
	if len(order.Shipment.Events) != 3 || order.Shipment.Events[2].Status != domain.ShipmentEventShipped {
		t.Fatalf("shipped transition should append shipped event: %+v", order.Shipment.Events)
	}

	listed, total, err := f.orders.List(ctx, "AWB-999", "", 50, 0)
	if err != nil || total != 1 || len(listed) != 1 || listed[0].ID != order.ID {
		t.Fatalf("tracking search failed: total=%d len=%d err=%v", total, len(listed), err)
	}
	if found, total, err := f.orders.List(ctx, "not-a-tracking", "", 50, 0); err != nil || total != 0 || len(found) != 0 {
		t.Fatalf("unrelated tracking search should be empty: total=%d len=%d err=%v", total, len(found), err)
	}

	if _, err := f.erp.RecordShipmentEvent(ctx, order.ID, "bogus", ""); !errors.Is(err, domain.ErrInvalidShipping) {
		t.Fatalf("unknown event status should be rejected, got %v", err)
	}
	if _, err := f.erp.UpdateShipmentDetails(ctx, order.ID, strings.Repeat("x", 256), nil); !errors.Is(err, domain.ErrInvalidShipping) {
		t.Fatalf("overlong tracking should be rejected, got %v", err)
	}
	negative := int64(-1)
	if _, err := f.erp.UpdateShipmentDetails(ctx, order.ID, "OK", &negative); !errors.Is(err, domain.ErrInvalidShipping) {
		t.Fatalf("negative actual cost should be rejected, got %v", err)
	}

	// Re-resolving an existing shipment must update tracking and actual cost
	// without appending a duplicate prepared event.
	second := placeTestOrder(t, f, "TRACK-1", 1, domain.PlaceOrderCommand{})
	if _, err := f.erp.UpdateOrderStatus(ctx, second.ID, domain.OrderStatusProcessing); err != nil {
		t.Fatalf("second processing: %v", err)
	}
	second = resolveTestShipment(t, f, second.ID, 300, "FIRST-AWB", nil)
	secondActual := int64(275)
	second, err = f.erp.ShipOrder(ctx, &domain.OrderShipment{
		OrderID:         second.ID,
		ProviderCode:    "bosta",
		ProviderName:    "Bosta",
		RegionID:        "r2",
		RegionName:      "Giza",
		ZoneID:          "z2",
		ZoneName:        "Dokki",
		CostCents:       310,
		TrackingNumber:  "SECOND-AWB",
		ActualCostCents: &secondActual,
		Address:         domain.OrderAddress{Line1: "9 Pyramid Road"},
	})
	if err != nil {
		t.Fatalf("re-resolve shipment: %v", err)
	}
	if second.Shipment.TrackingNumber != "SECOND-AWB" || second.Shipment.CostCents != 310 ||
		second.Shipment.ActualCostCents == nil || *second.Shipment.ActualCostCents != 275 ||
		second.Shipment.RegionID != "r2" {
		t.Fatalf("re-resolved shipment details not persisted: %+v", second.Shipment)
	}
	if len(second.Shipment.Events) != 1 || second.Shipment.Events[0].Status != domain.ShipmentEventPrepared {
		t.Fatalf("re-resolving must not duplicate prepared event: %+v", second.Shipment.Events)
	}
}

func TestCODLifecycleSettlementQueueBulkAndDashboard(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	f.createProduct(t, "COD-1", "COD Widget", 1000, 10)

	// Delivered COD order with an actual carrier cost override.
	codOrder := placeTestOrder(t, f, "COD-1", 2, domain.PlaceOrderCommand{
		PaymentMethod:    domain.PaymentMethodCOD,
		DeliveryFeeCents: 500,
		DeliveryAddress:  &domain.OrderAddressRequest{Line1: "1 COD Street"},
	})
	if codOrder.TotalCents != 2500 || codOrder.PaymentMethod != domain.PaymentMethodCOD ||
		codOrder.PaymentStatus != domain.PaymentStatusUnpaid {
		t.Fatalf("COD placement fields wrong: %+v", codOrder)
	}
	if _, err := f.erp.UpdateOrderStatus(ctx, codOrder.ID, domain.OrderStatusProcessing); err != nil {
		t.Fatalf("processing: %v", err)
	}
	actual := int64(700)
	resolveTestShipment(t, f, codOrder.ID, 400, "COD-AWB", &actual)
	codOrder = transitionOrder(t, f, codOrder.ID, domain.OrderStatusShipped, domain.OrderStatusDelivered)
	if codOrder.PaymentStatus != domain.PaymentStatusCODCollected {
		t.Fatalf("delivered COD should become cod_collected: %+v", codOrder)
	}
	if len(codOrder.Shipment.Events) != 3 ||
		codOrder.Shipment.Events[1].Status != domain.ShipmentEventShipped ||
		codOrder.Shipment.Events[2].Status != domain.ShipmentEventDelivered {
		t.Fatalf("lifecycle events missing: %+v", codOrder.Shipment.Events)
	}

	// Delivered/completed non-COD order uses frozen zone cost.
	cashOrder := placeTestOrder(t, f, "COD-1", 1, domain.PlaceOrderCommand{
		PaymentMethod: domain.PaymentMethodCash,
	})
	if cashOrder.PaymentStatus != domain.PaymentStatusPaid {
		t.Fatalf("cash order should default to paid: %+v", cashOrder)
	}
	if _, err := f.erp.UpdateOrderStatus(ctx, cashOrder.ID, domain.OrderStatusProcessing); err != nil {
		t.Fatalf("cash processing: %v", err)
	}
	resolveTestShipment(t, f, cashOrder.ID, 400, "", nil)
	transitionOrder(t, f, cashOrder.ID, domain.OrderStatusShipped, domain.OrderStatusDelivered, domain.OrderStatusCompleted)

	// Eligible-looking COD order that is still shipped must not be queued.
	shippedCOD := placeTestOrder(t, f, "COD-1", 1, domain.PlaceOrderCommand{PaymentMethod: domain.PaymentMethodCOD})
	if _, err := f.erp.UpdateOrderStatus(ctx, shippedCOD.ID, domain.OrderStatusProcessing); err != nil {
		t.Fatalf("shipped processing: %v", err)
	}
	resolveTestShipment(t, f, shippedCOD.ID, 300, "", nil)
	transitionOrder(t, f, shippedCOD.ID, domain.OrderStatusShipped)

	awaiting, err := f.erp.ListAwaitingSettlement(ctx)
	if err != nil || len(awaiting) != 1 || awaiting[0].ID != codOrder.ID {
		t.Fatalf("expected only delivered COD order awaiting settlement: %+v, %v", awaiting, err)
	}

	overview, err := f.analyticsSvc.Overview(ctx, 5)
	if err != nil {
		t.Fatalf("overview: %v", err)
	}
	if overview.GrossSalesCents != 3500 || overview.UnsettledCODCents != 2500 || overview.CarrierCostCents != 1100 {
		t.Fatalf("dashboard should separate gross 3500, unsettled COD 2500, carrier 1100: %+v", overview)
	}

	// Bulk settlement reports valid and skipped orders independently.
	updated, skipped, err := f.erp.SettleCODOrders(ctx, []string{codOrder.ID, cashOrder.ID, codOrder.ID})
	if err != nil {
		t.Fatalf("bulk settle: %v", err)
	}
	if len(updated) != 1 || updated[0].ID != codOrder.ID || updated[0].PaymentStatus != domain.PaymentStatusSettled {
		t.Fatalf("expected COD order settled: %+v", updated)
	}
	if len(skipped) != 1 || skipped[0].OrderID != cashOrder.ID {
		t.Fatalf("expected non-COD order skipped: %+v", skipped)
	}
	awaiting, err = f.erp.ListAwaitingSettlement(ctx)
	if err != nil || len(awaiting) != 0 {
		t.Fatalf("settled order must leave queue: %+v, %v", awaiting, err)
	}
	if _, err := f.erp.SettleCODOrder(ctx, codOrder.ID); !errors.Is(err, domain.ErrInvalidOrder) {
		t.Fatalf("already settled order should reject repeat settle, got %v", err)
	}
	overview, err = f.analyticsSvc.Overview(ctx, 5)
	if err != nil || overview.UnsettledCODCents != 0 || overview.GrossSalesCents != 3500 || overview.CarrierCostCents != 1100 {
		t.Fatalf("settlement must clear unsettled COD without changing sales/cost: %+v, %v", overview, err)
	}

	// Returning the delivered COD order refunds its settled cash and restores
	// stock exactly once; a second return attempt is rejected.
	returned, err := f.erp.UpdateOrderStatus(ctx, codOrder.ID, domain.OrderStatusReturned)
	if err != nil {
		t.Fatalf("return COD order: %v", err)
	}
	if returned.PaymentStatus != domain.PaymentStatusRefunded {
		t.Fatalf("returned settled COD should be refunded: %+v", returned)
	}
	if len(returned.Shipment.Events) != 4 || returned.Shipment.Events[3].Status != domain.ShipmentEventReturned {
		t.Fatalf("return transition should append returned event: %+v", returned.Shipment.Events)
	}
	if _, err := f.erp.UpdateOrderStatus(ctx, codOrder.ID, domain.OrderStatusReturned); err != nil {
		t.Fatalf("idempotent return: %v", err)
	}
	product, err := f.products.GetByID(ctx, codOrder.Items[0].ProductID)
	if err != nil || product.Variants[0].StockQty != 8 {
		t.Fatalf("return should restore stock exactly once (10 - 2 - 1 - 1 + 2 = 8): %+v, %v", product, err)
	}

	// Status/payment validation.
	if _, err := f.erp.UpdateOrderPayment(ctx, cashOrder.ID, domain.PaymentMethodCash, domain.PaymentStatusCODCollected); !errors.Is(err, domain.ErrInvalidOrder) {
		t.Fatalf("cod_collected on non-COD should be rejected, got %v", err)
	}
	paidCash, err := f.erp.UpdateOrderPayment(ctx, cashOrder.ID, domain.PaymentMethodCash, domain.PaymentStatusRefunded)
	if err != nil || paidCash.PaymentStatus != domain.PaymentStatusRefunded || paidCash.PaymentUpdatedAt.IsZero() {
		t.Fatalf("manual payment update failed: %+v, %v", paidCash, err)
	}
	if _, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		PaymentMethod: domain.PaymentMethodCard,
		PaymentStatus: domain.PaymentStatusSettled,
		Lines:         []domain.OrderLine{{SKU: "COD-1", Quantity: 1}},
	}); !errors.Is(err, domain.ErrInvalidOrder) {
		t.Fatalf("settled payment on card order should be rejected, got %v", err)
	}
}
