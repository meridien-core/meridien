-- Meridien ERP — initial local schema
-- Money is stored as integer minor units (cents). Timestamps are RFC3339 UTC text.

CREATE TABLE products (
	id          TEXT PRIMARY KEY,
	sku         TEXT NOT NULL,
	name        TEXT NOT NULL,
	description TEXT NOT NULL DEFAULT '',
	price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
	stock_qty   INTEGER NOT NULL DEFAULT 0 CHECK (stock_qty >= 0),
	is_active   INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
	created_at  TEXT NOT NULL,
	updated_at  TEXT NOT NULL,
	deleted_at  TEXT
);

CREATE UNIQUE INDEX idx_products_sku_active
	ON products(sku COLLATE NOCASE)
	WHERE deleted_at IS NULL;

CREATE INDEX idx_products_name ON products(name COLLATE NOCASE);
CREATE INDEX idx_products_deleted_at ON products(deleted_at);

CREATE TABLE customers (
	id         TEXT PRIMARY KEY,
	name       TEXT NOT NULL,
	phone      TEXT NOT NULL DEFAULT '',
	email      TEXT NOT NULL DEFAULT '',
	notes      TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE INDEX idx_customers_name ON customers(name COLLATE NOCASE);
CREATE INDEX idx_customers_email ON customers(email COLLATE NOCASE);

CREATE TABLE orders (
	id          TEXT PRIMARY KEY,
	customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
	total_cents INTEGER NOT NULL CHECK (total_cents >= 0),
	status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'cancelled')),
	notes       TEXT NOT NULL DEFAULT '',
	created_at  TEXT NOT NULL,
	updated_at  TEXT NOT NULL
);

CREATE INDEX idx_orders_created_at ON orders(created_at DESC);
CREATE INDEX idx_orders_status ON orders(status);
CREATE INDEX idx_orders_customer_id ON orders(customer_id);

CREATE TABLE order_items (
	id               TEXT PRIMARY KEY,
	order_id         TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
	product_id       TEXT NOT NULL REFERENCES products(id),
	sku              TEXT NOT NULL,
	name             TEXT NOT NULL,
	quantity         INTEGER NOT NULL CHECK (quantity > 0),
	unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0)
);

CREATE INDEX idx_order_items_order_id ON order_items(order_id);
CREATE INDEX idx_order_items_product_id ON order_items(product_id);

CREATE TABLE settings (
	key   TEXT PRIMARY KEY,
	value TEXT NOT NULL
);

INSERT INTO settings (key, value) VALUES
	('business_name', 'My Business'),
	('currency', 'EGP'),
	('low_stock_threshold', '5');
