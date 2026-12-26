package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/meridien-engine/meridien-desktop/internal/domain"
	"github.com/meridien-engine/meridien-desktop/internal/geo"
)

// CountryPackRepository stores installed country address-data packs.
type CountryPackRepository struct {
	store *Store
}

func NewCountryPackRepository(s *Store) *CountryPackRepository {
	return &CountryPackRepository{store: s}
}

// seedBuiltinPacks installs embedded packs on startup. A newer embedded pack
// replaces an older built-in pack, while user-imported packs of the same
// country are left untouched.
func (s *Store) seedBuiltinPacks(ctx context.Context) error {
	packs, err := geo.BuiltinPacks()
	if err != nil {
		return err
	}
	nowRaw := formatTime(time.Now().UTC())
	for _, pack := range packs {
		data, err := json.Marshal(pack)
		if err != nil {
			return fmt.Errorf("encode built-in country pack %s: %w", pack.Code, err)
		}
		if _, err := s.db.ExecContext(ctx, `
			INSERT INTO country_packs (code, version, builtin, source, attribution, data_json, imported_at, updated_at)
			VALUES (?, ?, 1, ?, ?, ?, ?, ?)
			ON CONFLICT(code) DO UPDATE SET
				version = excluded.version,
				source = excluded.source,
				attribution = excluded.attribution,
				data_json = excluded.data_json,
				updated_at = excluded.updated_at
			WHERE country_packs.builtin = 1 AND country_packs.version <> excluded.version`,
			pack.Code, pack.Version, pack.Source, pack.Attribution, string(data), nowRaw, nowRaw,
		); err != nil {
			return fmt.Errorf("seed built-in country pack %s: %w", pack.Code, err)
		}
	}
	return nil
}

type countryPackRow struct {
	summary   geo.Summary
	data      []byte
	updatedAt string
}

func scanCountryPackFull(ctx context.Context, q DBTX, code string) (*geo.Pack, geo.Summary, error) {
	var (
		row       countryPackRow
		builtin   int
		updatedAt string
	)
	err := q.QueryRowContext(ctx, `
		SELECT code, version, builtin, source, attribution, data_json, updated_at
		FROM country_packs WHERE code = ?`, strings.ToUpper(strings.TrimSpace(code)),
	).Scan(&row.summary.Code, &row.summary.Version, &builtin, &row.summary.Source,
		&row.summary.Attribution, &row.data, &updatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, geo.Summary{}, fmt.Errorf("%w: country %q is not installed", domain.ErrInvalidAddress, code)
	}
	if err != nil {
		return nil, geo.Summary{}, fmt.Errorf("load country pack: %w", err)
	}
	pack, err := geo.ParsePack(row.data)
	if err != nil {
		return nil, geo.Summary{}, fmt.Errorf("stored country pack %s is invalid: %w", row.summary.Code, err)
	}
	summary := pack.Summary()
	summary.Builtin = builtin != 0
	summary.UpdatedAt = updatedAt
	return pack, summary, nil
}

func (r *CountryPackRepository) ListCountries(ctx context.Context) ([]geo.Summary, error) {
	rows, err := r.store.db.QueryContext(ctx, `
		SELECT code, version, builtin, source, attribution, data_json, updated_at
		FROM country_packs`)
	if err != nil {
		return nil, fmt.Errorf("list country packs: %w", err)
	}
	defer rows.Close()

	out := make([]geo.Summary, 0)
	for rows.Next() {
		var (
			summary   geo.Summary
			builtin   int
			data      string
			updatedAt string
		)
		if err := rows.Scan(&summary.Code, &summary.Version, &builtin, &summary.Source,
			&summary.Attribution, &data, &updatedAt); err != nil {
			return nil, fmt.Errorf("scan country pack: %w", err)
		}
		pack, err := geo.ParsePack([]byte(data))
		if err != nil {
			return nil, fmt.Errorf("stored country pack %s is invalid: %w", summary.Code, err)
		}
		summary = pack.Summary()
		summary.Builtin = builtin != 0
		summary.UpdatedAt = updatedAt
		out = append(out, summary)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate country packs: %w", err)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Builtin != out[j].Builtin {
			return out[i].Builtin
		}
		return out[i].Code < out[j].Code
	})
	return out, nil
}

func (r *CountryPackRepository) GetCountryPack(ctx context.Context, code string) (*geo.Pack, geo.Summary, error) {
	return scanCountryPackFull(ctx, r.store.db, code)
}

