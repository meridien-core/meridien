package analytics_test

import (
	"context"
	"errors"
	"testing"

	"github.com/meridien-engine/meridien-desktop/internal/analytics"
	"github.com/meridien-engine/meridien-desktop/internal/domain"
)

type stubRepo struct {
	threshold int
	days      int
	overview  *domain.Overview
}

func (s *stubRepo) Overview(_ context.Context, threshold int) (*domain.Overview, error) {
	s.threshold = threshold
	if s.overview != nil {
		return s.overview, nil
	}
	return &domain.Overview{LowStockThreshold: threshold}, nil
}
func (s *stubRepo) RevenueSeries(_ context.Context, days int) ([]domain.RevenuePoint, error) {
	s.days = days
	return nil, nil
}
func (s *stubRepo) LowStock(_ context.Context, threshold int) ([]domain.LowStockItem, error) {
	s.threshold = threshold
	return nil, nil
}

func TestDefaultsAndBounds(t *testing.T) {
	ctx := context.Background()
	repo := &stubRepo{}
	svc := analytics.NewService(repo)

	if _, err := svc.Overview(ctx, -1); !errors.Is(err, domain.ErrInvalidSettings) {
		t.Fatalf("expected ErrInvalidSettings for negative threshold, got %v", err)
	}
	if _, err := svc.Overview(ctx, 0); err != nil || repo.threshold != analytics.DefaultLowStockThreshold {
		t.Fatalf("expected default threshold %d, got %d (err %v)", analytics.DefaultLowStockThreshold, repo.threshold, err)
	}
	if _, err := svc.Overview(ctx, 9); err != nil || repo.threshold != 9 {
		t.Fatalf("expected threshold 9, got %d (err %v)", repo.threshold, err)
	}
	if _, err := svc.RevenueSeries(ctx, 0); err != nil || repo.days != analytics.DefaultRevenueDays {
		t.Fatalf("expected default days %d, got %d (err %v)", analytics.DefaultRevenueDays, repo.days, err)
	}
	if _, err := svc.RevenueSeries(ctx, 1000); err != nil || repo.days != analytics.MaxRevenueDays {
		t.Fatalf("expected clamped days %d, got %d (err %v)", analytics.MaxRevenueDays, repo.days, err)
	}
	if _, err := svc.RevenueSeries(ctx, 14); err != nil || repo.days != 14 {
		t.Fatalf("expected days 14, got %d (err %v)", repo.days, err)
	}
	if _, err := svc.LowStock(ctx, -5); !errors.Is(err, domain.ErrInvalidSettings) {
		t.Fatalf("expected ErrInvalidSettings for negative low-stock threshold, got %v", err)
	}
	if _, err := svc.LowStock(ctx, 0); err != nil || repo.threshold != analytics.DefaultLowStockThreshold {
		t.Fatalf("expected default low-stock threshold, got %d (err %v)", repo.threshold, err)
	}
}
