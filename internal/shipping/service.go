// Package shipping manages local shipping providers, frozen carrier zoning
// datasets and user-owned zone pricing. It never calls carrier APIs.
package shipping

import (
	"context"
	"embed"
	"encoding/json"
	"fmt"
	"math"
	"path"
	"regexp"
	"strconv"
	"strings"
	"unicode"

	"github.com/meridien-engine/meridien-desktop/internal/domain"
	"github.com/meridien-engine/meridien-desktop/internal/geo"
)

//go:embed datasets/*.json
var datasetFS embed.FS

// Repository is the persistence contract implemented by the SQLite store.
type Repository interface {
	ListProviders(ctx context.Context) ([]domain.ShippingProvider, error)
	GetProvider(ctx context.Context, code string) (*domain.ShippingProvider, error)
	InsertProvider(ctx context.Context, p *domain.ShippingProvider) (*domain.ShippingProvider, error)
	UpdateProvider(ctx context.Context, p *domain.ShippingProvider) (*domain.ShippingProvider, error)
	SetDefaultProvider(ctx context.Context, code string) error
	DefaultProviderCode(ctx context.Context) (string, error)
	ReplaceDataset(ctx context.Context, imp domain.ShippingImport) error
	ResetDataset(ctx context.Context, providerCode string) error
	DatasetRemoved(ctx context.Context, providerCode string) (bool, error)
	ListRegions(ctx context.Context, providerCode string) ([]domain.ShippingRegion, error)
	ListZones(ctx context.Context, providerCode, regionExternalID string) ([]domain.ShippingZone, error)
	GetZone(ctx context.Context, providerCode, regionExternalID, zoneExternalID string) (*domain.ShippingZone, error)
	ListAreas(ctx context.Context, providerCode, zoneExternalID string) ([]domain.ShippingArea, error)
	GetArea(ctx context.Context, providerCode, zoneExternalID, areaExternalID string) (*domain.ShippingArea, error)
	SetZonePrice(ctx context.Context, providerCode, zoneID string, priceCents int64) error
	ClearZonePrice(ctx context.Context, providerCode, zoneID string) error
	GetZonePrice(ctx context.Context, providerCode, zoneID string) (int64, bool, error)
	ListZonePriceOverrides(ctx context.Context, providerCode string) (map[string]int64, error)
}

// CountryPacks supplies the canonical geographic pack used when a provider is
// on the default map rather than an imported carrier dataset.
type CountryPacks interface {
	GetCountryPack(ctx context.Context, code string) (*geo.Pack, geo.Summary, error)
}

const defaultCountryCode = "EG"

