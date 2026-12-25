package store

import (
	"context"
	"database/sql"
	"encoding/json"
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

const productColumns = `id, name, description, options_json, is_active, created_at, updated_at`

const variantColumns = `id, product_id, label, options_json, sku, price_cents, stock_qty, is_active, sort_order, created_at, updated_at`

type rowScanner interface {
	Scan(dest ...any) error
}

func scanProduct(row rowScanner) (*domain.Product, error) {
	var (
		p          domain.Product
		optionsRaw string
		active     int
		createdRaw string
		updatedRaw string
	)
	if err := row.Scan(
		&p.ID, &p.Name, &p.Description, &optionsRaw, &active, &createdRaw, &updatedRaw,
	); err != nil {
		return nil, err
	}
	options := make([]domain.ProductOption, 0)
	if strings.TrimSpace(optionsRaw) != "" {
		if err := json.Unmarshal([]byte(optionsRaw), &options); err != nil {
			return nil, fmt.Errorf("decode product options: %w", err)
		}
		if options == nil {
			options = make([]domain.ProductOption, 0)
		}
	}
	for i := range options {
		if options[i].Values == nil {
			options[i].Values = make([]string, 0)
		}
	}
	p.Options = options
	p.IsActive = active != 0
	p.CreatedAt = parseTime(createdRaw)
	p.UpdatedAt = parseTime(updatedRaw)
	p.Variants = make([]domain.ProductVariant, 0)
	return &p, nil
}

func scanVariant(row rowScanner) (*domain.ProductVariant, error) {
	var (
		v          domain.ProductVariant
		optionsRaw string
		active     int
		createdRaw string
		updatedRaw string
	)
	if err := row.Scan(
		&v.ID, &v.ProductID, &v.Label, &optionsRaw, &v.SKU, &v.PriceCents,
		&v.StockQty, &active, &v.SortOrder, &createdRaw, &updatedRaw,
	); err != nil {
		return nil, err
	}
	options := make(map[string]string)
	if strings.TrimSpace(optionsRaw) != "" {
		if err := json.Unmarshal([]byte(optionsRaw), &options); err != nil {
			return nil, fmt.Errorf("decode variant options: %w", err)
		}
		if options == nil {
			options = make(map[string]string)
		}
	}
	v.Options = options
	v.IsActive = active != 0
	v.CreatedAt = parseTime(createdRaw)
	v.UpdatedAt = parseTime(updatedRaw)
	return &v, nil
}

func loadVariants(ctx context.Context, q DBTX, productID string) ([]domain.ProductVariant, error) {
	rows, err := q.QueryContext(ctx,
		`SELECT `+variantColumns+` FROM product_variants
		 WHERE product_id = ? AND deleted_at IS NULL
		 ORDER BY sort_order ASC, created_at ASC`, productID)
	if err != nil {
		return nil, fmt.Errorf("list product variants: %w", err)
	}
	defer rows.Close()

	variants := make([]domain.ProductVariant, 0)
	for rows.Next() {
		v, err := scanVariant(rows)
		if err != nil {
			return nil, fmt.Errorf("scan product variant: %w", err)
		}
		variants = append(variants, *v)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate product variants: %w", err)
	}
	return variants, nil
}

func attachVariants(ctx context.Context, q DBTX, p *domain.Product) error {
	variants, err := loadVariants(ctx, q, p.ID)
	if err != nil {
		return err
	}
	p.Variants = variants
	total := 0
	for _, v := range variants {
		if v.IsActive {
			total += v.StockQty
		}
	}
	p.StockQty = total
	return nil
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
	if err := attachVariants(ctx, q, p); err != nil {
		return nil, err
	}
	return p, nil
}

// getActiveVariantBySKU loads one sellable variant together with its parent
// product. Used by checkout to resolve SKU -> variant price and stock.
func getActiveVariantBySKU(ctx context.Context, q DBTX, sku string) (*domain.ProductVariant, *domain.Product, error) {
	row := q.QueryRowContext(ctx, `
		SELECT
			v.id, v.product_id, v.label, v.options_json, v.sku, v.price_cents,
			v.stock_qty, v.is_active, v.sort_order, v.created_at, v.updated_at,
			p.id, p.name, p.description, p.options_json, p.is_active, p.created_at, p.updated_at
		FROM product_variants v
		JOIN products p ON p.id = v.product_id
		WHERE v.sku = ? COLLATE NOCASE AND v.deleted_at IS NULL AND p.deleted_at IS NULL
		LIMIT 1`, sku)

	var (
		v           domain.ProductVariant
		vOptionsRaw string
		vActive     int
		vCreatedRaw string
		vUpdatedRaw string
		p           domain.Product
		pOptionsRaw string
		pActive     int
		pCreatedRaw string
		pUpdatedRaw string
	)
	if err := row.Scan(
		&v.ID, &v.ProductID, &v.Label, &vOptionsRaw, &v.SKU, &v.PriceCents,
		&v.StockQty, &vActive, &v.SortOrder, &vCreatedRaw, &vUpdatedRaw,
		&p.ID, &p.Name, &p.Description, &pOptionsRaw, &pActive, &pCreatedRaw, &pUpdatedRaw,
	); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, nil, domain.ErrNotFound
		}
		return nil, nil, fmt.Errorf("get variant by sku: %w", err)
	}
	vOptions := make(map[string]string)
	if strings.TrimSpace(vOptionsRaw) != "" {
		if err := json.Unmarshal([]byte(vOptionsRaw), &vOptions); err != nil {
			return nil, nil, fmt.Errorf("decode variant options: %w", err)
		}
	}
	if vOptions == nil {
		vOptions = make(map[string]string)
	}
	v.Options = vOptions
	v.IsActive = vActive != 0
	v.CreatedAt = parseTime(vCreatedRaw)
	v.UpdatedAt = parseTime(vUpdatedRaw)

	pOptions := make([]domain.ProductOption, 0)
	if strings.TrimSpace(pOptionsRaw) != "" {
		if err := json.Unmarshal([]byte(pOptionsRaw), &pOptions); err != nil {
			return nil, nil, fmt.Errorf("decode product options: %w", err)
		}
	}
	if pOptions == nil {
		pOptions = make([]domain.ProductOption, 0)
	}
	p.Options = pOptions
	p.IsActive = pActive != 0
	p.CreatedAt = parseTime(pCreatedRaw)
	p.UpdatedAt = parseTime(pUpdatedRaw)
	return &v, &p, nil
}

