package store_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/meridien-engine/meridien-desktop/internal/domain"
)

func queueResolveShipment(t *testing.T, f *fixture, orderID, tracking string) domain.Order {
	t.Helper()
	order, err := f.erp.ShipOrder(context.Background(), &domain.OrderShipment{
		OrderID:        orderID,
		ProviderCode:   "bosta",
		ProviderName:   "Bosta",
		RegionID:       "r1",
		RegionName:     "Cairo",
		ZoneID:         "z1",
		ZoneName:       "Nasr City",
		CostCents:      2500,
		TrackingNumber: tracking,
		Address:        domain.OrderAddress{Line1: "5 Nile Street"},
	})
	if err != nil {
		t.Fatalf("resolve shipment for %s: %v", orderID, err)
	}
	return *order
}

func queuePlace(t *testing.T, f *fixture, sku, customerID string) domain.Order {
	t.Helper()
	order, err := f.erp.PlaceOrder(context.Background(), domain.PlaceOrderCommand{
		CustomerID:    customerID,
		PaymentMethod: domain.PaymentMethodCOD,
		PaymentStatus: domain.PaymentStatusUnpaid,
		Lines:         []domain.OrderLine{{SKU: sku, Quantity: 1}},
	})
	if err != nil {
		t.Fatalf("place order: %v", err)
	}
	return *order
}

