package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/meridien-engine/meridien-desktop/internal/domain"
)

// AddressFieldRepository persists user-managed custom address field definitions.
type AddressFieldRepository struct {
	store *Store
}

func NewAddressFieldRepository(s *Store) *AddressFieldRepository {
	return &AddressFieldRepository{store: s}
}

const addressFieldColumns = `id, name, field_type, required, enabled, sort_order, options, created_at, updated_at`

func scanAddressField(row rowScanner) (*domain.AddressFieldDefinition, error) {
	var (
		f          domain.AddressFieldDefinition
		fieldType  string
		required   int
		enabled    int
		optionsRaw string
		createdRaw string
		updatedRaw string
	)
	if err := row.Scan(&f.ID, &f.Name, &fieldType, &required, &enabled, &f.SortOrder, &optionsRaw, &createdRaw, &updatedRaw); err != nil {
		return nil, err
	}
	f.FieldType = domain.AddressFieldType(fieldType)
	f.Required = required != 0
	f.Enabled = enabled != 0
	f.Options = []string{}
	if optionsRaw != "" {
		if err := json.Unmarshal([]byte(optionsRaw), &f.Options); err != nil {
			return nil, fmt.Errorf("decode address field options: %w", err)
		}
	}
	if f.Options == nil {
		f.Options = []string{}
	}
	f.CreatedAt = parseTime(createdRaw)
	f.UpdatedAt = parseTime(updatedRaw)
	return &f, nil
}

func encodeOptions(options []string) (string, error) {
	if options == nil {
		options = []string{}
	}
	data, err := json.Marshal(options)
	if err != nil {
		return "", fmt.Errorf("encode address field options: %w", err)
	}
	return string(data), nil
}

func (r *AddressFieldRepository) List(ctx context.Context) ([]domain.AddressFieldDefinition, error) {
	rows, err := r.store.db.QueryContext(ctx,
		`SELECT `+addressFieldColumns+` FROM address_field_definitions ORDER BY sort_order ASC, created_at ASC`)
	if err != nil {
		return nil, fmt.Errorf("list address fields: %w", err)
	}
	defer rows.Close()

	fields := make([]domain.AddressFieldDefinition, 0)
	for rows.Next() {
		f, err := scanAddressField(rows)
		if err != nil {
			return nil, fmt.Errorf("scan address field: %w", err)
		}
		fields = append(fields, *f)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate address fields: %w", err)
	}
	return fields, nil
}

func (r *AddressFieldRepository) GetByID(ctx context.Context, id string) (*domain.AddressFieldDefinition, error) {
	row := r.store.db.QueryRowContext(ctx, `SELECT `+addressFieldColumns+` FROM address_field_definitions WHERE id = ?`, id)
	f, err := scanAddressField(row)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, domain.ErrNotFound
		}
		return nil, fmt.Errorf("get address field: %w", err)
	}
	return f, nil
}

func (r *AddressFieldRepository) Create(ctx context.Context, f *domain.AddressFieldDefinition) (*domain.AddressFieldDefinition, error) {
	now := time.Now().UTC()
	f.ID = uuid.NewString()
	f.CreatedAt = now
	f.UpdatedAt = now

	var created *domain.AddressFieldDefinition
	err := r.store.WithTx(ctx, func(tx *sql.Tx) error {
		if err := tx.QueryRowContext(ctx,
			`SELECT COALESCE(MAX(sort_order) + 1, 0) FROM address_field_definitions`,
		).Scan(&f.SortOrder); err != nil {
			return fmt.Errorf("next address field order: %w", err)
		}
		optionsRaw, err := encodeOptions(f.Options)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO address_field_definitions
				(id, name, field_type, required, enabled, sort_order, options, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			f.ID, f.Name, string(f.FieldType), boolToInt(f.Required), boolToInt(f.Enabled),
			f.SortOrder, optionsRaw, formatTime(f.CreatedAt), formatTime(f.UpdatedAt),
		); err != nil {
			return fmt.Errorf("create address field: %w", err)
		}
		created, err = scanAddressField(tx.QueryRowContext(ctx,
			`SELECT `+addressFieldColumns+` FROM address_field_definitions WHERE id = ?`, f.ID))
		return err
	})
	if err != nil {
		return nil, err
	}
	return created, nil
}

