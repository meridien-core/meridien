-- Built-in geographic addresses and portable country data packs.
-- Country data packs (embedded Egypt + user-imported countries) are stored as
-- validated JSON documents; address rows snapshot the selected names so
-- historical records remain readable if a pack changes later.

CREATE TABLE country_packs (
	code        TEXT PRIMARY KEY,
	version     TEXT NOT NULL,
	builtin     INTEGER NOT NULL DEFAULT 0 CHECK (builtin IN (0, 1)),
	source      TEXT NOT NULL DEFAULT '',
	attribution TEXT NOT NULL DEFAULT '',
	data_json   TEXT NOT NULL,
	imported_at TEXT NOT NULL,
	updated_at  TEXT NOT NULL
);

-- Customer addresses: built-in geographic fields.
ALTER TABLE customer_addresses ADD COLUMN country_code TEXT NOT NULL DEFAULT '';
ALTER TABLE customer_addresses ADD COLUMN country_name TEXT NOT NULL DEFAULT '';
ALTER TABLE customer_addresses ADD COLUMN country_name_ar TEXT NOT NULL DEFAULT '';
ALTER TABLE customer_addresses ADD COLUMN governorate_id TEXT NOT NULL DEFAULT '';
ALTER TABLE customer_addresses ADD COLUMN governorate_name TEXT NOT NULL DEFAULT '';
ALTER TABLE customer_addresses ADD COLUMN governorate_name_ar TEXT NOT NULL DEFAULT '';
ALTER TABLE customer_addresses ADD COLUMN city_id TEXT NOT NULL DEFAULT '';
ALTER TABLE customer_addresses ADD COLUMN city_name TEXT NOT NULL DEFAULT '';
ALTER TABLE customer_addresses ADD COLUMN city_name_ar TEXT NOT NULL DEFAULT '';
ALTER TABLE customer_addresses ADD COLUMN area_id TEXT NOT NULL DEFAULT '';
ALTER TABLE customer_addresses ADD COLUMN area_name TEXT NOT NULL DEFAULT '';
ALTER TABLE customer_addresses ADD COLUMN area_name_ar TEXT NOT NULL DEFAULT '';
ALTER TABLE customer_addresses ADD COLUMN postal_code TEXT NOT NULL DEFAULT '';

-- Order delivery address snapshots: same built-in geographic fields.
ALTER TABLE order_addresses ADD COLUMN country_code TEXT NOT NULL DEFAULT '';
ALTER TABLE order_addresses ADD COLUMN country_name TEXT NOT NULL DEFAULT '';
ALTER TABLE order_addresses ADD COLUMN country_name_ar TEXT NOT NULL DEFAULT '';
ALTER TABLE order_addresses ADD COLUMN governorate_id TEXT NOT NULL DEFAULT '';
ALTER TABLE order_addresses ADD COLUMN governorate_name TEXT NOT NULL DEFAULT '';
ALTER TABLE order_addresses ADD COLUMN governorate_name_ar TEXT NOT NULL DEFAULT '';
ALTER TABLE order_addresses ADD COLUMN city_id TEXT NOT NULL DEFAULT '';
ALTER TABLE order_addresses ADD COLUMN city_name TEXT NOT NULL DEFAULT '';
ALTER TABLE order_addresses ADD COLUMN city_name_ar TEXT NOT NULL DEFAULT '';
ALTER TABLE order_addresses ADD COLUMN area_id TEXT NOT NULL DEFAULT '';
ALTER TABLE order_addresses ADD COLUMN area_name TEXT NOT NULL DEFAULT '';
ALTER TABLE order_addresses ADD COLUMN area_name_ar TEXT NOT NULL DEFAULT '';
ALTER TABLE order_addresses ADD COLUMN postal_code TEXT NOT NULL DEFAULT '';

-- Preserve values previously entered in the seeded custom fields by copying
-- them into the built-in legacy text fields before removing the seeds.
UPDATE customer_addresses
SET city_name = COALESCE((
		SELECT v.value FROM address_attribute_values v
		WHERE v.address_id = customer_addresses.id AND v.field_id = 'addr-field-city'
	), ''),
	area_name = COALESCE((
		SELECT v.value FROM address_attribute_values v
		WHERE v.address_id = customer_addresses.id AND v.field_id = 'addr-field-area'
	), ''),
	postal_code = COALESCE((
		SELECT v.value FROM address_attribute_values v
		WHERE v.address_id = customer_addresses.id AND v.field_id = 'addr-field-postal'
	), '')
WHERE EXISTS (
	SELECT 1 FROM address_attribute_values v
	WHERE v.address_id = customer_addresses.id
		AND v.field_id IN ('addr-field-city', 'addr-field-area', 'addr-field-postal')
);

-- Mirror the legacy city/area/postal names into Arabic snapshot columns so
-- they remain visible in both languages.
UPDATE customer_addresses
SET city_name_ar = city_name,
	area_name_ar = area_name
WHERE country_code = '' AND city_id = '';

UPDATE order_addresses
SET city_name = COALESCE((
		SELECT json_extract(a.value, '$.value') FROM json_each(order_addresses.attributes) a
		WHERE json_extract(a.value, '$.fieldId') = 'addr-field-city'
	), ''),
	area_name = COALESCE((
		SELECT json_extract(a.value, '$.value') FROM json_each(order_addresses.attributes) a
		WHERE json_extract(a.value, '$.fieldId') = 'addr-field-area'
	), ''),
	postal_code = COALESCE((
		SELECT json_extract(a.value, '$.value') FROM json_each(order_addresses.attributes) a
		WHERE json_extract(a.value, '$.fieldId') = 'addr-field-postal'
	), '')
WHERE json_valid(attributes) AND attributes <> '[]';

UPDATE order_addresses
SET city_name_ar = city_name,
	area_name_ar = area_name
WHERE country_code = '' AND city_id = '';

-- Remove the old optional City/Area/Postal custom fields (and their values).
-- Historical order snapshots in order_addresses.attributes are kept intact.
DELETE FROM address_attribute_values
WHERE field_id IN ('addr-field-city', 'addr-field-area', 'addr-field-postal');

DELETE FROM address_field_definitions
WHERE id IN ('addr-field-city', 'addr-field-area', 'addr-field-postal');
