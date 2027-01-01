-- Shipping queue query indexes and bulk courier reconciliation audit trail.

CREATE INDEX IF NOT EXISTS idx_orders_status_created
	ON orders(status, created_at DESC, id DESC);

ALTER TABLE shipment_events ADD COLUMN source TEXT NOT NULL DEFAULT 'app';
ALTER TABLE shipment_events ADD COLUMN source_ref TEXT NOT NULL DEFAULT '';
ALTER TABLE order_status_history ADD COLUMN source TEXT NOT NULL DEFAULT 'app';
ALTER TABLE order_status_history ADD COLUMN source_ref TEXT NOT NULL DEFAULT '';

CREATE TABLE shipping_import_batches (
	id              TEXT PRIMARY KEY,
	filename        TEXT NOT NULL DEFAULT '',
	format          TEXT NOT NULL CHECK (format IN ('csv', 'xlsx')),
	file_sha256     TEXT NOT NULL DEFAULT '',
	mapping_json    TEXT NOT NULL DEFAULT '{}',
	options_json    TEXT NOT NULL DEFAULT '{}',
	row_count       INTEGER NOT NULL DEFAULT 0 CHECK (row_count >= 0),
	applied_count   INTEGER NOT NULL DEFAULT 0 CHECK (applied_count >= 0),
	unchanged_count INTEGER NOT NULL DEFAULT 0 CHECK (unchanged_count >= 0),
	error_count     INTEGER NOT NULL DEFAULT 0 CHECK (error_count >= 0),
	skipped_count   INTEGER NOT NULL DEFAULT 0 CHECK (skipped_count >= 0),
	created_at      TEXT NOT NULL,
	applied_at      TEXT NOT NULL DEFAULT ''
);

CREATE INDEX idx_shipping_import_batches_created
	ON shipping_import_batches(created_at DESC);
CREATE INDEX idx_shipping_import_batches_sha
	ON shipping_import_batches(file_sha256)
	WHERE file_sha256 != '';

CREATE TABLE shipping_import_rows (
	id          TEXT PRIMARY KEY,
	batch_id    TEXT NOT NULL REFERENCES shipping_import_batches(id) ON DELETE CASCADE,
	row_number  INTEGER NOT NULL CHECK (row_number >= 1),
	order_id    TEXT NOT NULL DEFAULT '',
	shipment_id TEXT NOT NULL DEFAULT '',
	reference   TEXT NOT NULL DEFAULT '',
	action      TEXT NOT NULL DEFAULT '',
	outcome     TEXT NOT NULL CHECK (outcome IN ('applied', 'unchanged', 'skipped', 'error')),
	message     TEXT NOT NULL DEFAULT '',
	before_json TEXT NOT NULL DEFAULT '{}',
	after_json  TEXT NOT NULL DEFAULT '{}',
	created_at  TEXT NOT NULL,
	UNIQUE (batch_id, row_number)
);

CREATE INDEX idx_shipping_import_rows_batch
	ON shipping_import_rows(batch_id, row_number);
