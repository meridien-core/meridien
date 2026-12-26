// Package inventory implements stock queries, manual adjustments and audit
// ledger access. Order placement and product edits record stock movements in
// the same database transaction; this package owns the inventory workspace.
package inventory

import (
	"context"
	"strings"

	"github.com/meridien-engine/meridien-desktop/internal/domain"
)

type Service struct {
	repo domain.InventoryRepository
}

func NewService(repo domain.InventoryRepository) *Service {
	return &Service{repo: repo}
}

func (s *Service) List(ctx context.Context, query string, includeInactive bool) ([]domain.InventoryItem, error) {
	return s.repo.ListInventory(ctx, strings.TrimSpace(query), includeInactive)
}

// AdjustVariantStock applies an explicit stock delta to one sellable variant
// and records the reason/note in the stock audit ledger.
func (s *Service) AdjustVariantStock(ctx context.Context, variantID string, delta int, reason, note string) (*domain.Product, error) {
	if strings.TrimSpace(variantID) == "" {
		return nil, domain.ErrNotFound
	}
	reason = strings.TrimSpace(reason)
	note = strings.TrimSpace(note)
	if reason == "" {
		reason = "Manual adjustment"
	}
	reason = truncateRunes(reason, 100)
	note = truncateRunes(note, 500)
	return s.repo.AdjustVariantStock(ctx, strings.TrimSpace(variantID), delta, reason, note)
}

func truncateRunes(value string, max int) string {
	runes := []rune(value)
	if len(runes) <= max {
		return value
	}
	return string(runes[:max])
}

// ListStockMovements returns the stock audit ledger newest first. An empty
// variantID lists every movement; history survives archival/removal.
func (s *Service) ListStockMovements(ctx context.Context, variantID string, limit int) ([]domain.StockMovement, error) {
	if limit <= 0 {
		limit = 100
	}
	if limit > 500 {
		limit = 500
	}
	return s.repo.ListStockMovements(ctx, strings.TrimSpace(variantID), limit)
}

// SearchMovements lists ledger rows with variant, text and source filters.
func (s *Service) SearchMovements(ctx context.Context, filter domain.StockMovementFilter) ([]domain.StockMovement, error) {
	filter.VariantID = strings.TrimSpace(filter.VariantID)
	filter.Query = strings.TrimSpace(filter.Query)
	filter.Source = strings.ToLower(strings.TrimSpace(filter.Source))
	if filter.Limit <= 0 {
		filter.Limit = 100
	}
	if filter.Limit > 500 {
		filter.Limit = 500
	}
	return s.repo.ListMovements(ctx, filter)
}