func (r *AddressFieldRepository) Update(ctx context.Context, f *domain.AddressFieldDefinition) (*domain.AddressFieldDefinition, error) {
	now := time.Now().UTC()
	f.UpdatedAt = now
	optionsRaw, err := encodeOptions(f.Options)
	if err != nil {
		return nil, err
	}
	var updated *domain.AddressFieldDefinition
	err = r.store.WithTx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `
			UPDATE address_field_definitions
			SET name = ?, field_type = ?, required = ?, enabled = ?, options = ?, updated_at = ?
			WHERE id = ?`,
			f.Name, string(f.FieldType), boolToInt(f.Required), boolToInt(f.Enabled),
			optionsRaw, formatTime(f.UpdatedAt), f.ID,
		)
		if err != nil {
			return fmt.Errorf("update address field: %w", err)
		}
		affected, err := res.RowsAffected()
		if err != nil {
			return fmt.Errorf("update address field rows: %w", err)
		}
		if affected == 0 {
			return domain.ErrNotFound
		}
		updated, err = scanAddressField(tx.QueryRowContext(ctx,
			`SELECT `+addressFieldColumns+` FROM address_field_definitions WHERE id = ?`, f.ID))
		return err
	})
	if err != nil {
		return nil, err
	}
	return updated, nil
}

func (r *AddressFieldRepository) HasValues(ctx context.Context, id string) (bool, error) {
	var exists int
	if err := r.store.db.QueryRowContext(ctx,
		`SELECT EXISTS (SELECT 1 FROM address_attribute_values WHERE field_id = ? AND value <> '')`, id,
	).Scan(&exists); err != nil {
		return false, fmt.Errorf("check address field values: %w", err)
	}
	return exists != 0, nil
}

// Remove deletes an unused field outright, or hides it (enabled = 0) when
// stored values exist so no customer data is lost.
func (r *AddressFieldRepository) Remove(ctx context.Context, id string) (bool, error) {
	var deleted bool
	err := r.store.WithTx(ctx, func(tx *sql.Tx) error {
		var exists int
		err := tx.QueryRowContext(ctx, `SELECT 1 FROM address_field_definitions WHERE id = ?`, id).Scan(&exists)
		if errors.Is(err, sql.ErrNoRows) {
			return domain.ErrNotFound
		}
		if err != nil {
			return fmt.Errorf("check address field: %w", err)
		}

		var hasValues int
		if err := tx.QueryRowContext(ctx,
			`SELECT EXISTS (SELECT 1 FROM address_attribute_values WHERE field_id = ? AND value <> '')`, id,
		).Scan(&hasValues); err != nil {
			return fmt.Errorf("check address field values: %w", err)
		}
		if hasValues != 0 {
			if _, err := tx.ExecContext(ctx,
				`UPDATE address_field_definitions SET enabled = 0, updated_at = ? WHERE id = ?`,
				formatTime(time.Now().UTC()), id,
			); err != nil {
				return fmt.Errorf("hide address field: %w", err)
			}
			deleted = false
			return nil
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM address_field_definitions WHERE id = ?`, id); err != nil {
			return fmt.Errorf("delete address field: %w", err)
		}
		deleted = true
		return nil
	})
	if err != nil {
		return false, err
	}
	return deleted, nil
}

func (r *AddressFieldRepository) Reorder(ctx context.Context, ids []string) error {
	nowRaw := formatTime(time.Now().UTC())
	return r.store.WithTx(ctx, func(tx *sql.Tx) error {
		for i, id := range ids {
			res, err := tx.ExecContext(ctx,
				`UPDATE address_field_definitions SET sort_order = ?, updated_at = ? WHERE id = ?`,
				i, nowRaw, id,
			)
			if err != nil {
				return fmt.Errorf("reorder address field: %w", err)
			}
			affected, err := res.RowsAffected()
			if err != nil {
				return fmt.Errorf("reorder address field rows: %w", err)
			}
			if affected == 0 {
				return domain.ErrNotFound
			}
		}
		return nil
	})
}
