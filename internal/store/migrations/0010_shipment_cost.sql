-- Carrier zone cost snapshot captured when a shipment is prepared. It is
-- internal shipping cost and is intentionally separate from the customer-facing
-- order delivery fee.
ALTER TABLE order_shipments ADD COLUMN cost_cents INTEGER NOT NULL DEFAULT 0 CHECK (cost_cents >= 0);