func TestShippingQueueViewsSearchCountsAndPagination(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	f.createProduct(t, "QUEUE-1", "Queue Product", 5000, 100)

	dana, err := f.customerSvc.Create(ctx, &domain.Customer{Name: "Dana Queue", Phone: "0100-1111"})
	if err != nil {
		t.Fatalf("create customer: %v", err)
	}
	other, err := f.customerSvc.Create(ctx, &domain.Customer{Name: "Omar Queue", Phone: "0200-2222"})
	if err != nil {
		t.Fatalf("create customer: %v", err)
	}

	// Needs resolution: two processing orders without resolved shipments.
	needs1 := queuePlace(t, f, "QUEUE-1", dana.ID)
	transitionOrder(t, f, needs1.ID, domain.OrderStatusProcessing)
	needs2 := queuePlace(t, f, "QUEUE-1", "")
	transitionOrder(t, f, needs2.ID, domain.OrderStatusProcessing)

	// Ready to ship: two resolved processing orders.
	ready1 := queuePlace(t, f, "QUEUE-1", dana.ID)
	transitionOrder(t, f, ready1.ID, domain.OrderStatusProcessing)
	queueResolveShipment(t, f, ready1.ID, "TRK-READY-1")
	ready2 := queuePlace(t, f, "QUEUE-1", other.ID)
	transitionOrder(t, f, ready2.ID, domain.OrderStatusProcessing)
	queueResolveShipment(t, f, ready2.ID, "TRK-READY-2")

	// Shipped: two shipped orders.
	shipped1 := queuePlace(t, f, "QUEUE-1", dana.ID)
	transitionOrder(t, f, shipped1.ID, domain.OrderStatusProcessing)
	queueResolveShipment(t, f, shipped1.ID, "TRK-SHIP-1")
	transitionOrder(t, f, shipped1.ID, domain.OrderStatusShipped)
	shipped2 := queuePlace(t, f, "QUEUE-1", other.ID)
	transitionOrder(t, f, shipped2.ID, domain.OrderStatusProcessing)
	queueResolveShipment(t, f, shipped2.ID, "TRK-SHIP-2")
	transitionOrder(t, f, shipped2.ID, domain.OrderStatusShipped)

	// Delivered: not part of the Shipping queue.
	delivered := queuePlace(t, f, "QUEUE-1", dana.ID)
	transitionOrder(t, f, delivered.ID, domain.OrderStatusProcessing)
	queueResolveShipment(t, f, delivered.ID, "TRK-DONE-1")
	transitionOrder(t, f, delivered.ID, domain.OrderStatusShipped, domain.OrderStatusDelivered)

	countsAll := domain.ShippingQueueCounts{Needs: 2, Ready: 2, Shipped: 2, All: 6}
	views := []struct {
		view  domain.ShippingQueueView
		total int
	}{
		{domain.ShippingViewNeeds, 2},
		{domain.ShippingViewReady, 2},
		{domain.ShippingViewShipped, 2},
		{domain.ShippingViewAll, 6},
	}
	for _, tc := range views {
		page, err := f.orders.ListShippingQueue(ctx, domain.ShippingQueueFilter{
			View: tc.view, Page: 1, PageSize: 50,
		})
		if err != nil {
			t.Fatalf("list view %s: %v", tc.view, err)
		}
		if page.Total != tc.total || page.Counts != countsAll || page.Page != 1 || page.PageSize != 50 {
			t.Fatalf("view %s page = %+v, want total %d counts %+v", tc.view, page, tc.total, countsAll)
		}
		if len(page.Orders) != tc.total {
			t.Fatalf("view %s orders = %d", tc.view, len(page.Orders))
		}
		for _, order := range page.Orders {
			if order.ID == delivered.ID {
				t.Fatalf("delivered order leaked into view %s", tc.view)
			}
		}
	}

	// Search by customer name returns counts per view for the filtered set.
	danaSearch, err := f.orders.ListShippingQueue(ctx, domain.ShippingQueueFilter{
		View: domain.ShippingViewAll, Query: "  dana QUEUE ", Page: 1, PageSize: 50,
	})
	if err != nil {
		t.Fatalf("search by customer: %v", err)
	}
	wantDana := domain.ShippingQueueCounts{Needs: 1, Ready: 1, Shipped: 1, All: 3}
	if danaSearch.Counts != wantDana || danaSearch.Total != 3 {
		t.Fatalf("dana counts = %+v total=%d, want %+v", danaSearch.Counts, danaSearch.Total, wantDana)
	}

	// Search by tracking number.
	trackingSearch, err := f.orders.ListShippingQueue(ctx, domain.ShippingQueueFilter{
		View: domain.ShippingViewReady, Query: "trk-ready", Page: 1, PageSize: 50,
	})
	if err != nil {
		t.Fatalf("search by tracking: %v", err)
	}
	if trackingSearch.Total != 2 || trackingSearch.Counts.Ready != 2 || trackingSearch.Counts.Needs != 0 || trackingSearch.Counts.All != 2 {
		t.Fatalf("tracking search = %+v", trackingSearch)
	}

	// Search by order ID is case-insensitive substring matching.
	idSearch, err := f.orders.ListShippingQueue(ctx, domain.ShippingQueueFilter{
		View: domain.ShippingViewAll, Query: strings.ToUpper(shipped2.ID[:12]), Page: 1, PageSize: 50,
	})
	if err != nil {
		t.Fatalf("search by order id: %v", err)
	}
	if idSearch.Total != 1 || len(idSearch.Orders) != 1 || idSearch.Orders[0].ID != shipped2.ID {
		t.Fatalf("id search = %+v", idSearch)
	}

	// LIKE wildcards in the query are treated as literal characters.
	for _, wildcard := range []string{"%", "_", `\`} {
		literal, err := f.orders.ListShippingQueue(ctx, domain.ShippingQueueFilter{
			View: domain.ShippingViewAll, Query: wildcard, Page: 1, PageSize: 50,
		})
		if err != nil {
			t.Fatalf("literal wildcard %q search: %v", wildcard, err)
		}
		if literal.Total != 0 || literal.Counts != (domain.ShippingQueueCounts{}) {
			t.Fatalf("wildcard %q matched rows: %+v", wildcard, literal)
		}
	}

	// Pagination is deterministic and clamps an out-of-range page.
	page1, err := f.orders.ListShippingQueue(ctx, domain.ShippingQueueFilter{
		View: domain.ShippingViewAll, Page: 1, PageSize: 2,
	})
	if err != nil {
		t.Fatalf("page 1: %v", err)
	}
	page2, err := f.orders.ListShippingQueue(ctx, domain.ShippingQueueFilter{
		View: domain.ShippingViewAll, Page: 2, PageSize: 2,
	})
	if err != nil {
		t.Fatalf("page 2: %v", err)
	}
	page3, err := f.orders.ListShippingQueue(ctx, domain.ShippingQueueFilter{
		View: domain.ShippingViewAll, Page: 3, PageSize: 2,
	})
	if err != nil {
		t.Fatalf("page 3: %v", err)
	}
	beyond, err := f.orders.ListShippingQueue(ctx, domain.ShippingQueueFilter{
		View: domain.ShippingViewAll, Page: 99, PageSize: 2,
	})
	if err != nil {
		t.Fatalf("beyond: %v", err)
	}
	if page1.Total != 6 || page1.Page != 1 || len(page1.Orders) != 2 ||
		page2.Page != 2 || len(page2.Orders) != 2 || page3.Page != 3 || len(page3.Orders) != 2 {
		t.Fatalf("pagination = %+v / %+v / %+v", page1, page2, page3)
	}
	if beyond.Page != 3 || len(beyond.Orders) != 2 {
		t.Fatalf("beyond page should clamp to 3: %+v", beyond)
	}
	seen := map[string]bool{}
	for _, order := range append(append(page1.Orders, page2.Orders...), page3.Orders...) {
		if seen[order.ID] {
			t.Fatalf("duplicate order %s across pages", order.ID)
		}
		seen[order.ID] = true
	}
	if len(seen) != 6 {
		t.Fatalf("expected 6 unique orders across pages, got %d", len(seen))
	}

	// Page size clamping and defaults.
	defaulted, err := f.orders.ListShippingQueue(ctx, domain.ShippingQueueFilter{View: domain.ShippingViewAll, Page: 0, PageSize: 0})
	if err != nil {
		t.Fatalf("defaults: %v", err)
	}
	if defaulted.Page != 1 || defaulted.PageSize != 50 {
		t.Fatalf("default paging = page %d size %d", defaulted.Page, defaulted.PageSize)
	}
	capped, err := f.orders.ListShippingQueue(ctx, domain.ShippingQueueFilter{View: domain.ShippingViewAll, PageSize: 999})
	if err != nil {
		t.Fatalf("capped: %v", err)
	}
	if capped.PageSize != 200 {
		t.Fatalf("page size = %d, want 200", capped.PageSize)
	}

	// Invalid view is rejected.
	if _, err := f.orders.ListShippingQueue(ctx, domain.ShippingQueueFilter{View: "bogus"}); !errors.Is(err, domain.ErrInvalidOrder) {
		t.Fatalf("expected ErrInvalidOrder for invalid view, got %v", err)
	}

}

func TestSettlementQueueEligibilitySearchTotalsAndPagination(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	f.createProduct(t, "SETTLE-1", "Settle Product", 5000, 100)

	hassan, err := f.customerSvc.Create(ctx, &domain.Customer{Name: "Hassan Payout", Phone: "0100-9999"})
	if err != nil {
		t.Fatalf("create customer: %v", err)
	}
	mona, err := f.customerSvc.Create(ctx, &domain.Customer{Name: "Mona Payout", Phone: "0200-8888"})
	if err != nil {
		t.Fatalf("create customer: %v", err)
	}

	makeDelivered := func(customerID, tracking string, price int64) domain.Order {
		f.createProduct(t, "SETTLE-"+tracking, "Settle Product "+tracking, price, 10)
		order := queuePlace(t, f, "SETTLE-"+tracking, customerID)
		transitionOrder(t, f, order.ID, domain.OrderStatusProcessing)
		queueResolveShipment(t, f, order.ID, tracking)
		return *transitionOrder(t, f, order.ID, domain.OrderStatusShipped, domain.OrderStatusDelivered)
	}

	// Two eligible delivered COD orders (cod_collected) and one completed.
	first := makeDelivered(hassan.ID, "SETTLE-A", 5000)
	second := makeDelivered(hassan.ID, "SETTLE-B", 7000)
	third := makeDelivered(mona.ID, "SETTLE-C", 6000)
	third = *transitionOrder(t, f, third.ID, domain.OrderStatusCompleted)

	// Delivered COD order set back to unpaid is still awaiting settlement.
	unpaid := makeDelivered(mona.ID, "SETTLE-UNPAID", 3000)
	if _, err := f.erp.UpdateOrderPayment(ctx, unpaid.ID, domain.PaymentMethodCOD, domain.PaymentStatusUnpaid); err != nil {
		t.Fatalf("set unpaid: %v", err)
	}

	// Excluded: settled COD, non-COD delivered, shipped COD.
	settled := makeDelivered(hassan.ID, "SETTLE-DONE", 5000)
	if _, err := f.erp.SettleCODOrder(ctx, settled.ID); err != nil {
		t.Fatalf("settle: %v", err)
	}
	f.createProduct(t, "SETTLE-CASH", "Cash Product", 5000, 10)
	cash, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		CustomerID: hassan.ID, PaymentMethod: domain.PaymentMethodCash, PaymentStatus: domain.PaymentStatusPaid,
		Lines: []domain.OrderLine{{SKU: "SETTLE-CASH", Quantity: 1}},
	})
	if err != nil {
		t.Fatalf("place cash: %v", err)
	}
	transitionOrder(t, f, cash.ID, domain.OrderStatusProcessing)
	queueResolveShipment(t, f, cash.ID, "SETTLE-CASH")
	transitionOrder(t, f, cash.ID, domain.OrderStatusShipped, domain.OrderStatusDelivered)
	f.createProduct(t, "SETTLE-SHIPPED", "Shipped Product", 5000, 10)
	shipped := queuePlace(t, f, "SETTLE-SHIPPED", hassan.ID)
	transitionOrder(t, f, shipped.ID, domain.OrderStatusProcessing)
	queueResolveShipment(t, f, shipped.ID, "SETTLE-SHIPPED")
	transitionOrder(t, f, shipped.ID, domain.OrderStatusShipped)

	page, err := f.orders.ListSettlementQueue(ctx, domain.SettlementQueueFilter{Page: 1, PageSize: 50})
	if err != nil {
		t.Fatalf("settlement queue: %v", err)
	}
	if page.Total != 4 || page.TotalCents != 21000 || len(page.Orders) != 4 {
		t.Fatalf("settlement page = total %d cents %d orders %d", page.Total, page.TotalCents, len(page.Orders))
	}
	for _, order := range page.Orders {
		if order.ID == settled.ID || order.ID == cash.ID || order.ID == shipped.ID {
			t.Fatalf("ineligible order returned: %+v", order)
		}
	}

	// Search by customer phone.
	phone, err := f.orders.ListSettlementQueue(ctx, domain.SettlementQueueFilter{Query: "0200-8888", Page: 1, PageSize: 50})
	if err != nil {
		t.Fatalf("phone search: %v", err)
	}
	if phone.Total != 2 || phone.TotalCents != 9000 {
		t.Fatalf("phone search total=%d cents=%d", phone.Total, phone.TotalCents)
	}
	// Search by name, order id, and tracking.
	name, err := f.orders.ListSettlementQueue(ctx, domain.SettlementQueueFilter{Query: "hassan", Page: 1, PageSize: 50})
	if err != nil || name.Total != 2 || name.TotalCents != 12000 {
		t.Fatalf("name search: %+v, %v", name, err)
	}
	byTracking, err := f.orders.ListSettlementQueue(ctx, domain.SettlementQueueFilter{Query: "settle-b", Page: 1, PageSize: 50})
	if err != nil || byTracking.Total != 1 || byTracking.Orders[0].ID != second.ID {
		t.Fatalf("tracking search: %+v, %v", byTracking, err)
	}
	byID, err := f.orders.ListSettlementQueue(ctx, domain.SettlementQueueFilter{Query: strings.ToUpper(first.ID[:10]), Page: 1, PageSize: 50})
	if err != nil || byID.Total != 1 || byID.Orders[0].ID != first.ID {
		t.Fatalf("id search: %+v, %v", byID, err)
	}
	literalWildcard, err := f.orders.ListSettlementQueue(ctx, domain.SettlementQueueFilter{Query: "%", Page: 1, PageSize: 50})
	if err != nil || literalWildcard.Total != 0 || literalWildcard.TotalCents != 0 {
		t.Fatalf("literal wildcard search: %+v, %v", literalWildcard, err)
	}

	// Pagination with clamped page and stable totals.
	p1, err := f.orders.ListSettlementQueue(ctx, domain.SettlementQueueFilter{Page: 1, PageSize: 2})
	if err != nil || p1.Total != 4 || p1.TotalCents != 21000 || len(p1.Orders) != 2 {
		t.Fatalf("p1: %+v, %v", p1, err)
	}
	p2, err := f.orders.ListSettlementQueue(ctx, domain.SettlementQueueFilter{Page: 2, PageSize: 2})
	if err != nil || len(p2.Orders) != 2 || p2.Page != 2 {
		t.Fatalf("p2: %+v, %v", p2, err)
	}
	p9, err := f.orders.ListSettlementQueue(ctx, domain.SettlementQueueFilter{Page: 9, PageSize: 2})
	if err != nil || p9.Page != 2 || len(p9.Orders) != 2 {
		t.Fatalf("clamped settlement page: %+v, %v", p9, err)
	}
}

func TestShippingQueueLargeFixtureBoundsPayload(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	const total = 300
	const ready = 150
	f.createProduct(t, "LARGE-1", "Large Product", 1000, total+10)
	for i := 0; i < total; i++ {
		order := queuePlace(t, f, "LARGE-1", "")
		transitionOrder(t, f, order.ID, domain.OrderStatusProcessing)
		if i%2 == 0 {
			queueResolveShipment(t, f, order.ID, fmt.Sprintf("TRK-LARGE-%d", i))
		}
	}
	page, err := f.orders.ListShippingQueue(ctx, domain.ShippingQueueFilter{
		View: domain.ShippingViewReady, Page: 2, PageSize: 50,
	})
	if err != nil {
		t.Fatalf("large queue: %v", err)
	}
	if page.Total != ready || len(page.Orders) != 50 || page.Page != 2 ||
		page.Counts.Needs != total-ready || page.Counts.Ready != ready || page.Counts.All != total {
		t.Fatalf("large page = total %d len %d page %d counts %+v", page.Total, len(page.Orders), page.Page, page.Counts)
	}
	encoded, err := json.Marshal(page)
	if err != nil {
		t.Fatalf("marshal page: %v", err)
	}
	if len(encoded) > 200_000 {
		t.Fatalf("single queue page payload too large: %d bytes", len(encoded))
	}
}