func (r *ProductRepository) List(ctx context.Context, query string, includeInactive bool) ([]domain.Product, error) {
	sqlQuery := `SELECT ` + productColumns + ` FROM products WHERE deleted_at IS NULL`
	args := make([]any, 0, 4)
	if !includeInactive {
		sqlQuery += ` AND is_active = 1`
	}
	if query != "" {
		sqlQuery += ` AND (
			lower(name) LIKE ? OR lower(description) LIKE ? OR lower(options_json) LIKE ?
			OR EXISTS (
				SELECT 1 FROM product_variants v
				WHERE v.product_id = products.id AND v.deleted_at IS NULL
				  AND (lower(v.sku) LIKE ? OR lower(v.label) LIKE ?)
			)
		)`
		like := "%" + strings.ToLower(query) + "%"
		args = append(args, like, like, like, like, like)
	}
	sqlQuery += ` ORDER BY name COLLATE NOCASE ASC`

	rows, err := r.store.db.QueryContext(ctx, sqlQuery, args...)
	if err != nil {
		return nil, fmt.Errorf("list products: %w", err)
	}
	products := make([]domain.Product, 0)
	for rows.Next() {
		p, err := scanProduct(rows)
		if err != nil {
			rows.Close()
			return nil, fmt.Errorf("scan product: %w", err)
		}
		products = append(products, *p)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, fmt.Errorf("iterate products: %w", err)
	}
	if err := rows.Close(); err != nil {
		return nil, fmt.Errorf("close products: %w", err)
	}
	for i := range products {
		if err := attachVariants(ctx, r.store.db, &products[i]); err != nil {
			return nil, err
		}
	}
	return products, nil
}

