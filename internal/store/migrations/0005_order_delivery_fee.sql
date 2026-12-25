-- Optional delivery fee stored on each order. Totals include the fee.
-- Existing orders default to zero (free delivery).

ALTER TABLE orders
	ADD COLUMN delivery_fee_cents INTEGER NOT NULL DEFAULT 0
	CHECK (delivery_fee_cents >= 0);
