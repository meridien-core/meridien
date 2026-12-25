package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/meridien-engine/meridien-desktop/internal/domain"
)

type ProductRepository struct {
	store *Store
}

func NewProductRepository(s *Store) *ProductRepository {
	return &ProductRepository{store: s}
}

const productColumns = `id, sku, name, description, price_cents, stock_qty, is_active, created_at, updated_at`

type rowScanner interface {
	Scan(dest ...any) error
}

func scanProduct(row rowScanner) (*domain.Product, error) {
	var (
		p          domain.Product
		active     int
		createdRaw string
		updatedRaw string
	)
	if err := row.Scan(
		&p.ID, &p.SKU, &p.Name, &p.Description, &p.PriceCents, &p.StockQty,
		&active, &createdRaw, &updatedRaw,
	); err != nil {
		return nil, err
	}
	p.IsActive = active != 0
	p.CreatedAt = parseTime(createdRaw)
	p.UpdatedAt = parseTime(updatedRaw)
	return &p, nil
}

func (r *ProductRepository) List(ctx context.Context, query string, includeInactive bool) ([]domain.Product, error) {
	sqlQuery := `SELECT ` + productColumns + ` FROM products WHERE deleted_at IS NULL`
	args := make([]any, 0, 2)
	if !includeInactive {
		sqlQuery += ` AND is_active = 1`
	}
	if query != "" {
		sqlQuery += ` AND (lower(sku) LIKE ? OR lower(name) LIKE ?)`
		like := "%" + strings.ToLower(query) + "%"
		args = append(args, like, like)
	}
	sqlQuery += ` ORDER BY name COLLATE NOCASE ASC, sku COLLATE NOCASE ASC`

	rows, err := r.store.db.QueryContext(ctx, sqlQuery, args...)
	if err != nil {
		return nil, fmt.Errorf("list products: %w", err)
	}
	defer rows.Close()

	products := make([]domain.Product, 0)
	for rows.Next() {
		p, err := scanProduct(rows)
		if err != nil {
			return nil, fmt.Errorf("scan product: %w", err)
		}
		products = append(products, *p)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate products: %w", err)
	}
	return products, nil
}

func (r *ProductRepository) GetByID(ctx context.Context, id string) (*domain.Product, error) {
	return getProductByID(ctx, r.store.db, id)
}

func getProductByID(ctx context.Context, q DBTX, id string) (*domain.Product, error) {
	row := q.QueryRowContext(ctx, `SELECT `+productColumns+` FROM products WHERE id = ? AND deleted_at IS NULL`, id)
	p, err := scanProduct(row)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, domain.ErrNotFound
		}
		return nil, fmt.Errorf("get product: %w", err)
	}
	return p, nil
}

func (r *ProductRepository) GetBySKU(ctx context.Context, sku string) (*domain.Product, error) {
	return getProductBySKU(ctx, r.store.db, sku)
}

func getProductBySKU(ctx context.Context, q DBTX, sku string) (*domain.Product, error) {
	row := q.QueryRowContext(ctx, `SELECT `+productColumns+` FROM products WHERE sku = ? COLLATE NOCASE AND deleted_at IS NULL LIMIT 1`, sku)
	p, err := scanProduct(row)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, domain.ErrNotFound
		}
		return nil, fmt.Errorf("get product by sku: %w", err)
	}
	return p, nil
}

func (r *ProductRepository) Create(ctx context.Context, p *domain.Product) (*domain.Product, error) {
	now := time.Now().UTC()
	p.ID = uuid.NewString()
	p.CreatedAt = now
	p.UpdatedAt = now

	if _, err := r.store.db.ExecContext(ctx, `
		INSERT INTO products (id, sku, name, description, price_cents, stock_qty, is_active, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		p.ID, p.SKU, p.Name, p.Description, p.PriceCents, p.StockQty, boolToInt(p.IsActive),
		formatTime(now), formatTime(now),
	); err != nil {
		if isUniqueErr(err) {
			return nil, fmt.Errorf("%w: SKU %q already exists", domain.ErrDuplicateSKU, p.SKU)
		}
		return nil, fmt.Errorf("create product: %w", err)
	}
	return p, nil
}

func (r *ProductRepository) Update(ctx context.Context, p *domain.Product) (*domain.Product, error) {
	var updated *domain.Product
	err := r.store.WithTx(ctx, func(tx *sql.Tx) error {
		if _, err := getProductByID(ctx, tx, p.ID); err != nil {
			return err
		}

		var existingID string
		err := tx.QueryRowContext(ctx,
			`SELECT id FROM products WHERE lower(sku) = lower(?) AND id != ? AND deleted_at IS NULL LIMIT 1`,
			p.SKU, p.ID,
		).Scan(&existingID)
		if err == nil {
			return fmt.Errorf("%w: SKU %q already exists", domain.ErrDuplicateSKU, p.SKU)
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return fmt.Errorf("check duplicate sku: %w", err)
		}

		now := time.Now().UTC()
		if _, err := tx.ExecContext(ctx, `
			UPDATE products
			SET sku = ?, name = ?, description = ?, price_cents = ?, is_active = ?, updated_at = ?
			WHERE id = ? AND deleted_at IS NULL`,
			p.SKU, p.Name, p.Description, p.PriceCents, boolToInt(p.IsActive), formatTime(now), p.ID,
		); err != nil {
			if isUniqueErr(err) {
				return fmt.Errorf("%w: SKU %q already exists", domain.ErrDuplicateSKU, p.SKU)
			}
			return fmt.Errorf("update product: %w", err)
		}

		updated, err = getProductByID(ctx, tx, p.ID)
		return err
	})
	if err != nil {
		return nil, err
	}
	return updated, nil
}

func (r *ProductRepository) Archive(ctx context.Context, id string) error {
	now := formatTime(time.Now().UTC())
	res, err := r.store.db.ExecContext(ctx,
		`UPDATE products SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL`,
		now, now, id,
	)
	if err != nil {
		return fmt.Errorf("archive product: %w", err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("archive product: %w", err)
	}
	if affected == 0 {
		return domain.ErrNotFound
	}
	return nil
}

func (r *ProductRepository) AdjustStock(ctx context.Context, id string, delta int) (*domain.Product, error) {
	var updated *domain.Product
	err := r.store.WithTx(ctx, func(tx *sql.Tx) error {
		existing, err := getProductByID(ctx, tx, id)
		if err != nil {
			return err
		}
		if existing.StockQty+delta < 0 {
			return fmt.Errorf("%w: stock for %q cannot go below zero", domain.ErrInsufficientStock, existing.SKU)
		}
		now := formatTime(time.Now().UTC())
		res, err := tx.ExecContext(ctx, `
			UPDATE products
			SET stock_qty = stock_qty + ?, updated_at = ?
			WHERE id = ? AND deleted_at IS NULL AND stock_qty + ? >= 0`,
			delta, now, id, delta,
		)
		if err != nil {
			return fmt.Errorf("adjust stock: %w", err)
		}
		affected, err := res.RowsAffected()
		if err != nil {
			return fmt.Errorf("adjust stock: %w", err)
		}
		if affected == 0 {
			return fmt.Errorf("%w: stock for %q cannot go below zero", domain.ErrInsufficientStock, existing.SKU)
		}
		updated, err = getProductByID(ctx, tx, id)
		return err
	})
	if err != nil {
		return nil, err
	}
	return updated, nil
}