func (r *ProductRepository) GetByID(ctx context.Context, id string) (*domain.Product, error) {
	return getProductByID(ctx, r.store.db, id)
}

func ensureVariantSKUAvailable(ctx context.Context, q DBTX, sku, excludeID string) error {
	var existing string
	err := q.QueryRowContext(ctx,
		`SELECT sku FROM product_variants
		 WHERE lower(sku) = lower(?) AND deleted_at IS NULL AND id != ? LIMIT 1`,
		sku, excludeID,
	).Scan(&existing)
	if err == nil {
		return fmt.Errorf("%w: SKU %q already exists", domain.ErrDuplicateSKU, sku)
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("check duplicate variant SKU: %w", err)
	}
	return nil
}

func encodeOptionsJSON(options []domain.ProductOption) (string, error) {
	if options == nil {
		options = make([]domain.ProductOption, 0)
	}
	data, err := json.Marshal(options)
	if err != nil {
		return "", fmt.Errorf("encode product options: %w", err)
	}
	return string(data), nil
}

func encodeVariantOptionsJSON(options map[string]string) (string, error) {
	if options == nil {
		options = make(map[string]string)
	}
	data, err := json.Marshal(options)
	if err != nil {
		return "", fmt.Errorf("encode variant options: %w", err)
	}
	return string(data), nil
}

func insertVariantTx(ctx context.Context, tx *sql.Tx, v *domain.ProductVariant, now time.Time) error {
	if v.ID == "" {
		v.ID = uuid.NewString()
	}
	v.CreatedAt = now
	v.UpdatedAt = now
	optionsRaw, err := encodeVariantOptionsJSON(v.Options)
	if err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO product_variants (
			id, product_id, label, options_json, sku, price_cents, stock_qty,
			is_active, sort_order, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		v.ID, v.ProductID, v.Label, optionsRaw, v.SKU, v.PriceCents, v.StockQty,
		boolToInt(v.IsActive), v.SortOrder, formatTime(now), formatTime(now),
	); err != nil {
		if isUniqueErr(err) {
			return fmt.Errorf("%w: SKU %q already exists", domain.ErrDuplicateSKU, v.SKU)
		}
		return fmt.Errorf("create product variant: %w", err)
	}
	return nil
}

