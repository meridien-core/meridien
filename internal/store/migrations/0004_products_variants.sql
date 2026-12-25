-- Structured product options and per-variant stock/pricing.
-- Existing products become simple products with one default variant that
-- preserves their old SKU, price, stock and archive state. Existing order
-- items are backfilled to reference that variant.

ALTER TABLE products ADD COLUMN options_json TEXT NOT NULL DEFAULT '[]';
DROP INDEX IF EXISTS idx_products_sku_active;

CREATE TABLE product_variants (
	id          TEXT PRIMARY KEY,
	product_id  TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
	label       TEXT NOT NULL DEFAULT '',
	options_json TEXT NOT NULL DEFAULT '{}',
	sku         TEXT NOT NULL,
	price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
	stock_qty   INTEGER NOT NULL DEFAULT 0 CHECK (stock_qty >= 0),
	is_active   INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
	sort_order  INTEGER NOT NULL DEFAULT 0,
	created_at  TEXT NOT NULL,
	updated_at  TEXT NOT NULL,
	deleted_at  TEXT
);

CREATE UNIQUE INDEX idx_product_variants_sku_active
	ON product_variants(sku COLLATE NOCASE)
	WHERE deleted_at IS NULL;

CREATE INDEX idx_product_variants_product
	ON product_variants(product_id, sort_order);

INSERT INTO product_variants (
	id, product_id, label, options_json, sku, price_cents, stock_qty,
	is_active, sort_order, created_at, updated_at, deleted_at
)
SELECT
	lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' ||
		substr(lower(hex(randomblob(2))), 2) || '-' ||
		substr('89ab', abs(random()) % 4 + 1, 1) ||
		substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))),
	id, '', '{}', sku, price_cents, stock_qty, 1, 0, created_at, updated_at, deleted_at
FROM products;

ALTER TABLE order_items ADD COLUMN variant_id TEXT REFERENCES product_variants(id);
ALTER TABLE order_items ADD COLUMN variant_label TEXT NOT NULL DEFAULT '';
ALTER TABLE order_items ADD COLUMN variant_options_json TEXT NOT NULL DEFAULT '[]';

UPDATE order_items
SET variant_id = (
	SELECT pv.id FROM product_variants pv
	WHERE pv.product_id = order_items.product_id
	ORDER BY pv.sort_order ASC
	LIMIT 1
)
WHERE variant_id IS NULL;

CREATE INDEX idx_order_items_variant_id ON order_items(variant_id);
