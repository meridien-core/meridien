package store_test

import (
	"context"
	"errors"
	"math/rand"
	"sync"
	"testing"

	"github.com/meridien-engine/meridien-desktop/internal/domain"
)

// assertStockLedgerInvariant verifies the audit ledger and stock counters are
// mutually consistent for every variant known to the ledger.
func assertStockLedgerInvariant(t *testing.T, f *fixture) {
	t.Helper()
	ctx := context.Background()
	movements, err := f.inventorySvc.ListStockMovements(ctx, "", 100000)
	if err != nil {
		t.Fatalf("list stock movements: %v", err)
	}
	byVariant := make(map[string][]domain.StockMovement)
	for _, m := range movements {
		if m.PreviousStock < 0 || m.NewStock < 0 {
			t.Fatalf("negative stock in ledger: %+v", m)
		}
		if m.PreviousStock+m.Delta != m.NewStock {
			t.Fatalf("movement arithmetic mismatch: %+v", m)
		}
		if m.Delta == 0 && m.Source != domain.StockSourceOpening && m.Source != domain.StockSourceOpeningBalance {
			t.Fatalf("non-opening zero-delta movement recorded: %+v", m)
		}
		byVariant[m.VariantID] = append(byVariant[m.VariantID], m)
	}

	products, err := f.products.List(ctx, "", true)
	if err != nil {
		t.Fatalf("list products: %v", err)
	}
	currentStock := make(map[string]int)
	knownProducts := make(map[string]bool)
	for _, p := range products {
		knownProducts[p.ID] = true
		for _, v := range p.Variants {
			currentStock[v.ID] = v.StockQty
			if v.StockQty < 0 {
				t.Fatalf("variant %s has negative stock %d", v.SKU, v.StockQty)
			}
		}
	}

	for variantID, history := range byVariant {
		if variantID == "" {
			t.Fatal("new-fixture ledger contains a legacy item without variant ID")
		}
		// ListStockMovements returns newest first; walk oldest -> newest.
		running := 0
		for i := len(history) - 1; i >= 0; i-- {
			m := history[i]
			if m.PreviousStock != running {
				t.Fatalf("ledger chain broken for variant %s: expected previous %d, got %+v",
					variantID, running, m)
			}
			running = m.NewStock
		}
		if stock, ok := currentStock[variantID]; ok && stock != running {
			t.Fatalf("ledger final stock %d != variant %s stock %d", running, variantID, stock)
		}
	}

	// Every active variant must have at least one ledger movement.
	for _, p := range products {
		for _, v := range p.Variants {
			if len(byVariant[v.ID]) == 0 {
				t.Fatalf("variant %s (%s) has no stock ledger history", v.SKU, v.ID)
			}
		}
	}
}