func (r *ProductRepository) Create(ctx context.Context, p *domain.Product) (*domain.Product, error) {
	var created *domain.Product
	err := r.store.WithTx(ctx, func(tx *sql.Tx) error {
		now := time.Now().UTC()
		nowRaw := formatTime(now)
		p.ID = uuid.NewString()
		p.CreatedAt = now
		p.UpdatedAt = now
		p.StockQty = 0

		optionsRaw, err := encodeOptionsJSON(p.Options)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO products (
				id, sku, name, description, price_cents, stock_qty, is_active,
				options_json, created_at, updated_at
			) VALUES (?, '', ?, ?, 0, 0, ?, ?, ?, ?)`,
			p.ID, p.Name, p.Description, boolToInt(p.IsActive), optionsRaw, nowRaw, nowRaw,
		); err != nil {
			return fmt.Errorf("create product: %w", err)
		}

		for i := range p.Variants {
			v := &p.Variants[i]
			v.ID = ""
			v.ProductID = p.ID
			v.SortOrder = i
			if err := ensureVariantSKUAvailable(ctx, tx, v.SKU, ""); err != nil {
				return err
			}
			if err := insertVariantTx(ctx, tx, v, now); err != nil {
				return err
			}
			if err := recordStockMovementTx(ctx, tx, domain.StockMovement{
				VariantID: v.ID, ProductID: p.ID, ProductName: p.Name,
				VariantLabel: v.Label, SKU: v.SKU,
				PreviousStock: 0, Delta: v.StockQty, NewStock: v.StockQty,
				Source: domain.StockSourceOpening, Reason: "Opening stock",
				CreatedAt: now,
			}); err != nil {
				return err
			}
		}

		created, err = getProductByID(ctx, tx, p.ID)
		return err
	})
	if err != nil {
		return nil, err
	}
	return created, nil
}

func (r *ProductRepository) Update(ctx context.Context, p *domain.Product) (*domain.Product, error) {
	var updated *domain.Product
	err := r.store.WithTx(ctx, func(tx *sql.Tx) error {
		existing, err := getProductByID(ctx, tx, p.ID)
		if err != nil {
			return err
		}
		existingByID := make(map[string]domain.ProductVariant, len(existing.Variants))
		for _, v := range existing.Variants {
			existingByID[v.ID] = v
		}

		kept := make(map[string]bool, len(p.Variants))
		for _, v := range p.Variants {
			if v.ID != "" {
				if _, ok := existingByID[v.ID]; !ok {
					return fmt.Errorf("%w: variant %q does not belong to this product", domain.ErrInvalidProduct, v.ID)
				}
				kept[v.ID] = true
			}
		}

		now := time.Now().UTC()
		nowRaw := formatTime(now)

		// Remove or archive variants that are no longer part of the product.
		for _, old := range existing.Variants {
			if kept[old.ID] {
				continue
			}
			var history int
			if err := tx.QueryRowContext(ctx,
				`SELECT COUNT(*) FROM order_items WHERE variant_id = ?`, old.ID,
			).Scan(&history); err != nil {
				return fmt.Errorf("check variant order history: %w", err)
			}
			if history > 0 {
				if _, err := tx.ExecContext(ctx, `
					UPDATE product_variants
					SET deleted_at = ?, updated_at = ?, is_active = 0
					WHERE id = ? AND deleted_at IS NULL`,
					nowRaw, nowRaw, old.ID,
				); err != nil {
					return fmt.Errorf("archive variant: %w", err)
				}
				continue
			}
			if _, err := tx.ExecContext(ctx,
				`DELETE FROM product_variants WHERE id = ?`, old.ID,
			); err != nil {
				return fmt.Errorf("delete variant: %w", err)
			}
		}

		for i := range p.Variants {
			v := &p.Variants[i]
			v.ProductID = p.ID
			v.SortOrder = i
			optionsRaw, err := encodeVariantOptionsJSON(v.Options)
			if err != nil {
				return err
			}
			if v.ID != "" {
				if err := ensureVariantSKUAvailable(ctx, tx, v.SKU, v.ID); err != nil {
					return err
				}
				old := existingByID[v.ID]
				v.CreatedAt = old.CreatedAt
				if _, err := tx.ExecContext(ctx, `
					UPDATE product_variants
					SET label = ?, options_json = ?, sku = ?, price_cents = ?,
						stock_qty = ?, is_active = ?, sort_order = ?, updated_at = ?
					WHERE id = ? AND product_id = ? AND deleted_at IS NULL`,
					v.Label, optionsRaw, v.SKU, v.PriceCents, v.StockQty,
					boolToInt(v.IsActive), v.SortOrder, nowRaw, v.ID, p.ID,
				); err != nil {
					if isUniqueErr(err) {
						return fmt.Errorf("%w: SKU %q already exists", domain.ErrDuplicateSKU, v.SKU)
					}
					return fmt.Errorf("update product variant: %w", err)
				}
				if v.StockQty != old.StockQty {
					if err := recordStockMovementTx(ctx, tx, domain.StockMovement{
						VariantID: v.ID, ProductID: p.ID, ProductName: p.Name,
						VariantLabel: v.Label, SKU: v.SKU,
						PreviousStock: old.StockQty, Delta: v.StockQty - old.StockQty,
						NewStock: v.StockQty, Source: domain.StockSourceProductEdit,
						Reason: "Stock edited in product", CreatedAt: now,
					}); err != nil {
						return err
					}
				}
				continue
			}
			if err := ensureVariantSKUAvailable(ctx, tx, v.SKU, ""); err != nil {
				return err
			}
			if err := insertVariantTx(ctx, tx, v, now); err != nil {
				return err
			}
			if err := recordStockMovementTx(ctx, tx, domain.StockMovement{
				VariantID: v.ID, ProductID: p.ID, ProductName: p.Name,
				VariantLabel: v.Label, SKU: v.SKU,
				PreviousStock: 0, Delta: v.StockQty, NewStock: v.StockQty,
				Source: domain.StockSourceOpening, Reason: "Opening stock",
				CreatedAt: now,
			}); err != nil {
				return err
			}
		}

		optionsRaw, err := encodeOptionsJSON(p.Options)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE products
			SET name = ?, description = ?, is_active = ?, options_json = ?, updated_at = ?
			WHERE id = ? AND deleted_at IS NULL`,
			p.Name, p.Description, boolToInt(p.IsActive), optionsRaw, nowRaw, p.ID,
		); err != nil {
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

// Archive soft-deletes the product and its variants. Variant rows are kept so
// order items can still resolve their snapshots/restock history.
func (r *ProductRepository) Archive(ctx context.Context, id string) error {
	nowRaw := formatTime(time.Now().UTC())
	return r.store.WithTx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx,
			`UPDATE products SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL`,
			nowRaw, nowRaw, id,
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
		if _, err := tx.ExecContext(ctx, `
			UPDATE product_variants
			SET deleted_at = ?, updated_at = ?
			WHERE product_id = ? AND deleted_at IS NULL`,
			nowRaw, nowRaw, id,
		); err != nil {
			return fmt.Errorf("archive product variants: %w", err)
		}
		return nil
	})
}

func (r *ProductRepository) AdjustVariantStock(ctx context.Context, variantID string, delta int, reason, note string) (*domain.Product, error) {
	var updated *domain.Product
	err := r.store.WithTx(ctx, func(tx *sql.Tx) error {
		var (
			productID   string
			productName string
			label       string
			sku         string
			stock       int
		)
		err := tx.QueryRowContext(ctx, `
			SELECT v.product_id, p.name, v.label, v.sku, v.stock_qty
			FROM product_variants v
			JOIN products p ON p.id = v.product_id
			WHERE v.id = ? AND v.deleted_at IS NULL AND p.deleted_at IS NULL`,
			variantID,
		).Scan(&productID, &productName, &label, &sku, &stock)
		if errors.Is(err, sql.ErrNoRows) {
			return domain.ErrNotFound
		}
		if err != nil {
			return fmt.Errorf("get variant for stock adjustment: %w", err)
		}
		if stock+delta < 0 {
			return fmt.Errorf("%w: stock for %q cannot go below zero", domain.ErrInsufficientStock, sku)
		}
		now := time.Now().UTC()
		nowRaw := formatTime(now)
		res, err := tx.ExecContext(ctx, `
			UPDATE product_variants
			SET stock_qty = stock_qty + ?, updated_at = ?
			WHERE id = ? AND deleted_at IS NULL AND stock_qty + ? >= 0`,
			delta, nowRaw, variantID, delta,
		)
		if err != nil {
			return fmt.Errorf("adjust variant stock: %w", err)
		}
		affected, err := res.RowsAffected()
		if err != nil {
			return fmt.Errorf("adjust variant stock: %w", err)
		}
		if affected == 0 {
			return fmt.Errorf("%w: stock for %q cannot go below zero", domain.ErrInsufficientStock, sku)
		}
		if delta != 0 {
			if err := recordStockMovementTx(ctx, tx, domain.StockMovement{
				VariantID: variantID, ProductID: productID, ProductName: productName,
				VariantLabel: label, SKU: sku,
				PreviousStock: stock, Delta: delta, NewStock: stock + delta,
				Source: domain.StockSourceManual, Reason: reason, Note: note,
				CreatedAt: now,
			}); err != nil {
				return err
			}
		}
		if _, err := tx.ExecContext(ctx,
			`UPDATE products SET updated_at = ? WHERE id = ?`, nowRaw, productID,
		); err != nil {
			return fmt.Errorf("touch product: %w", err)
		}
		updated, err = getProductByID(ctx, tx, productID)
		return err
	})
	if err != nil {
		return nil, err
	}
	return updated, nil
}
