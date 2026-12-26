package store_test

import (
	"context"
	"testing"

	"github.com/meridien-engine/meridien-desktop/internal/domain"
)

func TestInventoryRepositoryLevelsAndReconciliation(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)

	p := f.createProduct(t, "WIDGET-1", "Widget", 1500, 5)
	variantID := p.Variants[0].ID

	items, err := f.inventorySvc.List(ctx, "", false)
	if err != nil {
		t.Fatalf("list inventory: %v", err)
	}
	if len(items) != 1 {
		t.Fatalf("expected 1 inventory item, got %d", len(items))
	}
	item := items[0]
	if item.VariantID != variantID || item.ProductID != p.ID || item.SKU != "WIDGET-1" ||
		item.StockQty != 5 || item.LedgerQty != 5 || !item.Reconciled() {
		t.Fatalf("unexpected inventory item: %+v", item)
	}

	if _, err := f.inventorySvc.AdjustVariantStock(ctx, variantID, 2, "Restock", "delivery"); err != nil {
		t.Fatalf("adjust: %v", err)
	}
	items, err = f.inventorySvc.List(ctx, "widget", false)
	if err != nil || len(items) != 1 {
		t.Fatalf("list filtered inventory: %+v, %v", items, err)
	}
	if items[0].StockQty != 7 || items[0].LedgerQty != 7 || !items[0].Reconciled() {
		t.Fatalf("stock and ledger not updated together: %+v", items[0])
	}

	// Inactive catalog entries stay hidden by default and appear when requested.
	f.updateSimpleProduct(t, p, "WIDGET-1", "Widget", "test product", 1500, false)
	activeOnly, err := f.inventorySvc.List(ctx, "", false)
	if err != nil || len(activeOnly) != 0 {
		t.Fatalf("expected inactive product to be hidden: %+v, %v", activeOnly, err)
	}
	withInactive, err := f.inventorySvc.List(ctx, "", true)
	if err != nil || len(withInactive) != 1 || withInactive[0].ProductActive {
		t.Fatalf("expected inactive product with includeInactive: %+v, %v", withInactive, err)
	}
}

func TestInventoryRepositoryMovementFilters(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)

	p := f.createProduct(t, "WIDGET-1", "Widget", 1500, 5)
	variantID := p.Variants[0].ID
	if _, err := f.inventorySvc.AdjustVariantStock(ctx, variantID, 2, "Restock", "supplier delivery"); err != nil {
		t.Fatalf("adjust: %v", err)
	}
	other := f.createProduct(t, "GADGET-1", "Gadget", 900, 3)

	all, err := f.inventorySvc.SearchMovements(ctx, domain.StockMovementFilter{})
	if err != nil || len(all) != 3 {
		t.Fatalf("all movements: len=%d, err=%v", len(all), err)
	}

	manual, err := f.inventorySvc.SearchMovements(ctx, domain.StockMovementFilter{Source: "manual_adjust"})
	if err != nil || len(manual) != 1 || manual[0].SKU != "WIDGET-1" || manual[0].Delta != 2 {
		t.Fatalf("manual source filter: %+v, %v", manual, err)
	}

	byQuery, err := f.inventorySvc.SearchMovements(ctx, domain.StockMovementFilter{Query: "SUPPLIER"})
	if err != nil || len(byQuery) != 1 || byQuery[0].Note != "supplier delivery" {
		t.Fatalf("query filter: %+v, %v", byQuery, err)
	}

	byVariant, err := f.inventorySvc.SearchMovements(ctx, domain.StockMovementFilter{VariantID: other.Variants[0].ID})
	if err != nil || len(byVariant) != 1 || byVariant[0].SKU != "GADGET-1" || byVariant[0].Source != domain.StockSourceOpening {
		t.Fatalf("variant filter: %+v, %v", byVariant, err)
	}

	limited, err := f.inventorySvc.SearchMovements(ctx, domain.StockMovementFilter{Limit: 2})
	if err != nil || len(limited) != 2 {
		t.Fatalf("limit filter: len=%d, err=%v", len(limited), err)
	}
}
