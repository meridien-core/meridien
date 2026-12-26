-- Shipping providers, frozen carrier zoning datasets and editable zone pricing.
-- Carrier datasets are provider-specific coverage layers: they are snapshot
-- imports kept separate from the canonical country pack. Pricing is business
-- owned and lives in its own table so a dataset refresh never overwrites it.

CREATE TABLE shipping_providers (
	code                TEXT PRIMARY KEY,
	name_en             TEXT NOT NULL,
	name_ar             TEXT NOT NULL DEFAULT '',
	is_active           INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
	is_builtin          INTEGER NOT NULL DEFAULT 0 CHECK (is_builtin IN (0, 1)),
	use_default_map     INTEGER NOT NULL DEFAULT 1 CHECK (use_default_map IN (0, 1)),
	default_price_cents INTEGER NOT NULL DEFAULT 0 CHECK (default_price_cents >= 0),
	created_at          TEXT NOT NULL,
	updated_at          TEXT NOT NULL
);

CREATE TABLE shipping_datasets (
	provider_code  TEXT PRIMARY KEY REFERENCES shipping_providers(code) ON DELETE CASCADE,
	version        TEXT NOT NULL DEFAULT '',
	kind           TEXT NOT NULL DEFAULT '',
	partial        INTEGER NOT NULL DEFAULT 0 CHECK (partial IN (0, 1)),
	is_builtin     INTEGER NOT NULL DEFAULT 0 CHECK (is_builtin IN (0, 1)),
	source_json    TEXT NOT NULL DEFAULT '{}',
	license_note   TEXT NOT NULL DEFAULT '',
	region_count   INTEGER NOT NULL DEFAULT 0,
	city_count     INTEGER NOT NULL DEFAULT 0,
	area_count     INTEGER NOT NULL DEFAULT 0,
	imported_at    TEXT NOT NULL
);

CREATE TABLE shipping_regions (
	id            INTEGER PRIMARY KEY AUTOINCREMENT,
	provider_code TEXT NOT NULL REFERENCES shipping_providers(code) ON DELETE CASCADE,
	external_id   TEXT NOT NULL,
	name_en       TEXT NOT NULL,
	name_ar       TEXT NOT NULL DEFAULT '',
	sort_order    INTEGER NOT NULL DEFAULT 0,
	UNIQUE (provider_code, external_id)
);

CREATE INDEX idx_shipping_regions_provider ON shipping_regions(provider_code, sort_order, name_en);

CREATE TABLE shipping_cities (
	id            INTEGER PRIMARY KEY AUTOINCREMENT,
	provider_code TEXT NOT NULL REFERENCES shipping_providers(code) ON DELETE CASCADE,
	region_id     INTEGER NOT NULL REFERENCES shipping_regions(id) ON DELETE CASCADE,
	external_id   TEXT NOT NULL,
	name_en       TEXT NOT NULL,
	name_ar       TEXT NOT NULL DEFAULT '',
	sort_order    INTEGER NOT NULL DEFAULT 0,
	UNIQUE (provider_code, external_id)
);

CREATE INDEX idx_shipping_cities_region ON shipping_cities(region_id, sort_order, name_en);

CREATE TABLE shipping_areas (
	id                 INTEGER PRIMARY KEY AUTOINCREMENT,
	provider_code      TEXT NOT NULL REFERENCES shipping_providers(code) ON DELETE CASCADE,
	city_id            INTEGER NOT NULL REFERENCES shipping_cities(id) ON DELETE CASCADE,
	external_id        TEXT NOT NULL,
	name_en            TEXT NOT NULL,
	name_ar            TEXT NOT NULL DEFAULT '',
	pickup_available   INTEGER CHECK (pickup_available IN (0, 1)),
	dropoff_available  INTEGER CHECK (dropoff_available IN (0, 1)),
	sort_order         INTEGER NOT NULL DEFAULT 0,
	UNIQUE (provider_code, city_id, external_id)
);

CREATE INDEX idx_shipping_areas_city ON shipping_areas(city_id, sort_order, name_en);

-- User-owned per-zone price overrides. Absence of a row means the provider's
-- default price applies. Keys are provider external zone ids (or canonical
-- city ids when the provider uses the default geographic map).
CREATE TABLE shipping_zone_prices (
	provider_code TEXT NOT NULL REFERENCES shipping_providers(code) ON DELETE CASCADE,
	zone_id       TEXT NOT NULL,
	price_cents   INTEGER NOT NULL CHECK (price_cents >= 0),
	updated_at    TEXT NOT NULL,
	PRIMARY KEY (provider_code, zone_id)
);

-- Built-in provider entries start on the canonical Egypt map until the user
-- imports a frozen carrier dataset.
INSERT INTO shipping_providers
	(code, name_en, name_ar, is_active, is_builtin, use_default_map, default_price_cents, created_at, updated_at)
VALUES
	('bosta', 'Bosta', 'بوسطة', 1, 1, 1, 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	('abs', 'ABS Courier', '', 1, 1, 1, 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

-- Shipping method on the order is the customer-facing delivery charge choice:
-- free, fixed (manual) or standard (carrier zone price). Accounting carrier
-- cost remains separate and is not derived from this customer charge.
ALTER TABLE orders ADD COLUMN shipping_method TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN shipping_provider_code TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN shipping_provider_name TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN shipping_region_id TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN shipping_region_name TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN shipping_region_name_ar TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN shipping_zone_id TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN shipping_zone_name TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN shipping_zone_name_ar TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN shipping_area_id TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN shipping_area_name TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN shipping_area_name_ar TEXT NOT NULL DEFAULT '';

CREATE TABLE order_shipments (
	id              TEXT PRIMARY KEY,
	order_id        TEXT NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
	provider_code   TEXT NOT NULL,
	provider_name   TEXT NOT NULL,
	status          TEXT NOT NULL DEFAULT 'created',
	region_id       TEXT NOT NULL DEFAULT '',
	region_name     TEXT NOT NULL DEFAULT '',
	region_name_ar  TEXT NOT NULL DEFAULT '',
	zone_id         TEXT NOT NULL DEFAULT '',
	zone_name       TEXT NOT NULL DEFAULT '',
	zone_name_ar    TEXT NOT NULL DEFAULT '',
	area_id         TEXT NOT NULL DEFAULT '',
	area_name       TEXT NOT NULL DEFAULT '',
	area_name_ar    TEXT NOT NULL DEFAULT '',
	address_json    TEXT NOT NULL DEFAULT '{}',
	created_at      TEXT NOT NULL,
	updated_at      TEXT NOT NULL
);