// ImportCountryPack validates and atomically installs a pack by country code.
func (r *CountryPackRepository) ImportCountryPack(ctx context.Context, data []byte) (geo.Summary, error) {
	pack, err := geo.ParsePack(data)
	if err != nil {
		return geo.Summary{}, err
	}
	encoded, err := json.Marshal(pack)
	if err != nil {
		return geo.Summary{}, fmt.Errorf("encode country pack: %w", err)
	}
	nowRaw := formatTime(time.Now().UTC())
	err = r.store.WithTx(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `
			INSERT INTO country_packs (code, version, builtin, source, attribution, data_json, imported_at, updated_at)
			VALUES (?, ?, 0, ?, ?, ?, ?, ?)
			ON CONFLICT(code) DO UPDATE SET
				version = excluded.version,
				builtin = 0,
				source = excluded.source,
				attribution = excluded.attribution,
				data_json = excluded.data_json,
				imported_at = excluded.imported_at,
				updated_at = excluded.updated_at`,
			pack.Code, pack.Version, pack.Source, pack.Attribution, string(encoded), nowRaw, nowRaw)
		return err
	})
	if err != nil {
		return geo.Summary{}, fmt.Errorf("import country pack: %w", err)
	}
	_, summary, err := scanCountryPackFull(ctx, r.store.db, pack.Code)
	if err != nil {
		return geo.Summary{}, err
	}
	return summary, nil
}

func countryPackExistsTx(ctx context.Context, q DBTX, code string) (bool, error) {
	var one int
	err := q.QueryRowContext(ctx, `SELECT 1 FROM country_packs WHERE code = ?`, strings.ToUpper(strings.TrimSpace(code))).Scan(&one)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("check country pack: %w", err)
	}
	return true, nil
}

type localizedPackNames struct {
	countries    map[string]string
	governorates map[string]string
	cities       map[string]string
	areas        map[string]string
}

// backfillLocalizedAddressNames fills Arabic snapshot names for addresses and
// order address snapshots created before a country pack had Arabic names. Only
// empty values or English-mirrored fallbacks are replaced, so custom text and
// already localized values remain untouched.
func (s *Store) backfillLocalizedAddressNames(ctx context.Context) error {
	rows, err := s.db.QueryContext(ctx, `SELECT code, data_json FROM country_packs`)
	if err != nil {
		return fmt.Errorf("list country packs for backfill: %w", err)
	}
	names := localizedPackNames{
		countries:    map[string]string{},
		governorates: map[string]string{},
		cities:       map[string]string{},
		areas:        map[string]string{},
	}
	for rows.Next() {
		var code, raw string
		if err := rows.Scan(&code, &raw); err != nil {
			rows.Close()
			return fmt.Errorf("scan country pack for backfill: %w", err)
		}
		pack, err := geo.ParsePack([]byte(raw))
		if err != nil {
			rows.Close()
			return fmt.Errorf("parse country pack %s for backfill: %w", code, err)
		}
		key := func(id string) string { return pack.Code + "\x00" + id }
		if arabic := strings.TrimSpace(pack.Names["ar"]); arabic != "" {
			names.countries[pack.Code] = arabic
		}
		for _, region := range pack.Regions {
			if arabic := strings.TrimSpace(region.Names["ar"]); arabic != "" {
				names.governorates[key(region.ID)] = arabic
			}
			for _, city := range region.Cities {
				if arabic := strings.TrimSpace(city.Names["ar"]); arabic != "" {
					names.cities[key(city.ID)] = arabic
				}
				for _, area := range city.Areas {
					if arabic := strings.TrimSpace(area.Names["ar"]); arabic != "" {
						names.areas[key(area.ID)] = arabic
					}
				}
			}
		}
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return fmt.Errorf("iterate country packs for backfill: %w", err)
	}
	if err := rows.Close(); err != nil {
		return fmt.Errorf("close country packs for backfill: %w", err)
	}

	type pendingUpdate struct {
		key                                      string
		countryAr, governorateAr, cityAr, areaAr string
	}
	type addressRow struct {
		key                                           string
		countryCode, countryName, countryAr           string
		governorateID, governorateName, governorateAr string
		cityID, cityName, cityAr                      string
		areaID, areaName, areaAr                      string
	}
	tables := []struct {
		name   string
		keyCol string
	}{
		{name: "customer_addresses", keyCol: "id"},
		{name: "order_addresses", keyCol: "order_id"},
	}

	return s.WithTx(ctx, func(tx *sql.Tx) error {
		for _, table := range tables {
			query := `SELECT ` + table.keyCol + `, country_code, country_name, country_name_ar,
				governorate_id, governorate_name, governorate_name_ar,
				city_id, city_name, city_name_ar, area_id, area_name, area_name_ar
				FROM ` + table.name + ` WHERE country_code <> ''`
			addressRows, err := tx.QueryContext(ctx, query)
			if err != nil {
				return fmt.Errorf("list %s for localized-name backfill: %w", table.name, err)
			}
			var pending []pendingUpdate
			for addressRows.Next() {
				var row addressRow
				if err := addressRows.Scan(&row.key, &row.countryCode, &row.countryName, &row.countryAr,
					&row.governorateID, &row.governorateName, &row.governorateAr,
					&row.cityID, &row.cityName, &row.cityAr,
					&row.areaID, &row.areaName, &row.areaAr); err != nil {
					addressRows.Close()
					return fmt.Errorf("scan %s for localized-name backfill: %w", table.name, err)
				}
				key := func(id string) string { return row.countryCode + "\x00" + id }
				update := pendingUpdate{key: row.key, countryAr: row.countryAr,
					governorateAr: row.governorateAr, cityAr: row.cityAr, areaAr: row.areaAr}
				changed := false
				if arabic := names.countries[row.countryCode]; arabic != "" &&
					(row.countryAr == "" || row.countryAr == row.countryName) && row.countryAr != arabic {
					update.countryAr = arabic
					changed = true
				}
				if arabic := names.governorates[key(row.governorateID)]; arabic != "" &&
					(row.governorateAr == "" || row.governorateAr == row.governorateName) && row.governorateAr != arabic {
					update.governorateAr = arabic
					changed = true
				}
				if arabic := names.cities[key(row.cityID)]; arabic != "" &&
					(row.cityAr == "" || row.cityAr == row.cityName) && row.cityAr != arabic {
					update.cityAr = arabic
					changed = true
				}
				if arabic := names.areas[key(row.areaID)]; arabic != "" &&
					(row.areaAr == "" || row.areaAr == row.areaName) && row.areaAr != arabic {
					update.areaAr = arabic
					changed = true
				}
				if changed {
					pending = append(pending, update)
				}
			}
			if err := addressRows.Err(); err != nil {
				addressRows.Close()
				return fmt.Errorf("iterate %s for localized-name backfill: %w", table.name, err)
			}
			if err := addressRows.Close(); err != nil {
				return fmt.Errorf("close %s for localized-name backfill: %w", table.name, err)
			}
			statement := `UPDATE ` + table.name + ` SET country_name_ar = ?, governorate_name_ar = ?,
				city_name_ar = ?, area_name_ar = ? WHERE ` + table.keyCol + ` = ?`
			for _, update := range pending {
				if _, err := tx.ExecContext(ctx, statement, update.countryAr, update.governorateAr,
					update.cityAr, update.areaAr, update.key); err != nil {
					return fmt.Errorf("backfill %s localized names: %w", table.name, err)
				}
			}
		}
		return nil
	})
}