func TestStockLedgerInvariantUnderRandomOperations(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	skus := []string{"RND-A", "RND-B", "RND-C"}
	for i, sku := range skus {
		f.createProduct(t, sku, "Random "+sku, int64(1000+i*250), 8+i*3)
	}
	rng := rand.New(rand.NewSource(20261226))

	activeProducts := func() []domain.Product {
		t.Helper()
		products, err := f.products.List(ctx, "", false)
		if err != nil || len(products) == 0 {
			t.Fatalf("list products: len=%d err=%v", len(products), err)
		}
		return products
	}

	randomSKU := func() string { return skus[rng.Intn(len(skus))] }

	for step := 0; step < 140; step++ {
		switch rng.Intn(6) {
		case 0: // manual stock adjustment, including no-op zero
			products := activeProducts()
			p := products[rng.Intn(len(products))]
			v := p.Variants[rng.Intn(len(p.Variants))]
			delta := rng.Intn(19) - 9
			_, err := f.inventorySvc.AdjustVariantStock(ctx, v.ID, delta, "Property adjust", "seeded step")
			if err != nil && !errors.Is(err, domain.ErrInsufficientStock) {
				t.Fatalf("step %d manual adjust delta=%d stock=%d: %v", step, delta, v.StockQty, err)
			}

		case 1: // absolute stock edit from product form
			products := activeProducts()
			p := products[rng.Intn(len(products))]
			v := p.Variants[0]
			newStock := rng.Intn(16)
			_, err := f.erp.UpdateProduct(ctx, &domain.Product{
				ID: p.ID, Name: p.Name, Description: p.Description, IsActive: true,
				Variants: []domain.ProductVariant{{
					ID: v.ID, SKU: v.SKU, PriceCents: v.PriceCents,
					StockQty: newStock, IsActive: true,
				}},
			})
			if err != nil {
				t.Fatalf("step %d product stock edit to %d: %v", step, newStock, err)
			}

		case 2, 3: // place a random order
			lineCount := 1 + rng.Intn(2)
			lines := make([]domain.OrderLine, 0, lineCount)
			for i := 0; i < lineCount; i++ {
				lines = append(lines, domain.OrderLine{
					SKU: randomSKU(), Quantity: 1 + rng.Intn(4),
				})
			}
			_, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{Lines: lines})
			if err != nil && !errors.Is(err, domain.ErrInsufficientStock) {
				t.Fatalf("step %d place order: %v", step, err)
			}

		case 4: // edit a pending order's line items
			page, _, err := f.erp.ListOrders(ctx, "", "pending", 100, 0)
			if err != nil {
				t.Fatalf("step %d list pending orders: %v", step, err)
			}
			if len(page) == 0 {
				break
			}
			order, err := f.erp.GetOrder(ctx, page[rng.Intn(len(page))].ID)
			if err != nil {
				t.Fatalf("step %d load pending order: %v", step, err)
			}
			updates := make([]domain.OrderItemUpdate, 0, len(order.Items)+1)
			switch rng.Intn(5) {
			case 0: // no-op save
				for _, item := range order.Items {
					updates = append(updates, domain.OrderItemUpdate{ItemID: item.ID, Quantity: item.Quantity})
				}
			case 1: // change one quantity up or down
				for i, item := range order.Items {
					qty := item.Quantity
					if i == 0 {
						if rng.Intn(2) == 0 {
							qty++
						} else if qty > 1 {
							qty--
						}
					}
					updates = append(updates, domain.OrderItemUpdate{ItemID: item.ID, Quantity: qty})
				}
			case 2: // remove one line if at least two remain
				if len(order.Items) > 1 {
					skip := rng.Intn(len(order.Items))
					for i, item := range order.Items {
						if i == skip {
							continue
						}
						updates = append(updates, domain.OrderItemUpdate{ItemID: item.ID, Quantity: item.Quantity})
					}
				} else {
					item := order.Items[0]
					updates = append(updates, domain.OrderItemUpdate{ItemID: item.ID, Quantity: item.Quantity + 1})
				}
			case 3: // keep all lines and add one new line
				for _, item := range order.Items {
					updates = append(updates, domain.OrderItemUpdate{ItemID: item.ID, Quantity: item.Quantity})
				}
				updates = append(updates, domain.OrderItemUpdate{
					SKU: randomSKU(), Quantity: 1 + rng.Intn(4),
				})
			case 4: // impossible quantity to exercise full rollback
				for i, item := range order.Items {
					qty := item.Quantity
					if i == 0 {
						qty = 1_000_000
					}
					updates = append(updates, domain.OrderItemUpdate{ItemID: item.ID, Quantity: qty})
				}
			}
			_, err = f.erp.UpdateOrderItems(ctx, order.ID, updates)
			if err != nil && !errors.Is(err, domain.ErrInsufficientStock) {
				t.Fatalf("step %d update order items: %v", step, err)
			}

		case 5: // complete or cancel a pending order
			page, _, err := f.erp.ListOrders(ctx, "", "pending", 100, 0)
			if err != nil {
				t.Fatalf("step %d list pending orders: %v", step, err)
			}
			if len(page) == 0 {
				break
			}
			status := domain.OrderStatusCancelled
			if rng.Intn(2) == 0 {
				status = domain.OrderStatusCompleted
			}
			if _, err := f.erp.UpdateOrderStatus(ctx, page[rng.Intn(len(page))].ID, status); err != nil {
				t.Fatalf("step %d transition to %s: %v", step, status, err)
			}
		}

		assertStockLedgerInvariant(t, f)
	}

	// Persisted order totals must remain the sum of snapshotted lines + fee.
	page, _, err := f.erp.ListOrders(ctx, "", "", 200, 0)
	if err != nil {
		t.Fatalf("list all orders: %v", err)
	}
	for _, order := range page {
		full, err := f.erp.GetOrder(ctx, order.ID)
		if err != nil {
			t.Fatalf("load order %s: %v", order.ID, err)
		}
		var subtotal int64
		for _, item := range full.Items {
			subtotal += item.UnitPriceCents * int64(item.Quantity)
		}
		if len(full.Items) == 0 {
			t.Fatalf("order %s has no line items", full.ID)
		}
		if full.TotalCents != subtotal+full.DeliveryFeeCents {
			t.Fatalf("order %s total %d != subtotal %d + fee %d",
				full.ID, full.TotalCents, subtotal, full.DeliveryFeeCents)
		}
	}
	assertStockLedgerInvariant(t, f)
}

