package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/meridien-engine/meridien-desktop/internal/domain"
)

// ShippingRepository stores provider registry entries, frozen carrier zoning
// datasets and user-owned zone prices.
type ShippingRepository struct {
	store *Store
}

func NewShippingRepository(s *Store) *ShippingRepository {
	return &ShippingRepository{store: s}
}

func (r *ShippingRepository) defaultProviderCode(ctx context.Context, q DBTX) (string, error) {
	var value string
	err := q.QueryRowContext(ctx, `SELECT value FROM settings WHERE key = 'default_shipping_provider'`).Scan(&value)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("read default shipping provider: %w", err)
	}
	return strings.TrimSpace(value), nil
}

func scanProvider(row rowScanner, lookupDefault func() (string, error)) (*domain.ShippingProvider, error) {
	var (
		p             domain.ShippingProvider
		defaultPrice  int64
		isActive      int
		isBuiltin     int
		useDefaultMap int
		createdRaw    string
		updatedRaw    string
		dProvider     sql.NullString
		dVersion      sql.NullString
		dKind         sql.NullString
		dPartial      sql.NullInt64
		dBuiltin      sql.NullInt64
		dSource       sql.NullString
		dLicense      sql.NullString
		dRegions      sql.NullInt64
		dCities       sql.NullInt64
		dAreas        sql.NullInt64
		dImported     sql.NullString
	)
	if err := row.Scan(
		&p.Code, &p.NameEn, &p.NameAr, &isActive, &isBuiltin, &useDefaultMap, &defaultPrice,
		&createdRaw, &updatedRaw,
		&dProvider, &dVersion, &dKind, &dPartial, &dBuiltin, &dSource, &dLicense,
		&dRegions, &dCities, &dAreas, &dImported,
	); err != nil {
		return nil, err
	}
	p.IsActive = isActive != 0
	p.IsBuiltin = isBuiltin != 0
	p.UseDefaultMap = useDefaultMap != 0
	p.DefaultPriceCents = defaultPrice
	p.CreatedAt = parseTime(createdRaw)
	p.UpdatedAt = parseTime(updatedRaw)
	if dProvider.Valid {
		partial := false
		if dPartial.Valid {
			partial = dPartial.Int64 != 0
		}
		builtinDataset := false
		if dBuiltin.Valid {
			builtinDataset = dBuiltin.Int64 != 0
		}
		p.Dataset = &domain.ShippingDataset{
			ProviderCode: dProvider.String,
			Version:      dVersion.String,
			Kind:         dKind.String,
			Partial:      partial,
			IsBuiltin:    builtinDataset,
			SourceJSON:   dSource.String,
			LicenseNote:  dLicense.String,
			RegionCount:  int(dRegions.Int64),
			CityCount:    int(dCities.Int64),
			AreaCount:    int(dAreas.Int64),
			ImportedAt:   parseTime(dImported.String),
		}
	}
	if lookupDefault != nil {
		code, err := lookupDefault()
		if err != nil {
			return nil, err
		}
		p.IsDefault = code != "" && code == p.Code
	}
	return &p, nil
}

const providerSelect = `
	SELECT
		p.code, p.name_en, p.name_ar, p.is_active, p.is_builtin, p.use_default_map,
		p.default_price_cents, p.created_at, p.updated_at,
		d.provider_code, d.version, d.kind, d.partial, d.is_builtin, d.source_json, d.license_note,
		d.region_count, d.city_count, d.area_count, d.imported_at
	FROM shipping_providers p
	LEFT JOIN shipping_datasets d ON d.provider_code = p.code`

func (r *ShippingRepository) ListProviders(ctx context.Context) ([]domain.ShippingProvider, error) {
	defaultCode, err := r.defaultProviderCode(ctx, r.store.db)
	if err != nil {
		return nil, err
	}
	rows, err := r.store.db.QueryContext(ctx, providerSelect+`
		ORDER BY p.is_builtin DESC, p.name_en COLLATE NOCASE`)
	if err != nil {
		return nil, fmt.Errorf("list shipping providers: %w", err)
	}
	defer rows.Close()
	out := make([]domain.ShippingProvider, 0)
	for rows.Next() {
		p, err := scanProvider(rows, func() (string, error) { return defaultCode, nil })
		if err != nil {
			return nil, fmt.Errorf("scan shipping provider: %w", err)
		}
		out = append(out, *p)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate shipping providers: %w", err)
	}
	return out, nil
}