// resolveAddressLocationTx validates a location against the installed pack in
// the same transaction. An empty or legacy free-text location is returned
// unchanged so old addresses stay editable.
func resolveAddressLocationTx(ctx context.Context, q DBTX, in domain.AddressLocation) (domain.AddressLocation, error) {
	code := strings.ToUpper(strings.TrimSpace(in.CountryCode))
	if code == "" {
		return normalizeLegacyLocation(in), nil
	}
	pack, _, err := scanCountryPackFull(ctx, q, code)
	if err != nil {
		return domain.AddressLocation{}, err
	}
	return pack.ResolveLocation(in)
}

func normalizeLegacyLocation(in domain.AddressLocation) domain.AddressLocation {
	out := domain.AddressLocation{
		CountryCode:       "",
		CountryName:       strings.TrimSpace(in.CountryName),
		CountryNameAr:     strings.TrimSpace(in.CountryNameAr),
		GovernorateID:     "",
		GovernorateName:   strings.TrimSpace(in.GovernorateName),
		GovernorateNameAr: strings.TrimSpace(in.GovernorateNameAr),
		CityID:            "",
		CityName:          strings.TrimSpace(in.CityName),
		CityNameAr:        strings.TrimSpace(in.CityNameAr),
		AreaID:            "",
		AreaName:          strings.TrimSpace(in.AreaName),
		AreaNameAr:        strings.TrimSpace(in.AreaNameAr),
		PostalCode:        strings.TrimSpace(in.PostalCode),
	}
	if out.CityNameAr == "" {
		out.CityNameAr = out.CityName
	}
	if out.AreaNameAr == "" {
		out.AreaNameAr = out.AreaName
	}
	if out.GovernorateNameAr == "" {
		out.GovernorateNameAr = out.GovernorateName
	}
	if out.CountryNameAr == "" {
		out.CountryNameAr = out.CountryName
	}
	return out
}

func locationColumns(l domain.AddressLocation) []any {
	return []any{
		l.CountryCode, l.CountryName, l.CountryNameAr,
		l.GovernorateID, l.GovernorateName, l.GovernorateNameAr,
		l.CityID, l.CityName, l.CityNameAr,
		l.AreaID, l.AreaName, l.AreaNameAr, l.PostalCode,
	}
}
