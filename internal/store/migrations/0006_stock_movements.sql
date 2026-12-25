-- Immutable stock audit ledger. Product, variant and order references are
-- snapshotted/kept as plain columns so history survives renames, archival and
-- variant removal.

CREATE TABLE stock_movements (
	id             TEXT PRIMARY KEY,
	variant_id     TEXT NOT NULL DEFAULT '',
	product_id     TEXT NOT NULL DEFAULT '',
	product_name   TEXT NOT NULL DEFAULT '',
	variant_label  TEXT NOT NULL DEFAULT '',
	sku            TEXT NOT NULL DEFAULT '',
	previous_stock INTEGER NOT NULL CHECK (previous_stock >= 0),
	delta          INTEGER NOT NULL,
	new_stock      INTEGER NOT NULL CHECK (new_stock >= 0),
	source         TEXT NOT NULL,
	reason         TEXT NOT NULL DEFAULT '',
	note           TEXT NOT NULL DEFAULT '',
	order_id       TEXT NOT NULL DEFAULT '',
	created_at     TEXT NOT NULL
);

CREATE INDEX idx_stock_movements_variant ON stock_movements(variant_id, created_at DESC);
CREATE INDEX idx_stock_movements_product ON stock_movements(product_id, created_at DESC);
CREATE INDEX idx_stock_movements_order ON stock_movements(order_id);

-- Seed opening balances for every variant that already exists so the ledger
-- starts with a complete history rather than appearing empty.
INSERT INTO stock_movements (
	id, variant_id, product_id, product_name, variant_label, sku,
	previous_stock, delta, new_stock, source, reason, note, order_id, created_at
)
SELECT
	lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' ||
		substr(lower(hex(randomblob(2))), 2) || '-' ||
		substr('89ab', abs(random()) % 4 + 1, 1) ||
		substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))),
	pv.id, pv.product_id, p.name, pv.label, pv.sku,
	0, pv.stock_qty, pv.stock_qty, 'opening_balance', 'Opening balance', '', '',
	pv.created_at
FROM product_variants pv
JOIN products p ON p.id = pv.product_id;
