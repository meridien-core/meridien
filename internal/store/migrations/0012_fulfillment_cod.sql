-- Post-shipment visibility and cash-on-delivery settlement.
-- Order status remains authoritative for fulfilment; shipment_events is an
-- append-only carrier progress log. Payment state lives on the order so the
-- dashboard and settlement queue can distinguish collected COD cash from
-- money that has actually been settled by the courier.

ALTER TABLE orders ADD COLUMN payment_method TEXT NOT NULL DEFAULT ''
	CHECK (payment_method IN ('', 'cod', 'cash', 'instapay', 'wallet', 'card'));
ALTER TABLE orders ADD COLUMN payment_status TEXT NOT NULL DEFAULT ''
	CHECK (payment_status IN ('', 'unpaid', 'paid', 'cod_collected', 'settled', 'refunded'));
ALTER TABLE orders ADD COLUMN payment_updated_at TEXT NOT NULL DEFAULT '';

ALTER TABLE order_shipments ADD COLUMN tracking_number TEXT NOT NULL DEFAULT '';
ALTER TABLE order_shipments ADD COLUMN actual_cost_cents INTEGER
	CHECK (actual_cost_cents IS NULL OR actual_cost_cents >= 0);

CREATE INDEX idx_orders_payment_status ON orders(payment_status);
CREATE INDEX idx_order_shipments_tracking_number
	ON order_shipments(tracking_number)
	WHERE tracking_number != '';

CREATE TABLE shipment_events (
	id          TEXT PRIMARY KEY,
	shipment_id TEXT NOT NULL REFERENCES order_shipments(id) ON DELETE CASCADE,
	order_id    TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
	status      TEXT NOT NULL CHECK (status IN (
		'prepared', 'shipped', 'in_transit', 'out_for_delivery',
		'delivered', 'failed_attempt', 'returned'
	)),
	note        TEXT NOT NULL DEFAULT '',
	created_at  TEXT NOT NULL
);

CREATE INDEX idx_shipment_events_order ON shipment_events(order_id, created_at ASC, id ASC);
CREATE INDEX idx_shipment_events_shipment ON shipment_events(shipment_id, created_at ASC, id ASC);

-- Existing resolved shipments get a prepared marker without inventing payment
-- data. Older orders intentionally keep an empty payment method/status so
-- they are never mislabeled as COD.
INSERT INTO shipment_events (id, shipment_id, order_id, status, note, created_at)
SELECT 'prepared-' || id, id, order_id, 'prepared', '', resolved_at
FROM order_shipments
WHERE resolved_at != '';