func (r *ShippingRepository) GetProvider(ctx context.Context, code string) (*domain.ShippingProvider, error) {
	return getProviderQuery(ctx, r.store.db, strings.TrimSpace(code))
}

func getProviderQuery(ctx context.Context, q DBTX, code string) (*domain.ShippingProvider, error) {
	defaultCode, err := defaultProviderCodeQuery(ctx, q)
	if err != nil {
		return nil, err
	}
	row := q.QueryRowContext(ctx, providerSelect+` WHERE p.code = ?`, code)
	p, err := scanProvider(row, func() (string, error) { return defaultCode, nil })
	if errors.Is(err, sql.ErrNoRows) {
		return nil, domain.ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("get shipping provider: %w", err)
	}
	return p, nil
}

func defaultProviderCodeQuery(ctx context.Context, q DBTX) (string, error) {
	var value string
	err := q.QueryRowContext(ctx, `SELECT value FROM settings WHERE key = 'default_shipping_provider'`).Scan(&value)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("read default shipping provider: %w", err)
	}
	return strings.TrimSpace(value), nil
}

func (r *ShippingRepository) InsertProvider(ctx context.Context, p *domain.ShippingProvider) (*domain.ShippingProvider, error) {
	nowRaw := formatTime(time.Now().UTC())
	_, err := r.store.db.ExecContext(ctx, `
		INSERT INTO shipping_providers
			(code, name_en, name_ar, is_active, is_builtin, use_default_map, default_price_cents, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		p.Code, p.NameEn, p.NameAr, boolToInt(p.IsActive), boolToInt(p.IsBuiltin), boolToInt(p.UseDefaultMap),
		p.DefaultPriceCents, nowRaw, nowRaw)
	if err != nil {
		if isUniqueErr(err) {
			return nil, fmt.Errorf("%w: shipping provider %q already exists", domain.ErrInvalidShipping, p.Code)
		}
		return nil, fmt.Errorf("create shipping provider: %w", err)
	}
	return r.GetProvider(ctx, p.Code)
}

func (r *ShippingRepository) providerCodeExistsTx(ctx context.Context, tx *sql.Tx, code string) (bool, error) {
	var one int
	err := tx.QueryRowContext(ctx, `SELECT 1 FROM shipping_providers WHERE code = ?`, code).Scan(&one)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("check shipping provider code: %w", err)
	}
	return true, nil
}

func (r *ShippingRepository) UpdateProvider(ctx context.Context, p *domain.ShippingProvider) (*domain.ShippingProvider, error) {
	nowRaw := formatTime(time.Now().UTC())
	res, err := r.store.db.ExecContext(ctx, `
		UPDATE shipping_providers
		SET name_en = ?, name_ar = ?, is_active = ?, use_default_map = ?,
		    default_price_cents = ?, updated_at = ?
		WHERE code = ?`,
		p.NameEn, p.NameAr, boolToInt(p.IsActive), boolToInt(p.UseDefaultMap),
		p.DefaultPriceCents, nowRaw, p.Code)
	if err != nil {
		return nil, fmt.Errorf("update shipping provider: %w", err)
	}
	if affected, _ := res.RowsAffected(); affected == 0 {
		return nil, domain.ErrNotFound
	}
	return r.GetProvider(ctx, p.Code)
}

func (r *ShippingRepository) SetDefaultProvider(ctx context.Context, code string) error {
	code = strings.TrimSpace(code)
	if code == "" {
		_, err := r.store.db.ExecContext(ctx, `DELETE FROM settings WHERE key = 'default_shipping_provider'`)
		if err != nil {
			return fmt.Errorf("clear default shipping provider: %w", err)
		}
		return nil
	}
	p, err := r.GetProvider(ctx, code)
	if err != nil {
		return err
	}
	if !p.IsActive {
		return fmt.Errorf("%w: shipping provider %q is not active", domain.ErrInvalidShipping, code)
	}
	_, err = r.store.db.ExecContext(ctx, `
		INSERT INTO settings (key, value) VALUES ('default_shipping_provider', ?)
		ON CONFLICT(key) DO UPDATE SET value = excluded.value`, code)
	if err != nil {
		return fmt.Errorf("save default shipping provider: %w", err)
	}
	return nil
}

// ReplaceDataset atomically freezes a new carrier dataset for a provider.
// Existing zone prices are preserved because they live in a separate table.
func (r *ShippingRepository) ReplaceDataset(ctx context.Context, imp domain.ShippingImport) error {
	providerCode := imp.Dataset.ProviderCode
	now := time.Now().UTC()
	nowRaw := formatTime(now)
	return r.store.WithTx(ctx, func(tx *sql.Tx) error {
		exists, err := r.providerCodeExistsTx(ctx, tx, providerCode)
		if err != nil {
			return err
		}
		if !exists {
			return domain.ErrNotFound
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM shipping_datasets WHERE provider_code = ?`, providerCode); err != nil {
			return fmt.Errorf("clear previous shipping dataset: %w", err)
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM shipping_regions WHERE provider_code = ?`, providerCode); err != nil {
			return fmt.Errorf("clear previous shipping regions: %w", err)
		}
		source := strings.TrimSpace(imp.Dataset.SourceJSON)
		if source == "" {
			source = "{}"
		}
		regionCount := len(imp.Regions)
		cityCount, areaCount := 0, 0
		for _, region := range imp.Regions {
			cityCount += len(region.Cities)
			for _, city := range region.Cities {
				areaCount += len(city.Areas)
			}
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO shipping_datasets
				(provider_code, version, kind, partial, is_builtin, source_json, license_note, region_count, city_count, area_count, imported_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			providerCode, imp.Dataset.Version, imp.Dataset.Kind, boolToInt(imp.Dataset.Partial), boolToInt(imp.Dataset.IsBuiltin),
			source, imp.Dataset.LicenseNote, regionCount, cityCount, areaCount, nowRaw,
		); err != nil {
			return fmt.Errorf("create shipping dataset: %w", err)
		}
		for ri, region := range imp.Regions {
			res, err := tx.ExecContext(ctx, `
				INSERT INTO shipping_regions (provider_code, external_id, name_en, name_ar, sort_order)
				VALUES (?, ?, ?, ?, ?)`,
				providerCode, region.ExternalID, region.NameEn, region.NameAr, ri)
			if err != nil {
				return fmt.Errorf("insert shipping region %q: %w", region.ExternalID, err)
			}
			regionID, err := res.LastInsertId()
			if err != nil {
				return fmt.Errorf("read shipping region id: %w", err)
			}
			for ci, city := range region.Cities {
				res, err := tx.ExecContext(ctx, `
					INSERT INTO shipping_cities (provider_code, region_id, external_id, name_en, name_ar, sort_order)
					VALUES (?, ?, ?, ?, ?, ?)`,
					providerCode, regionID, city.ExternalID, city.NameEn, city.NameAr, ci)
				if err != nil {
					return fmt.Errorf("insert shipping zone %q: %w", city.ExternalID, err)
				}
				cityID, err := res.LastInsertId()
				if err != nil {
					return fmt.Errorf("read shipping zone id: %w", err)
				}
				for ai, area := range city.Areas {
					if _, err := tx.ExecContext(ctx, `
						INSERT INTO shipping_areas
							(provider_code, city_id, external_id, name_en, name_ar, pickup_available, dropoff_available, sort_order)
						VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
						providerCode, cityID, area.ExternalID, area.NameEn, area.NameAr,
						nullableBoolInt(area.PickupAvailable), nullableBoolInt(area.DropoffAvailable), ai,
					); err != nil {
						return fmt.Errorf("insert shipping area %q: %w", area.ExternalID, err)
					}
				}
			}
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE shipping_providers SET use_default_map = 0, updated_at = ? WHERE code = ?`,
			nowRaw, providerCode); err != nil {
			return fmt.Errorf("activate shipping dataset: %w", err)
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM settings WHERE key = ?`, datasetRemovedKey(providerCode)); err != nil {
			return fmt.Errorf("clear dataset removal marker: %w", err)
		}
		return nil
	})
}