func TestStockLedgerSkipsNoOps(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	p := f.createProduct(t, "NOOP-1", "No-op Widget", 300, 5)
	variantID := p.Variants[0].ID
	count := func() int {
		t.Helper()
		movements, err := f.inventorySvc.ListStockMovements(ctx, variantID, 100)
		if err != nil {
			t.Fatalf("list movements: %v", err)
		}
		return len(movements)
	}
	if got := count(); got != 1 {
		t.Fatalf("expected one opening movement, got %d", got)
	}

	if _, err := f.inventorySvc.AdjustVariantStock(ctx, variantID, 0, "Restock", "no change"); err != nil {
		t.Fatalf("zero adjustment: %v", err)
	}
	if got := count(); got != 1 {
		t.Fatalf("zero adjustment logged a movement: count=%d", got)
	}

	if _, err := f.erp.UpdateProduct(ctx, &domain.Product{
		ID: p.ID, Name: p.Name, Description: p.Description, IsActive: true,
		Variants: []domain.ProductVariant{{
			ID: variantID, SKU: "NOOP-1", PriceCents: 300, StockQty: 5, IsActive: true,
		}},
	}); err != nil {
		t.Fatalf("unchanged stock product edit: %v", err)
	}
	if got := count(); got != 1 {
		t.Fatalf("unchanged stock edit logged a movement: count=%d", got)
	}

	order, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		Lines: []domain.OrderLine{{SKU: "NOOP-1", Quantity: 2}},
	})
	if err != nil {
		t.Fatalf("place order: %v", err)
	}
	if got := count(); got != 2 {
		t.Fatalf("order placement should log one movement, count=%d", got)
	}
	itemID := order.Items[0].ID
	if _, err := f.erp.UpdateOrderItems(ctx, order.ID, []domain.OrderItemUpdate{
		{ItemID: itemID, Quantity: 2},
	}); err != nil {
		t.Fatalf("no-op order item edit: %v", err)
	}
	if got := count(); got != 2 {
		t.Fatalf("no-op order item edit logged a movement: count=%d", got)
	}
	assertStockLedgerInvariant(t, f)
}