var shippingCodePattern = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,39}$`)

// Service implements local shipping setup, dataset freezing and pricing.
type Service struct {
	repo  Repository
	packs CountryPacks
}

func NewService(repo Repository, packs CountryPacks) *Service {
	return &Service{repo: repo, packs: packs}
}

func (s *Service) ListProviders(ctx context.Context) ([]domain.ShippingProvider, error) {
	return s.repo.ListProviders(ctx)
}

func (s *Service) CreateProvider(ctx context.Context, nameEn, nameAr string) (*domain.ShippingProvider, error) {
	nameEn = strings.TrimSpace(nameEn)
	nameAr = strings.TrimSpace(nameAr)
	if nameEn == "" {
		return nil, fmt.Errorf("%w: shipping company name is required", domain.ErrInvalidShipping)
	}
	if len(nameEn) > 120 {
		return nil, fmt.Errorf("%w: shipping company name must be at most 120 characters", domain.ErrInvalidShipping)
	}
	if len(nameAr) > 120 {
		return nil, fmt.Errorf("%w: Arabic name must be at most 120 characters", domain.ErrInvalidShipping)
	}
	providers, err := s.repo.ListProviders(ctx)
	if err != nil {
		return nil, err
	}
	existing := make(map[string]bool, len(providers))
	for _, provider := range providers {
		existing[provider.Code] = true
	}
	base := slugify(nameEn)
	if base == "" {
		base = "provider"
	}
	code := base
	for suffix := 2; existing[code]; suffix++ {
		tail := "-" + strconv.Itoa(suffix)
		prefix := base
		if len(prefix)+len(tail) > 40 {
			prefix = strings.TrimRight(prefix[:40-len(tail)], "-")
		}
		code = prefix + tail
	}
	if !shippingCodePattern.MatchString(code) {
		return nil, fmt.Errorf("%w: could not derive a valid provider code", domain.ErrInvalidShipping)
	}
	return s.repo.InsertProvider(ctx, &domain.ShippingProvider{
		Code:              code,
		NameEn:            nameEn,
		NameAr:            nameAr,
		IsActive:          true,
		IsBuiltin:         false,
		UseDefaultMap:     true,
		DefaultPriceCents: 0,
	})
}

func (s *Service) UpdateProvider(ctx context.Context, code, nameEn, nameAr string, isActive bool, defaultPriceCents int64) (*domain.ShippingProvider, error) {
	code = strings.TrimSpace(code)
	provider, err := s.repo.GetProvider(ctx, code)
	if err != nil {
		return nil, err
	}
	nameEn = strings.TrimSpace(nameEn)
	nameAr = strings.TrimSpace(nameAr)
	if nameEn == "" {
		return nil, fmt.Errorf("%w: shipping company name is required", domain.ErrInvalidShipping)
	}
	if len(nameEn) > 120 || len(nameAr) > 120 {
		return nil, fmt.Errorf("%w: shipping company name is too long", domain.ErrInvalidShipping)
	}
	if defaultPriceCents < 0 {
		return nil, fmt.Errorf("%w: default price cannot be negative", domain.ErrInvalidShipping)
	}
	provider.NameEn = nameEn
	provider.NameAr = nameAr
	provider.IsActive = isActive
	provider.DefaultPriceCents = defaultPriceCents
	return s.repo.UpdateProvider(ctx, provider)
}

func (s *Service) SetDefaultProvider(ctx context.Context, code string) error {
	code = strings.TrimSpace(code)
	if code != "" {
		if _, err := s.repo.GetProvider(ctx, code); err != nil {
			return err
		}
	}
	return s.repo.SetDefaultProvider(ctx, code)
}

func (s *Service) DefaultProviderCode(ctx context.Context) (string, error) {
	return s.repo.DefaultProviderCode(ctx)
}

func slugify(value string) string {
	value = strings.ToLower(strings.TrimSpace(value))
	var b strings.Builder
	lastDash := false
	for _, r := range value {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
			lastDash = false
			continue
		}
		if !lastDash && b.Len() > 0 {
			b.WriteByte('-')
			lastDash = true
		}
	}
	return strings.Trim(b.String(), "-")
}

// ─── Dataset import ──────────────────────────────────────────────────────────

type coverageFile struct {
	FormatVersion int              `json:"formatVersion"`
	Provider      coverageMeta     `json:"provider"`
	Country       coverageCountry  `json:"country"`
	Dataset       coverageDataset  `json:"dataset"`
	Regions       []coverageRegion `json:"regions"`
}

type coverageMeta struct {
	ID    string            `json:"id"`
	Names map[string]string `json:"names"`
}

type coverageCountry struct {
	Code string `json:"code"`
}

type coverageDataset struct {
	Partial     bool            `json:"partial"`
	Kind        string          `json:"kind"`
	Version     string          `json:"version"`
	Source      json.RawMessage `json:"source"`
	LicenseNote string          `json:"licenseNote"`
}

type coverageNames map[string]string

func (n coverageNames) en() string { return strings.TrimSpace(n["en"]) }
func (n coverageNames) ar() string { return strings.TrimSpace(n["ar"]) }

type coverageRegion struct {
	ID     json.RawMessage `json:"id"`
	Names  coverageNames   `json:"names"`
	Cities []coverageCity  `json:"cities"`
}

type coverageCity struct {
	ID    json.RawMessage `json:"id"`
	Names coverageNames   `json:"names"`
	Areas []coverageArea  `json:"areas"`
}

type coverageArea struct {
	ID               json.RawMessage `json:"id"`
	Names            coverageNames   `json:"names"`
	PickupAvailable  *bool           `json:"pickupAvailability"`
	DropoffAvailable *bool           `json:"dropOffAvailability"`
}

// ImportDataset validates a normalized coverage JSON document and freezes it
// as the provider's active dataset. Re-import replaces the dataset while
// keeping zone prices keyed by external zone id.
func (s *Service) ImportDataset(ctx context.Context, providerCode string, data []byte) (*domain.ShippingDataset, error) {
	return s.importDataset(ctx, providerCode, data, false)
}

// EnsureBuiltinDatasets installs the embedded frozen coverage fixtures for
// built-in providers when they do not yet have a dataset. A user-imported
// dataset is never overwritten. Built-in fixture datasets stay flagged
// IsBuiltin so the UI can show their source/license note.
func (s *Service) EnsureBuiltinDatasets(ctx context.Context) error {
	entries, err := datasetFS.ReadDir("datasets")
	if err != nil {
		return fmt.Errorf("read built-in shipping datasets: %w", err)
	}
	for _, entry := range entries {
		if entry.IsDir() || path.Ext(entry.Name()) != ".json" {
			continue
		}
		providerCode := strings.TrimSuffix(entry.Name(), ".json")
		data, err := datasetFS.ReadFile("datasets/" + entry.Name())
		if err != nil {
			return fmt.Errorf("read built-in shipping dataset %s: %w", entry.Name(), err)
		}
		var header coverageFile
		if err := json.Unmarshal(data, &header); err != nil {
			return fmt.Errorf("parse built-in shipping dataset %s: %w", entry.Name(), err)
		}
		removed, err := s.repo.DatasetRemoved(ctx, providerCode)
		if err != nil {
			return fmt.Errorf("check removed built-in shipping dataset %s: %w", providerCode, err)
		}
		if removed {
			continue
		}
		provider, err := s.repo.GetProvider(ctx, providerCode)
		if err != nil {
			return err
		}
		if provider.Dataset != nil {
			if !provider.Dataset.IsBuiltin {
				continue
			}
			if provider.Dataset.Version == strings.TrimSpace(header.Dataset.Version) {
				continue
			}
		}
		if _, err := s.importDataset(ctx, providerCode, data, true); err != nil {
			return fmt.Errorf("seed built-in shipping dataset %s: %w", providerCode, err)
		}
	}
	return nil
}

func (s *Service) importDataset(ctx context.Context, providerCode string, data []byte, isBuiltin bool) (*domain.ShippingDataset, error) {
	providerCode = strings.TrimSpace(providerCode)
	if providerCode == "" {
		return nil, fmt.Errorf("%w: shipping provider is required", domain.ErrInvalidShipping)
	}
	if _, err := s.repo.GetProvider(ctx, providerCode); err != nil {
		return nil, err
	}
	if len(data) == 0 {
		return nil, fmt.Errorf("%w: dataset is empty", domain.ErrInvalidShippingDataset)
	}
	if len(data) > 8<<20 {
		return nil, fmt.Errorf("%w: dataset exceeds 8 MB", domain.ErrInvalidShippingDataset)
	}
	var file coverageFile
	if err := json.Unmarshal(data, &file); err != nil {
		return nil, fmt.Errorf("%w: invalid JSON: %v", domain.ErrInvalidShippingDataset, err)
	}
	if file.FormatVersion != 0 && file.FormatVersion != 1 {
		return nil, fmt.Errorf("%w: unsupported formatVersion %d", domain.ErrInvalidShippingDataset, file.FormatVersion)
	}
	if code := strings.ToUpper(strings.TrimSpace(file.Country.Code)); code != "" && code != defaultCountryCode {
		return nil, fmt.Errorf("%w: only Egypt (%s) shipping datasets are supported", domain.ErrInvalidShippingDataset, defaultCountryCode)
	}
	if len(file.Regions) == 0 {
		return nil, fmt.Errorf("%w: at least one region is required", domain.ErrInvalidShippingDataset)
	}
	seenRegions := map[string]bool{}
	seenCities := map[string]bool{}
	imp := domain.ShippingImport{
		Regions: make([]domain.ShippingImportRegion, 0, len(file.Regions)),
	}
	totalCities, totalAreas := 0, 0
	for ri, region := range file.Regions {
		nameEn := region.Names.en()
		if nameEn == "" {
			return nil, fmt.Errorf("%w: region %d needs an English name", domain.ErrInvalidShippingDataset, ri+1)
		}
		regionID := externalID(region.ID)
		if regionID == "" {
			regionID = "name:" + slugOrFallback(nameEn, "region")
		}
		regionID = uniqueID(regionID, seenRegions)
		if len(region.Cities) == 0 {
			return nil, fmt.Errorf("%w: region %q needs at least one city/zone", domain.ErrInvalidShippingDataset, nameEn)
		}
		importRegion := domain.ShippingImportRegion{
			ExternalID: regionID,
			NameEn:     nameEn,
			NameAr:     region.Names.ar(),
			Cities:     make([]domain.ShippingImportCity, 0, len(region.Cities)),
		}
		for ci, city := range region.Cities {
			cityNameEn := city.Names.en()
			if cityNameEn == "" {
				return nil, fmt.Errorf("%w: city/zone %d in region %q needs an English name", domain.ErrInvalidShippingDataset, ci+1, nameEn)
			}
			cityID := externalID(city.ID)
			if cityID == "" {
				cityID = "name:" + slugOrFallback(cityNameEn, "zone")
			}
			cityID = uniqueID(cityID, seenCities)
			importCity := domain.ShippingImportCity{
				ExternalID: cityID,
				NameEn:     cityNameEn,
				NameAr:     city.Names.ar(),
				Areas:      make([]domain.ShippingImportArea, 0, len(city.Areas)),
			}
			seenAreas := map[string]bool{}
			for ai, area := range city.Areas {
				areaNameEn := area.Names.en()
				if areaNameEn == "" {
					return nil, fmt.Errorf("%w: area %d in city/zone %q needs an English name", domain.ErrInvalidShippingDataset, ai+1, cityNameEn)
				}
				areaID := externalID(area.ID)
				if areaID == "" {
					areaID = "name:" + slugOrFallback(areaNameEn, "area")
				}
				areaID = uniqueID(areaID, seenAreas)
				importCity.Areas = append(importCity.Areas, domain.ShippingImportArea{
					ExternalID:       areaID,
					NameEn:           areaNameEn,
					NameAr:           area.Names.ar(),
					PickupAvailable:  area.PickupAvailable,
					DropoffAvailable: area.DropoffAvailable,
				})
			}
			totalCities++
			totalAreas += len(importCity.Areas)
			if totalCities > 20000 || totalAreas > 200000 {
				return nil, fmt.Errorf("%w: dataset is too large", domain.ErrInvalidShippingDataset)
			}
			importRegion.Cities = append(importRegion.Cities, importCity)
		}
		imp.Regions = append(imp.Regions, importRegion)
	}
	sourceJSON := "{}"
	if len(file.Dataset.Source) > 0 && strings.TrimSpace(string(file.Dataset.Source)) != "null" {
		if !json.Valid(file.Dataset.Source) {
			return nil, fmt.Errorf("%w: dataset source metadata is invalid", domain.ErrInvalidShippingDataset)
		}
		sourceJSON = string(file.Dataset.Source)
	}
	version := strings.TrimSpace(file.Dataset.Version)
	if version == "" {
		version = "imported"
	}
	kind := strings.TrimSpace(file.Dataset.Kind)
	if kind == "" {
		kind = "carrier_dataset"
	}
	imp.Dataset = domain.ShippingDataset{
		ProviderCode: providerCode,
		Version:      version,
		Kind:         kind,
		Partial:      file.Dataset.Partial,
		IsBuiltin:    isBuiltin,
		SourceJSON:   sourceJSON,
		LicenseNote:  strings.TrimSpace(file.Dataset.LicenseNote),
		RegionCount:  len(imp.Regions),
		CityCount:    totalCities,
		AreaCount:    totalAreas,
	}
	if err := s.repo.ReplaceDataset(ctx, imp); err != nil {
		return nil, err
	}
	provider, err := s.repo.GetProvider(ctx, providerCode)
	if err != nil {
		return nil, err
	}
	if provider.Dataset == nil {
		return nil, fmt.Errorf("load imported shipping dataset: missing metadata")
	}
	return provider.Dataset, nil
}

func externalID(raw json.RawMessage) string {
	text := strings.TrimSpace(string(raw))
	if text == "" || text == "null" {
		return ""
	}
	var s string
	if err := json.Unmarshal(raw, &s); err == nil {
		return strings.TrimSpace(s)
	}
	var n json.Number
	if err := json.Unmarshal(raw, &n); err == nil {
		return strings.TrimSpace(n.String())
	}
	return ""
}

func slugOrFallback(name, fallback string) string {
	slug := slugify(name)
	if slug == "" {
		return fallback
	}
	if len(slug) > 80 {
		slug = slug[:80]
	}
	return slug
}

func uniqueID(id string, seen map[string]bool) string {
	base := id
	for suffix := 2; seen[id]; suffix++ {
		id = base + "-" + strconv.Itoa(suffix)
	}
	seen[id] = true
	return id
}

func (s *Service) ResetDataset(ctx context.Context, providerCode string) error {
	return s.repo.ResetDataset(ctx, strings.TrimSpace(providerCode))
}

// ─── Destination queries ─────────────────────────────────────────────────────

func (s *Service) ListRegions(ctx context.Context, providerCode string) ([]domain.ShippingRegion, error) {
	provider, err := s.repo.GetProvider(ctx, strings.TrimSpace(providerCode))
	if err != nil {
		return nil, err
	}
	if provider.UseDefaultMap || provider.Dataset == nil {
		pack, err := s.canonicalPack(ctx)
		if err != nil {
			return nil, err
		}
		out := make([]domain.ShippingRegion, 0, len(pack.Regions))
		for ri, region := range pack.Regions {
			areas := 0
			for _, city := range region.Cities {
				areas += len(city.Areas)
			}
			nameAr := region.Names["ar"]
			if nameAr == "" {
				nameAr = region.Names["en"]
			}
			out = append(out, domain.ShippingRegion{
				ExternalID: region.ID,
				NameEn:     region.Names["en"],
				NameAr:     nameAr,
				ZoneCount:  len(region.Cities),
				AreaCount:  areas,
				SortOrder:  ri,
			})
		}
		return out, nil
	}
	return s.repo.ListRegions(ctx, provider.Code)
}

func (s *Service) ListZones(ctx context.Context, providerCode, regionExternalID string) ([]domain.ShippingZone, error) {
	provider, err := s.repo.GetProvider(ctx, strings.TrimSpace(providerCode))
	if err != nil {
		return nil, err
	}
	regionExternalID = strings.TrimSpace(regionExternalID)
	if provider.UseDefaultMap || provider.Dataset == nil {
		pack, err := s.canonicalPack(ctx)
		if err != nil {
			return nil, err
		}
		region := findRegion(pack, regionExternalID)
		if region == nil {
			return nil, domain.ErrNotFound
		}
		overrides, err := s.repo.ListZonePriceOverrides(ctx, provider.Code)
		if err != nil {
			return nil, err
		}
		out := make([]domain.ShippingZone, 0, len(region.Cities))
		for ci, city := range region.Cities {
			nameAr := city.Names["ar"]
			if nameAr == "" {
				nameAr = city.Names["en"]
			}
			price := provider.DefaultPriceCents
			hasOverride := false
			if override, ok := overrides[city.ID]; ok {
				price = override
				hasOverride = true
			}
			out = append(out, domain.ShippingZone{
				ExternalID:        city.ID,
				RegionExternalID:  region.ID,
				NameEn:            city.Names["en"],
				NameAr:            nameAr,
				AreaCount:         len(city.Areas),
				DefaultPriceCents: provider.DefaultPriceCents,
				PriceCents:        price,
				HasOverride:       hasOverride,
				SortOrder:         ci,
			})
		}
		return out, nil
	}
	return s.repo.ListZones(ctx, provider.Code, regionExternalID)
}

func (s *Service) ListAreas(ctx context.Context, providerCode, zoneExternalID string) ([]domain.ShippingArea, error) {
	provider, err := s.repo.GetProvider(ctx, strings.TrimSpace(providerCode))
	if err != nil {
		return nil, err
	}
	zoneExternalID = strings.TrimSpace(zoneExternalID)
	if provider.UseDefaultMap || provider.Dataset == nil {
		pack, err := s.canonicalPack(ctx)
		if err != nil {
			return nil, err
		}
		city := findCity(pack, zoneExternalID)
		if city == nil {
			return nil, domain.ErrNotFound
		}
		out := make([]domain.ShippingArea, 0, len(city.Areas))
		for ai, area := range city.Areas {
			nameAr := area.Names["ar"]
			if nameAr == "" {
				nameAr = area.Names["en"]
			}
			out = append(out, domain.ShippingArea{
				ExternalID:     area.ID,
				ZoneExternalID: city.ID,
				NameEn:         area.Names["en"],
				NameAr:         nameAr,
				SortOrder:      ai,
			})
		}
		return out, nil
	}
	return s.repo.ListAreas(ctx, provider.Code, zoneExternalID)
}

func (s *Service) GetZone(ctx context.Context, providerCode, regionExternalID, zoneExternalID string) (*domain.ShippingZone, error) {
	provider, err := s.repo.GetProvider(ctx, strings.TrimSpace(providerCode))
	if err != nil {
		return nil, err
	}
	if provider.UseDefaultMap || provider.Dataset == nil {
		pack, err := s.canonicalPack(ctx)
		if err != nil {
			return nil, err
		}
		region := findRegion(pack, regionExternalID)
		if region == nil {
			return nil, domain.ErrNotFound
		}
		for ci, city := range region.Cities {
			if city.ID != zoneExternalID {
				continue
			}
			price := provider.DefaultPriceCents
			hasOverride := false
			if override, ok, err := s.repo.GetZonePrice(ctx, provider.Code, city.ID); err != nil {
				return nil, err
			} else if ok {
				price = override
				hasOverride = true
			}
			nameAr := city.Names["ar"]
			if nameAr == "" {
				nameAr = city.Names["en"]
			}
			return &domain.ShippingZone{
				ExternalID:        city.ID,
				RegionExternalID:  region.ID,
				NameEn:            city.Names["en"],
				NameAr:            nameAr,
				AreaCount:         len(city.Areas),
				DefaultPriceCents: provider.DefaultPriceCents,
				PriceCents:        price,
				HasOverride:       hasOverride,
				SortOrder:         ci,
			}, nil
		}
		return nil, domain.ErrNotFound
	}
	return s.repo.GetZone(ctx, provider.Code, regionExternalID, zoneExternalID)
}

func (s *Service) GetArea(ctx context.Context, providerCode, zoneExternalID, areaExternalID string) (*domain.ShippingArea, error) {
	provider, err := s.repo.GetProvider(ctx, strings.TrimSpace(providerCode))
	if err != nil {
		return nil, err
	}
	if provider.UseDefaultMap || provider.Dataset == nil {
		pack, err := s.canonicalPack(ctx)
		if err != nil {
			return nil, err
		}
		city := findCity(pack, zoneExternalID)
		if city == nil {
			return nil, domain.ErrNotFound
		}
		for ai, area := range city.Areas {
			if area.ID != areaExternalID {
				continue
			}
			nameAr := area.Names["ar"]
			if nameAr == "" {
				nameAr = area.Names["en"]
			}
			return &domain.ShippingArea{
				ExternalID:     area.ID,
				ZoneExternalID: city.ID,
				NameEn:         area.Names["en"],
				NameAr:         nameAr,
				SortOrder:      ai,
			}, nil
		}
		return nil, domain.ErrNotFound
	}
	return s.repo.GetArea(ctx, provider.Code, zoneExternalID, areaExternalID)
}

func (s *Service) SetZonePrice(ctx context.Context, providerCode, regionExternalID, zoneExternalID string, priceCents int64) (*domain.ShippingZone, error) {
	if priceCents < 0 || priceCents > math.MaxInt64/100 {
		return nil, fmt.Errorf("%w: zone price is invalid", domain.ErrInvalidShipping)
	}
	providerCode = strings.TrimSpace(providerCode)
	if _, err := s.GetZone(ctx, providerCode, regionExternalID, zoneExternalID); err != nil {
		return nil, err
	}
	if err := s.repo.SetZonePrice(ctx, providerCode, zoneExternalID, priceCents); err != nil {
		return nil, err
	}
	return s.GetZone(ctx, providerCode, regionExternalID, zoneExternalID)
}

func (s *Service) ClearZonePrice(ctx context.Context, providerCode, regionExternalID, zoneExternalID string) (*domain.ShippingZone, error) {
	providerCode = strings.TrimSpace(providerCode)
	if _, err := s.GetZone(ctx, providerCode, regionExternalID, zoneExternalID); err != nil {
		return nil, err
	}
	if err := s.repo.ClearZonePrice(ctx, providerCode, zoneExternalID); err != nil {
		return nil, err
	}
	return s.GetZone(ctx, providerCode, regionExternalID, zoneExternalID)
}

// ResolveDestination validates a carrier destination and returns its frozen
// names plus the effective zone price. When providerCode is empty the configured
// default provider is used.
func (s *Service) ResolveDestination(ctx context.Context, providerCode, regionExternalID, zoneExternalID, areaExternalID string) (*domain.ResolvedShippingDestination, error) {
	providerCode = strings.TrimSpace(providerCode)
	if providerCode == "" {
		code, err := s.repo.DefaultProviderCode(ctx)
		if err != nil {
			return nil, err
		}
		if code == "" {
			return nil, fmt.Errorf("%w: no default shipping company is configured", domain.ErrInvalidShipping)
		}
		providerCode = code
	}
	provider, err := s.repo.GetProvider(ctx, providerCode)
	if err != nil {
		return nil, err
	}
	if !provider.IsActive {
		return nil, fmt.Errorf("%w: shipping company %q is not active", domain.ErrInvalidShipping, provider.NameEn)
	}
	regionExternalID = strings.TrimSpace(regionExternalID)
	zoneExternalID = strings.TrimSpace(zoneExternalID)
	areaExternalID = strings.TrimSpace(areaExternalID)
	if regionExternalID == "" {
		return nil, fmt.Errorf("%w: shipping region is required", domain.ErrInvalidShipping)
	}
	if zoneExternalID == "" {
		return nil, fmt.Errorf("%w: shipping zone is required", domain.ErrInvalidShipping)
	}
	zone, err := s.GetZone(ctx, providerCode, regionExternalID, zoneExternalID)
	if err != nil {
		if err == domain.ErrNotFound {
			return nil, fmt.Errorf("%w: shipping zone is not valid for the selected region", domain.ErrInvalidShipping)
		}
		return nil, err
	}
	region, err := s.findRegionByID(ctx, provider, regionExternalID)
	if err != nil {
		return nil, err
	}
	out := &domain.ResolvedShippingDestination{
		ProviderCode:   provider.Code,
		ProviderName:   provider.NameEn,
		ProviderNameAr: provider.NameAr,
		RegionID:       region.ExternalID,
		RegionName:     region.NameEn,
		RegionNameAr:   region.NameAr,
		ZoneID:         zone.ExternalID,
		ZoneName:       zone.NameEn,
		ZoneNameAr:     zone.NameAr,
		PriceCents:     zone.PriceCents,
	}
	if areaExternalID != "" {
		area, err := s.GetArea(ctx, providerCode, zoneExternalID, areaExternalID)
		if err != nil {
			if err == domain.ErrNotFound {
				return nil, fmt.Errorf("%w: shipping area is not valid for the selected zone", domain.ErrInvalidShipping)
			}
			return nil, err
		}
		out.AreaID = area.ExternalID
		out.AreaName = area.NameEn
		out.AreaNameAr = area.NameAr
	}
	return out, nil
}

func (s *Service) findRegionByID(ctx context.Context, provider *domain.ShippingProvider, regionExternalID string) (*domain.ShippingRegion, error) {
	regions, err := s.ListRegions(ctx, provider.Code)
	if err != nil {
		return nil, err
	}
	for i := range regions {
		if regions[i].ExternalID == regionExternalID {
			return &regions[i], nil
		}
	}
	return nil, fmt.Errorf("%w: shipping region is not valid for the selected provider", domain.ErrInvalidShipping)
}

func (s *Service) canonicalPack(ctx context.Context) (*geo.Pack, error) {
	pack, _, err := s.packs.GetCountryPack(ctx, defaultCountryCode)
	if err != nil {
		return nil, fmt.Errorf("load canonical country map: %w", err)
	}
	return pack, nil
}

func findRegion(pack *geo.Pack, id string) *geo.Region {
	for i := range pack.Regions {
		if pack.Regions[i].ID == id {
			return &pack.Regions[i]
		}
	}
	return nil
}

func findCity(pack *geo.Pack, id string) *geo.City {
	for ri := range pack.Regions {
		for ci := range pack.Regions[ri].Cities {
			if pack.Regions[ri].Cities[ci].ID == id {
				return &pack.Regions[ri].Cities[ci]
			}
		}
	}
	return nil
}

// ResolveAddress matches an order/customer address against a carrier's frozen
// destination hierarchy (or the canonical map when no dataset is imported).
// Matching is local and exact-first; ambiguous or missing fields are left
// unmatched so the UI can ask the user to choose only those fields.
func (s *Service) ResolveAddress(ctx context.Context, providerCode string, location domain.AddressLocation) (*domain.ShippingAddressResolution, error) {
	providerCode = strings.TrimSpace(providerCode)
	if providerCode == "" {
		code, err := s.repo.DefaultProviderCode(ctx)
		if err != nil {
			return nil, err
		}
		if code == "" {
			return nil, fmt.Errorf("%w: no default shipping company is configured", domain.ErrInvalidShipping)
		}
		providerCode = code
	}
	provider, err := s.repo.GetProvider(ctx, providerCode)
	if err != nil {
		return nil, err
	}
	if !provider.IsActive {
		return nil, fmt.Errorf("%w: shipping company %q is not active", domain.ErrInvalidShipping, provider.NameEn)
	}
	out := &domain.ShippingAddressResolution{
		ProviderCode:   provider.Code,
		ProviderName:   provider.NameEn,
		ProviderNameAr: provider.NameAr,
	}
	regions, err := s.ListRegions(ctx, provider.Code)
	if err != nil {
		return nil, err
	}
	region := matchRegion(regions, location)
	if region == nil {
		return out, nil
	}
	out.RegionID = region.ExternalID
	out.RegionName = region.NameEn
	out.RegionNameAr = region.NameAr
	out.RegionMatched = true

	zones, err := s.ListZones(ctx, provider.Code, region.ExternalID)
	if err != nil {
		return nil, err
	}
	zone := matchZone(zones, location)
	if zone == nil {
		return out, nil
	}
	out.ZoneID = zone.ExternalID
	out.ZoneName = zone.NameEn
	out.ZoneNameAr = zone.NameAr
	out.ZoneMatched = true
	out.PriceCents = zone.PriceCents
	out.HasPrice = true

	areas, err := s.ListAreas(ctx, provider.Code, zone.ExternalID)
	if err != nil {
		return nil, err
	}
	if area := matchArea(areas, location); area != nil {
		out.AreaID = area.ExternalID
		out.AreaName = area.NameEn
		out.AreaNameAr = area.NameAr
		out.AreaMatched = true
	}
	return out, nil
}

var matchTextReplacer = strings.NewReplacer(
	"أ", "ا", "إ", "ا", "آ", "ا", "ٱ", "ا",
	"ى", "ي", "ة", "ه", "ؤ", "و", "ئ", "ي",
)

func normalizeMatchText(value string) string {
	value = strings.ToLower(strings.TrimSpace(value))
	value = matchTextReplacer.Replace(value)
	var b strings.Builder
	lastSpace := false
	for _, r := range value {
		switch {
		case unicode.Is(unicode.Mn, r) || r == '\u0640':
			continue
		case unicode.IsLetter(r) || unicode.IsDigit(r):
			b.WriteRune(r)
			lastSpace = false
		case unicode.IsSpace(r) || strings.ContainsRune("-/_(),.", r):
			if b.Len() > 0 && !lastSpace {
				b.WriteByte(' ')
				lastSpace = true
			}
		}
	}
	return strings.TrimSpace(b.String())
}

func normalizedNames(values ...string) []string {
	out := make([]string, 0, len(values))
	seen := make(map[string]bool, len(values))
	for _, value := range values {
		name := normalizeMatchText(value)
		if name == "" || seen[name] {
			continue
		}
		seen[name] = true
		out = append(out, name)
	}
	return out
}

func exactNameMatch(candidateNames, targetNames []string) bool {
	for _, candidate := range candidateNames {
		for _, target := range targetNames {
			if candidate == target {
				return true
			}
		}
	}
	return false
}

func looseNameMatch(candidateNames, targetNames []string) bool {
	for _, candidate := range candidateNames {
		for _, target := range targetNames {
			if len(candidate) < 4 || len(target) < 4 {
				continue
			}
			if strings.Contains(candidate, target) || strings.Contains(target, candidate) {
				return true
			}
		}
	}
	return false
}

func pickUniqueMatch(candidateCount int, exactMatches, looseMatches []int) int {
	if candidateCount == 0 {
		return -1
	}
	if len(exactMatches) == 1 {
		return exactMatches[0]
	}
	if len(exactMatches) > 1 {
		return -1
	}
	if len(looseMatches) == 1 {
		return looseMatches[0]
	}
	return -1
}

func matchRegion(regions []domain.ShippingRegion, location domain.AddressLocation) *domain.ShippingRegion {
	if id := strings.TrimSpace(location.GovernorateID); id != "" {
		for i := range regions {
			if regions[i].ExternalID == id {
				return &regions[i]
			}
		}
	}
	targets := normalizedNames(location.GovernorateName, location.GovernorateNameAr)
	if len(targets) == 0 {
		return nil
	}
	exact := make([]int, 0, 1)
	loose := make([]int, 0, 1)
	for i := range regions {
		names := normalizedNames(regions[i].NameEn, regions[i].NameAr)
		if exactNameMatch(names, targets) {
			exact = append(exact, i)
		} else if looseNameMatch(names, targets) {
			loose = append(loose, i)
		}
	}
	if idx := pickUniqueMatch(len(regions), exact, loose); idx >= 0 {
		return &regions[idx]
	}
	return nil
}

func matchZone(zones []domain.ShippingZone, location domain.AddressLocation) *domain.ShippingZone {
	if id := strings.TrimSpace(location.CityID); id != "" {
		for i := range zones {
			if zones[i].ExternalID == id {
				return &zones[i]
			}
		}
	}
	targets := normalizedNames(location.CityName, location.CityNameAr)
	if len(targets) == 0 {
		return nil
	}
	exact := make([]int, 0, 1)
	loose := make([]int, 0, 1)
	for i := range zones {
		names := normalizedNames(zones[i].NameEn, zones[i].NameAr)
		if exactNameMatch(names, targets) {
			exact = append(exact, i)
		} else if looseNameMatch(names, targets) {
			loose = append(loose, i)
		}
	}
	if idx := pickUniqueMatch(len(zones), exact, loose); idx >= 0 {
		return &zones[idx]
	}
	return nil
}

func matchArea(areas []domain.ShippingArea, location domain.AddressLocation) *domain.ShippingArea {
	if id := strings.TrimSpace(location.AreaID); id != "" {
		for i := range areas {
			if areas[i].ExternalID == id {
				return &areas[i]
			}
		}
	}
	targets := normalizedNames(location.AreaName, location.AreaNameAr)
	if len(targets) == 0 {
		return nil
	}
	exact := make([]int, 0, 1)
	loose := make([]int, 0, 1)
	for i := range areas {
		names := normalizedNames(areas[i].NameEn, areas[i].NameAr)
		if exactNameMatch(names, targets) {
			exact = append(exact, i)
		} else if looseNameMatch(names, targets) {
			loose = append(loose, i)
		}
	}
	if idx := pickUniqueMatch(len(areas), exact, loose); idx >= 0 {
		return &areas[idx]
	}
	return nil
}