func datasetRemovedKey(providerCode string) string {
	return "shipping_dataset_removed:" + strings.TrimSpace(providerCode)
}

// DatasetRemoved reports whether the user explicitly removed this provider's
// dataset. The marker keeps built-in seeding from restoring it on restart.
func (r *ShippingRepository) DatasetRemoved(ctx context.Context, providerCode string) (bool, error) {
	var value string
	err := r.store.db.QueryRowContext(ctx,
		`SELECT value FROM settings WHERE key = ?`, datasetRemovedKey(providerCode),
	).Scan(&value)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("read shipping dataset removal marker: %w", err)
	}
	return strings.TrimSpace(value) == "1", nil
}

func nullableBoolInt(b *bool) any {
	if b == nil {
		return nil
	}
	if *b {
		return 1
	}
	return 0
}

// ResetDataset removes a provider's imported dataset and returns it to the
// canonical geographic map. Zone price rows are intentionally preserved.
func (r *ShippingRepository) ResetDataset(ctx context.Context, providerCode string) error {
	nowRaw := formatTime(time.Now().UTC())
	return r.store.WithTx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `DELETE FROM shipping_datasets WHERE provider_code = ?`, providerCode); err != nil {
			return fmt.Errorf("delete shipping dataset: %w", err)
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM shipping_regions WHERE provider_code = ?`, providerCode); err != nil {
			return fmt.Errorf("delete shipping dataset regions: %w", err)
		}
		res, err := tx.ExecContext(ctx, `
			UPDATE shipping_providers SET use_default_map = 1, updated_at = ? WHERE code = ?`,
			nowRaw, providerCode)
		if err != nil {
			return fmt.Errorf("reset shipping dataset: %w", err)
		}
		if affected, _ := res.RowsAffected(); affected == 0 {
			return domain.ErrNotFound
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO settings (key, value) VALUES (?, '1')
			ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
			datasetRemovedKey(providerCode)); err != nil {
			return fmt.Errorf("record shipping dataset removal: %w", err)
		}
		return nil
	})
}

func (r *ShippingRepository) ListRegions(ctx context.Context, providerCode string) ([]domain.ShippingRegion, error) {
	rows, err := r.store.db.QueryContext(ctx, `
		SELECT r.external_id, r.name_en, r.name_ar, r.sort_order,
			(SELECT COUNT(*) FROM shipping_cities c WHERE c.region_id = r.id) AS zone_count,
			(SELECT COUNT(*) FROM shipping_areas a
			 JOIN shipping_cities c2 ON c2.id = a.city_id
			 WHERE c2.region_id = r.id) AS area_count
		FROM shipping_regions r
		WHERE r.provider_code = ?
		ORDER BY r.sort_order, r.name_en COLLATE NOCASE`, providerCode)
	if err != nil {
		return nil, fmt.Errorf("list shipping regions: %w", err)
	}
	defer rows.Close()
	out := make([]domain.ShippingRegion, 0)
	for rows.Next() {
		var region domain.ShippingRegion
		if err := rows.Scan(&region.ExternalID, &region.NameEn, &region.NameAr, &region.SortOrder,
			&region.ZoneCount, &region.AreaCount); err != nil {
			return nil, fmt.Errorf("scan shipping region: %w", err)
		}
		out = append(out, region)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate shipping regions: %w", err)
	}
	return out, nil
}

func (r *ShippingRepository) ListZones(ctx context.Context, providerCode, regionExternalID string) ([]domain.ShippingZone, error) {
	rows, err := r.store.db.QueryContext(ctx, `
		SELECT c.external_id, r.external_id, c.name_en, c.name_ar, c.sort_order,
			p.default_price_cents,
			COALESCE(zp.price_cents, p.default_price_cents) AS effective_price,
			CASE WHEN zp.price_cents IS NULL THEN 0 ELSE 1 END AS has_override,
			(SELECT COUNT(*) FROM shipping_areas a WHERE a.city_id = c.id) AS area_count
		FROM shipping_cities c
		JOIN shipping_regions r ON r.id = c.region_id
		JOIN shipping_providers p ON p.code = c.provider_code
		LEFT JOIN shipping_zone_prices zp
			ON zp.provider_code = c.provider_code AND zp.zone_id = c.external_id
		WHERE c.provider_code = ? AND r.external_id = ?
		ORDER BY c.sort_order, c.name_en COLLATE NOCASE`, providerCode, regionExternalID)
	if err != nil {
		return nil, fmt.Errorf("list shipping zones: %w", err)
	}
	defer rows.Close()
	out := make([]domain.ShippingZone, 0)
	for rows.Next() {
		var zone domain.ShippingZone
		var hasOverride int
		if err := rows.Scan(&zone.ExternalID, &zone.RegionExternalID, &zone.NameEn, &zone.NameAr,
			&zone.SortOrder, &zone.DefaultPriceCents, &zone.PriceCents, &hasOverride, &zone.AreaCount); err != nil {
			return nil, fmt.Errorf("scan shipping zone: %w", err)
		}
		zone.HasOverride = hasOverride != 0
		out = append(out, zone)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate shipping zones: %w", err)
	}
	return out, nil
}

func (r *ShippingRepository) GetZone(ctx context.Context, providerCode, regionExternalID, zoneExternalID string) (*domain.ShippingZone, error) {
	row := r.store.db.QueryRowContext(ctx, `
		SELECT c.external_id, r.external_id, c.name_en, c.name_ar, c.sort_order,
			p.default_price_cents,
			COALESCE(zp.price_cents, p.default_price_cents) AS effective_price,
			CASE WHEN zp.price_cents IS NULL THEN 0 ELSE 1 END AS has_override,
			(SELECT COUNT(*) FROM shipping_areas a WHERE a.city_id = c.id) AS area_count
		FROM shipping_cities c
		JOIN shipping_regions r ON r.id = c.region_id
		JOIN shipping_providers p ON p.code = c.provider_code
		LEFT JOIN shipping_zone_prices zp
			ON zp.provider_code = c.provider_code AND zp.zone_id = c.external_id
		WHERE c.provider_code = ? AND r.external_id = ? AND c.external_id = ?`,
		providerCode, regionExternalID, zoneExternalID)
	var zone domain.ShippingZone
	var hasOverride int
	err := row.Scan(&zone.ExternalID, &zone.RegionExternalID, &zone.NameEn, &zone.NameAr,
		&zone.SortOrder, &zone.DefaultPriceCents, &zone.PriceCents, &hasOverride, &zone.AreaCount)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, domain.ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("get shipping zone: %w", err)
	}
	zone.HasOverride = hasOverride != 0
	return &zone, nil
}

func (r *ShippingRepository) ListAreas(ctx context.Context, providerCode, zoneExternalID string) ([]domain.ShippingArea, error) {
	rows, err := r.store.db.QueryContext(ctx, `
		SELECT a.external_id, c.external_id, a.name_en, a.name_ar, a.sort_order,
			a.pickup_available, a.dropoff_available
		FROM shipping_areas a
		JOIN shipping_cities c ON c.id = a.city_id
		WHERE a.provider_code = ? AND c.external_id = ?
		ORDER BY a.sort_order, a.name_en COLLATE NOCASE`, providerCode, zoneExternalID)
	if err != nil {
		return nil, fmt.Errorf("list shipping areas: %w", err)
	}
	defer rows.Close()
	out := make([]domain.ShippingArea, 0)
	for rows.Next() {
		var area domain.ShippingArea
		var pickup, dropoff sql.NullInt64
		if err := rows.Scan(&area.ExternalID, &area.ZoneExternalID, &area.NameEn, &area.NameAr,
			&area.SortOrder, &pickup, &dropoff); err != nil {
			return nil, fmt.Errorf("scan shipping area: %w", err)
		}
		area.PickupAvailable = nullBoolPtr(pickup)
		area.DropoffAvailable = nullBoolPtr(dropoff)
		out = append(out, area)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate shipping areas: %w", err)
	}
	return out, nil
}

func (r *ShippingRepository) GetArea(ctx context.Context, providerCode, zoneExternalID, areaExternalID string) (*domain.ShippingArea, error) {
	row := r.store.db.QueryRowContext(ctx, `
		SELECT a.external_id, c.external_id, a.name_en, a.name_ar, a.sort_order,
			a.pickup_available, a.dropoff_available
		FROM shipping_areas a
		JOIN shipping_cities c ON c.id = a.city_id
		WHERE a.provider_code = ? AND c.external_id = ? AND a.external_id = ?`,
		providerCode, zoneExternalID, areaExternalID)
	var area domain.ShippingArea
	var pickup, dropoff sql.NullInt64
	err := row.Scan(&area.ExternalID, &area.ZoneExternalID, &area.NameEn, &area.NameAr,
		&area.SortOrder, &pickup, &dropoff)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, domain.ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("get shipping area: %w", err)
	}
	area.PickupAvailable = nullBoolPtr(pickup)
	area.DropoffAvailable = nullBoolPtr(dropoff)
	return &area, nil
}

func nullBoolPtr(v sql.NullInt64) *bool {
	if !v.Valid {
		return nil
	}
	b := v.Int64 != 0
	return &b
}

func (r *ShippingRepository) SetZonePrice(ctx context.Context, providerCode, zoneID string, priceCents int64) error {
	nowRaw := formatTime(time.Now().UTC())
	_, err := r.store.db.ExecContext(ctx, `
		INSERT INTO shipping_zone_prices (provider_code, zone_id, price_cents, updated_at)
		VALUES (?, ?, ?, ?)
		ON CONFLICT(provider_code, zone_id) DO UPDATE SET
			price_cents = excluded.price_cents, updated_at = excluded.updated_at`,
		providerCode, zoneID, priceCents, nowRaw)
	if err != nil {
		return fmt.Errorf("save shipping zone price: %w", err)
	}
	return nil
}

func (r *ShippingRepository) ClearZonePrice(ctx context.Context, providerCode, zoneID string) error {
	if _, err := r.store.db.ExecContext(ctx,
		`DELETE FROM shipping_zone_prices WHERE provider_code = ? AND zone_id = ?`,
		providerCode, zoneID); err != nil {
		return fmt.Errorf("clear shipping zone price: %w", err)
	}
	return nil
}

func (r *ShippingRepository) GetZonePrice(ctx context.Context, providerCode, zoneID string) (int64, bool, error) {
	var price int64
	err := r.store.db.QueryRowContext(ctx,
		`SELECT price_cents FROM shipping_zone_prices WHERE provider_code = ? AND zone_id = ?`,
		providerCode, zoneID).Scan(&price)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, false, nil
	}
	if err != nil {
		return 0, false, fmt.Errorf("get shipping zone price: %w", err)
	}
	return price, true, nil
}

func (r *ShippingRepository) ListZonePriceOverrides(ctx context.Context, providerCode string) (map[string]int64, error) {
	rows, err := r.store.db.QueryContext(ctx,
		`SELECT zone_id, price_cents FROM shipping_zone_prices WHERE provider_code = ?`, providerCode)
	if err != nil {
		return nil, fmt.Errorf("list shipping zone prices: %w", err)
	}
	defer rows.Close()
	out := map[string]int64{}
	for rows.Next() {
		var zoneID string
		var price int64
		if err := rows.Scan(&zoneID, &price); err != nil {
			return nil, fmt.Errorf("scan shipping zone price: %w", err)
		}
		out[zoneID] = price
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate shipping zone prices: %w", err)
	}
	return out, nil
}

// DefaultProviderCode is exposed for services that need the configured default.
func (r *ShippingRepository) DefaultProviderCode(ctx context.Context) (string, error) {
	return r.defaultProviderCode(ctx, r.store.db)
}

// parseNullableBool is kept for potential future dataset fields.
func parseNullableBool(raw string) *bool {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil
	}
	if b, err := strconv.ParseBool(raw); err == nil {
		return &b
	}
	return nil
}
