package inventory_test

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/meridien-engine/meridien-desktop/internal/domain"
	"github.com/meridien-engine/meridien-desktop/internal/inventory"
)

type stubInventoryRepo struct {
	listQuery       string
	listInactive    bool
	adjustedVariant string
	adjustedDelta   int
	adjustedReason  string
	adjustedNote    string
	movementVariant string
	movementLimit   int
	searchFilter    domain.StockMovementFilter
}

func (s *stubInventoryRepo) ListInventory(_ context.Context, query string, includeInactive bool) ([]domain.InventoryItem, error) {
	s.listQuery = query
	s.listInactive = includeInactive
	return nil, nil
}

func (s *stubInventoryRepo) AdjustVariantStock(_ context.Context, variantID string, delta int, reason, note string) (*domain.Product, error) {
	s.adjustedVariant = variantID
	s.adjustedDelta = delta
	s.adjustedReason = reason
	s.adjustedNote = note
	return &domain.Product{ID: "p1"}, nil
}

func (s *stubInventoryRepo) ListStockMovements(_ context.Context, variantID string, limit int) ([]domain.StockMovement, error) {
	s.movementVariant = variantID
	s.movementLimit = limit
	return nil, nil
}

func (s *stubInventoryRepo) ListMovements(_ context.Context, filter domain.StockMovementFilter) ([]domain.StockMovement, error) {
	s.searchFilter = filter
	return nil, nil
}

func TestInventoryServiceListAndAdjust(t *testing.T) {
	ctx := context.Background()
	repo := &stubInventoryRepo{}
	svc := inventory.NewService(repo)

	if _, err := svc.List(ctx, "  widget  ", true); err != nil {
		t.Fatalf("list: %v", err)
	}
	if repo.listQuery != "widget" || !repo.listInactive {
		t.Fatalf("list args not normalized: %q %v", repo.listQuery, repo.listInactive)
	}

	if _, err := svc.AdjustVariantStock(ctx, "  ", 3, "Restock", ""); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("blank variant: expected ErrNotFound, got %v", err)
	}
	if _, err := svc.AdjustVariantStock(ctx, " v1 ", 3, " Restock ", " box "); err != nil {
		t.Fatalf("adjust: %v", err)
	}
	if repo.adjustedVariant != "v1" || repo.adjustedDelta != 3 || repo.adjustedReason != "Restock" || repo.adjustedNote != "box" {
		t.Fatalf("adjust args not normalized: %+v", repo)
	}
	if _, err := svc.AdjustVariantStock(ctx, "v1", 1, "", ""); err != nil {
		t.Fatalf("adjust default reason: %v", err)
	}
	if repo.adjustedReason != "Manual adjustment" {
		t.Fatalf("expected default reason, got %q", repo.adjustedReason)
	}
	longReason := strings.Repeat("r", 140)
	if _, err := svc.AdjustVariantStock(ctx, "v1", 1, longReason, strings.Repeat("n", 600)); err != nil {
		t.Fatalf("adjust truncation: %v", err)
	}
	if len(repo.adjustedReason) != 100 || len(repo.adjustedNote) != 500 {
		t.Fatalf("expected truncation, got reason=%d note=%d", len(repo.adjustedReason), len(repo.adjustedNote))
	}
}

func TestInventoryServiceMovementsAndFilters(t *testing.T) {
	ctx := context.Background()
	repo := &stubInventoryRepo{}
	svc := inventory.NewService(repo)

	if _, err := svc.ListStockMovements(ctx, " v1 ", 0); err != nil {
		t.Fatalf("list movements: %v", err)
	}
	if repo.movementVariant != "v1" || repo.movementLimit != 100 {
		t.Fatalf("movement defaults not applied: %q %d", repo.movementVariant, repo.movementLimit)
	}
	if _, err := svc.ListStockMovements(ctx, "", 9999); err != nil {
		t.Fatalf("list cap: %v", err)
	}
	if repo.movementLimit != 500 {
		t.Fatalf("expected cap 500, got %d", repo.movementLimit)
	}

	if _, err := svc.SearchMovements(ctx, domain.StockMovementFilter{
		VariantID: " v1 ", Query: "  widget ", Source: "  MANUAL_ADJUST ", Limit: 0,
	}); err != nil {
		t.Fatalf("search: %v", err)
	}
	f := repo.searchFilter
	if f.VariantID != "v1" || f.Query != "widget" || f.Source != "manual_adjust" || f.Limit != 100 {
		t.Fatalf("filter not normalized: %+v", f)
	}
	if _, err := svc.SearchMovements(ctx, domain.StockMovementFilter{Limit: 9999}); err != nil {
		t.Fatalf("search cap: %v", err)
	}
	if repo.searchFilter.Limit != 500 {
		t.Fatalf("expected search cap 500, got %d", repo.searchFilter.Limit)
	}
}
