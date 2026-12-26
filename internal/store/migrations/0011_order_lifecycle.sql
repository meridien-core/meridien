-- Unified order lifecycle. Order status is the single authoritative state;
-- shipments keep only their frozen carrier snapshot and resolution timestamp.

CREATE TABLE orders_new (
	id                           TEXT PRIMARY KEY,
	customer_id                  TEXT REFERENCES customers(id) ON DELETE SET NULL,
	total_cents                  INTEGER NOT NULL CHECK (total_cents >= 0),
	delivery_fee_cents           INTEGER NOT NULL DEFAULT 0 CHECK (delivery_fee_cents >= 0),
	shipping_method              TEXT NOT NULL DEFAULT '',
	shipping_provider_code       TEXT NOT NULL DEFAULT '',
	shipping_provider_name       TEXT NOT NULL DEFAULT '',
	shipping_region_id           TEXT NOT NULL DEFAULT '',
	shipping_region_name         TEXT NOT NULL DEFAULT '',
	shipping_region_name_ar      TEXT NOT NULL DEFAULT '',
	shipping_zone_id             TEXT NOT NULL DEFAULT '',
	shipping_zone_name           TEXT NOT NULL DEFAULT '',
	shipping_zone_name_ar        TEXT NOT NULL DEFAULT '',
	shipping_area_id             TEXT NOT NULL DEFAULT '',
	shipping_area_name           TEXT NOT NULL DEFAULT '',
	shipping_area_name_ar        TEXT NOT NULL DEFAULT '',
	status                       TEXT NOT NULL DEFAULT 'pending'
		CHECK (status IN ('pending', 'processing', 'shipped', 'delivered', 'completed', 'cancelled', 'returned')),
	notes                        TEXT NOT NULL DEFAULT '',
	created_at                   TEXT NOT NULL,
	updated_at                   TEXT NOT NULL
);

INSERT INTO orders_new (
	id, customer_id, total_cents, delivery_fee_cents,
	shipping_method, shipping_provider_code, shipping_provider_name,
	shipping_region_id, shipping_region_name, shipping_region_name_ar,
	shipping_zone_id, shipping_zone_name, shipping_zone_name_ar,
	shipping_area_id, shipping_area_name, shipping_area_name_ar,
	status, notes, created_at, updated_at
)
SELECT
	id, customer_id, total_cents, delivery_fee_cents,
	shipping_method, shipping_provider_code, shipping_provider_name,
	shipping_region_id, shipping_region_name, shipping_region_name_ar,
	shipping_zone_id, shipping_zone_name, shipping_zone_name_ar,
	shipping_area_id, shipping_area_name, shipping_area_name_ar,
	status, notes, created_at, updated_at
FROM orders;

DROP TABLE orders;
ALTER TABLE orders_new RENAME TO orders;

CREATE INDEX idx_orders_created_at ON orders(created_at DESC);
CREATE INDEX idx_orders_status ON orders(status);
CREATE INDEX idx_orders_customer_id ON orders(customer_id);

-- A shipment snapshot now represents a resolved carrier assignment. Existing
-- prepared shipments are resolved and move their still-pending orders into
-- processing; shipped/delivered/completed history is left unchanged.
ALTER TABLE order_shipments ADD COLUMN resolved_at TEXT NOT NULL DEFAULT '';
UPDATE order_shipments SET resolved_at = updated_at WHERE resolved_at = '';
ALTER TABLE order_shipments DROP COLUMN status;
UPDATE orders
SET status = 'processing', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE status = 'pending' AND EXISTS (
	SELECT 1 FROM order_shipments s WHERE s.order_id = orders.id
);

CREATE TABLE order_status_history (
	id          TEXT PRIMARY KEY,
	order_id    TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
	from_status TEXT NOT NULL DEFAULT '',
	to_status   TEXT NOT NULL,
	created_at  TEXT NOT NULL
);

CREATE INDEX idx_order_status_history_order ON order_status_history(order_id, created_at ASC);

-- Seed a baseline history entry for orders that predate lifecycle tracking.
INSERT INTO order_status_history (id, order_id, from_status, to_status, created_at)
SELECT 'initial-' || id, id, '', status, created_at FROM orders;
