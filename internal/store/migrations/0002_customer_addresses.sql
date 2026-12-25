-- Customer types, second phone, multiple addresses and pluggable address fields.

ALTER TABLE customers ADD COLUMN type TEXT NOT NULL DEFAULT 'individual'
	CHECK (type IN ('individual', 'business'));
ALTER TABLE customers ADD COLUMN phone2 TEXT NOT NULL DEFAULT '';

CREATE TABLE customer_addresses (
	id          TEXT PRIMARY KEY,
	customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
	label       TEXT NOT NULL DEFAULT '',
	line1       TEXT NOT NULL,
	line2       TEXT NOT NULL DEFAULT '',
	is_default  INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
	sort_order  INTEGER NOT NULL DEFAULT 0,
	created_at  TEXT NOT NULL,
	updated_at  TEXT NOT NULL
);

CREATE INDEX idx_customer_addresses_customer ON customer_addresses(customer_id, sort_order);
CREATE UNIQUE INDEX idx_customer_addresses_default
	ON customer_addresses(customer_id) WHERE is_default = 1;

CREATE TABLE address_field_definitions (
	id         TEXT PRIMARY KEY,
	name       TEXT NOT NULL,
	field_type TEXT NOT NULL CHECK (field_type IN ('text', 'textarea', 'number', 'dropdown', 'checkbox')),
	required   INTEGER NOT NULL DEFAULT 0 CHECK (required IN (0, 1)),
	enabled    INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
	sort_order INTEGER NOT NULL DEFAULT 0,
	options    TEXT NOT NULL DEFAULT '[]',
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE address_attribute_values (
	address_id TEXT NOT NULL REFERENCES customer_addresses(id) ON DELETE CASCADE,
	field_id   TEXT NOT NULL REFERENCES address_field_definitions(id) ON DELETE CASCADE,
	value      TEXT NOT NULL DEFAULT '',
	PRIMARY KEY (address_id, field_id)
);

CREATE INDEX idx_address_attribute_values_field ON address_attribute_values(field_id);
CREATE INDEX idx_address_attribute_values_value ON address_attribute_values(value);

INSERT INTO address_field_definitions
	(id, name, field_type, required, enabled, sort_order, options, created_at, updated_at)
VALUES
	('addr-field-city', 'City', 'text', 0, 1, 0, '[]', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	('addr-field-area', 'Area / District', 'text', 0, 1, 1, '[]', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	('addr-field-postal', 'Postal code', 'text', 0, 1, 2, '[]', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
