-- Immutable delivery address snapshots per order. Attributes are stored as a
-- JSON array of {fieldId, name, value} so historical orders survive field
-- renames, removals and customer address edits.

CREATE TABLE order_addresses (
	order_id   TEXT PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
	label      TEXT NOT NULL DEFAULT '',
	line1      TEXT NOT NULL,
	line2      TEXT NOT NULL DEFAULT '',
	attributes TEXT NOT NULL DEFAULT '[]',
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);
