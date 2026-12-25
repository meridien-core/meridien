// Package analytics exposes dashboard aggregations over orders and products.
package analytics

import (
	"context"
	"fmt"

	"github.com/meridien-engine/meridien-desktop/internal/domain"
)

const (
	DefaultLowStockThreshold = 5
	DefaultRevenueDays       = 7
	MaxRevenueDays           = 90
)

type Service struct {
	repo domain.AnalyticsRepository
}

func NewService(repo domain.AnalyticsRepository) *Service {
	return &Service{repo: repo}
}

func (s *Service) Overview(ctx context.Context, lowStockThreshold int) (*domain.Overview, error) {
	if lowStockThreshold < 0 {
		return nil, fmt.Errorf("%w: low stock threshold cannot be negative", domain.ErrInvalidSettings)
	}
	if lowStockThreshold == 0 {
		lowStockThreshold = DefaultLowStockThreshold
	}
	return s.repo.Overview(ctx, lowStockThreshold)
}

func (s *Service) RevenueSeries(ctx context.Context, days int) ([]domain.RevenuePoint, error) {
	if days <= 0 {
		days = DefaultRevenueDays
	}
	if days > MaxRevenueDays {
		days = MaxRevenueDays
	}
	return s.repo.RevenueSeries(ctx, days)
}

func (s *Service) LowStock(ctx context.Context, threshold int) ([]domain.LowStockItem, error) {
	if threshold < 0 {
		return nil, fmt.Errorf("%w: low stock threshold cannot be negative", domain.ErrInvalidSettings)
	}
	if threshold == 0 {
		threshold = DefaultLowStockThreshold
	}
	return s.repo.LowStock(ctx, threshold)
}
