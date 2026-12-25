package store

import (
	"context"
	"database/sql"
	"fmt"
	"strconv"
	"strings"

	"github.com/meridien-engine/meridien-desktop/internal/domain"
)

type SettingsRepository struct {
	store *Store
}

func NewSettingsRepository(s *Store) *SettingsRepository {
	return &SettingsRepository{store: s}
}

func (r *SettingsRepository) Get(ctx context.Context) (*domain.Settings, error) {
	rows, err := r.store.db.QueryContext(ctx, `SELECT key, value FROM settings`)
	if err != nil {
		return nil, fmt.Errorf("get settings: %w", err)
	}
	defer rows.Close()

	values := map[string]string{}
	for rows.Next() {
		var key, value string
		if err := rows.Scan(&key, &value); err != nil {
			return nil, fmt.Errorf("scan setting: %w", err)
		}
		values[key] = value
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate settings: %w", err)
	}

	settings := &domain.Settings{
		BusinessName:      "My Business",
		Currency:          "USD",
		LowStockThreshold: 5,
	}
	if v := strings.TrimSpace(values["business_name"]); v != "" {
		settings.BusinessName = v
	}
	if v := strings.ToUpper(strings.TrimSpace(values["currency"])); len(v) == 3 {
		settings.Currency = v
	}
	if v, err := strconv.Atoi(strings.TrimSpace(values["low_stock_threshold"])); err == nil && v >= 0 {
		settings.LowStockThreshold = v
	}
	return settings, nil
}

func (r *SettingsRepository) Save(ctx context.Context, s *domain.Settings) (*domain.Settings, error) {
	if s == nil {
		return nil, fmt.Errorf("%w: settings are required", domain.ErrInvalidSettings)
	}
	clean := &domain.Settings{
		BusinessName:      strings.TrimSpace(s.BusinessName),
		Currency:          strings.ToUpper(strings.TrimSpace(s.Currency)),
		LowStockThreshold: s.LowStockThreshold,
	}
	if clean.BusinessName == "" {
		return nil, fmt.Errorf("%w: business name is required", domain.ErrInvalidSettings)
	}
	if len(clean.BusinessName) > 255 {
		return nil, fmt.Errorf("%w: business name must be at most 255 characters", domain.ErrInvalidSettings)
	}
	if len(clean.Currency) != 3 {
		return nil, fmt.Errorf("%w: currency must be a 3-letter code", domain.ErrInvalidSettings)
	}
	for _, ch := range clean.Currency {
		if ch < 'A' || ch > 'Z' {
			return nil, fmt.Errorf("%w: currency must be a 3-letter code", domain.ErrInvalidSettings)
		}
	}
	if clean.LowStockThreshold < 0 {
		return nil, fmt.Errorf("%w: low stock threshold cannot be negative", domain.ErrInvalidSettings)
	}

	err := r.store.WithTx(ctx, func(tx *sql.Tx) error {
		entries := map[string]string{
			"business_name":       clean.BusinessName,
			"currency":            clean.Currency,
			"low_stock_threshold": strconv.Itoa(clean.LowStockThreshold),
		}
		for key, value := range entries {
			if _, err := tx.ExecContext(ctx, `
				INSERT INTO settings (key, value) VALUES (?, ?)
				ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
				key, value,
			); err != nil {
				return fmt.Errorf("save setting %q: %w", key, err)
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return clean, nil
}