func TestConcurrentStockOperationsStayConsistent(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)

	// Last unit: two simultaneous orders, exactly one succeeds.
	orderProduct := f.createProduct(t, "RACE-ORDER", "Race Order Widget", 500, 1)
	start := make(chan struct{})
	results := make(chan error, 2)
	var orderWG sync.WaitGroup
	for i := 0; i < 2; i++ {
		orderWG.Add(1)
		go func() {
			defer orderWG.Done()
			<-start
			_, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
				Lines: []domain.OrderLine{{SKU: "RACE-ORDER", Quantity: 1}},
			})
			results <- err
		}()
	}
	close(start)
	orderWG.Wait()
	close(results)
	successes, insufficient := 0, 0
	for err := range results {
		switch {
		case err == nil:
			successes++
		case errors.Is(err, domain.ErrInsufficientStock):
			insufficient++
		default:
			t.Fatalf("unexpected concurrent order error: %v", err)
		}
	}
	if successes != 1 || insufficient != 1 {
		t.Fatalf("expected exactly one success and one insufficient stock, got success=%d insufficient=%d",
			successes, insufficient)
	}
	reloaded, _ := f.erp.GetProduct(ctx, orderProduct.ID)
	if reloaded.Variants[0].StockQty != 0 {
		t.Fatalf("last unit race left stock %d", reloaded.Variants[0].StockQty)
	}

	// Last unit: two simultaneous manual -1 adjustments, exactly one succeeds.
	adjustProduct := f.createProduct(t, "RACE-ADJUST", "Race Adjust Widget", 500, 1)
	adjustVariantID := adjustProduct.Variants[0].ID
	start2 := make(chan struct{})
	results2 := make(chan error, 2)
	var wg sync.WaitGroup
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start2
			_, err := f.inventorySvc.AdjustVariantStock(ctx, adjustVariantID, -1, "Correction", "race")
			results2 <- err
		}()
	}
	close(start2)
	wg.Wait()
	close(results2)
	adjustSuccesses, adjustInsufficient := 0, 0
	for err := range results2 {
		switch {
		case err == nil:
			adjustSuccesses++
		case errors.Is(err, domain.ErrInsufficientStock):
			adjustInsufficient++
		default:
			t.Fatalf("unexpected concurrent adjust error: %v", err)
		}
	}
	if adjustSuccesses != 1 || adjustInsufficient != 1 {
		t.Fatalf("adjust race: success=%d insufficient=%d", adjustSuccesses, adjustInsufficient)
	}

	// Concurrent absolute stock edit + manual adjustment must both serialize and
	// leave the ledger matching whichever operation ran last.
	mixedProduct := f.createProduct(t, "RACE-MIXED", "Race Mixed Widget", 500, 5)
	mixedVariantID := mixedProduct.Variants[0].ID
	start3 := make(chan struct{})
	results3 := make(chan error, 2)
	var wg3 sync.WaitGroup
	wg3.Add(2)
	go func() {
		defer wg3.Done()
		<-start3
		_, err := f.erp.UpdateProduct(ctx, &domain.Product{
			ID: mixedProduct.ID, Name: mixedProduct.Name, Description: mixedProduct.Description,
			IsActive: true,
			Variants: []domain.ProductVariant{{
				ID: mixedVariantID, SKU: "RACE-MIXED", PriceCents: 500, StockQty: 2, IsActive: true,
			}},
		})
		results3 <- err
	}()
	go func() {
		defer wg3.Done()
		<-start3
		_, err := f.inventorySvc.AdjustVariantStock(ctx, mixedVariantID, 3, "Restock", "race")
		results3 <- err
	}()
	close(start3)
	wg3.Wait()
	close(results3)
	for err := range results3 {
		if err != nil {
			t.Fatalf("mixed concurrency operation failed: %v", err)
		}
	}
	assertStockLedgerInvariant(t, f)

	// Ensure all concurrent-run variants remained fully consistent.
	all, err := f.erp.ListProducts(ctx, "", true)
	if err != nil {
		t.Fatalf("list products: %v", err)
	}
	for _, p := range all {
		switch p.ID {
		case orderProduct.ID, adjustProduct.ID, mixedProduct.ID:
			if len(p.Variants) != 1 {
				t.Fatalf("unexpected variants for %s: %+v", p.Name, p.Variants)
			}
		}
	}
}
