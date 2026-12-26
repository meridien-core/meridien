// Package geo defines the versioned country address-data pack format and
// ships the built-in packs embedded in the desktop binary.
package geo

import (
	"embed"
	"encoding/json"
	"fmt"
	"io/fs"
	"regexp"
	"sort"
	"strings"

	"github.com/meridien-engine/meridien-desktop/internal/domain"
)

const FormatVersion = 1

const maxPackBytes = 5 << 20

// Names holds localized names. English ("en") is required; Arabic ("ar") is
// optional and falls back to English in the UI.
type Names map[string]string

type Area struct {
	ID    string `json:"id"`
	Names Names  `json:"names"`
}

type City struct {
	ID    string `json:"id"`
	Names Names  `json:"names"`
	Areas []Area `json:"areas"`
}

type Region struct {
	ID     string `json:"id"`
	Names  Names  `json:"names"`
	Cities []City `json:"cities"`
}

// Pack is the portable, versioned country data format. A pack is the unit that
// is embedded, imported from a local file, and (in future) downloaded.
type Pack struct {
	FormatVersion int              `json:"formatVersion"`
	Code          string           `json:"code"`
	Version       string           `json:"version"`
	Names         Names            `json:"names"`
	Labels        map[string]Names `json:"labels"`
	Source        string           `json:"source,omitempty"`
	Attribution   string           `json:"attribution,omitempty"`
	Regions       []Region         `json:"regions"`
}

// Summary is the metadata shown in Settings → Countries & regions.
type Summary struct {
	Code        string `json:"code"`
	Names       Names  `json:"names"`
	Version     string `json:"version"`
	Builtin     bool   `json:"builtin"`
	Source      string `json:"source"`
	Attribution string `json:"attribution"`
	Regions     int    `json:"regions"`
	Cities      int    `json:"cities"`
	Areas       int    `json:"areas"`
	UpdatedAt   string `json:"updatedAt"`
}

//go:embed packs/*.json
var packFS embed.FS

var codePattern = regexp.MustCompile(`^[A-Z]{2}$`)

// ParsePack decodes and validates a country pack from raw JSON.
func ParsePack(data []byte) (*Pack, error) {
	if len(data) == 0 {
		return nil, fmt.Errorf("%w: country pack is empty", domain.ErrInvalidCountryPack)
	}
	if len(data) > maxPackBytes {
		return nil, fmt.Errorf("%w: country pack exceeds 5 MB", domain.ErrInvalidCountryPack)
	}
	var p Pack
	decoder := json.NewDecoder(strings.NewReader(string(data)))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&p); err != nil {
		return nil, fmt.Errorf("%w: invalid JSON: %v", domain.ErrInvalidCountryPack, err)
	}
	if err := p.NormalizeAndValidate(); err != nil {
		return nil, err
	}
	return &p, nil
}

// NormalizeAndValidate cleans identifiers and names and checks structural
// rules. It also guarantees unique identifiers across the whole pack.
func (p *Pack) NormalizeAndValidate() error {
	if p.FormatVersion == 0 {
		p.FormatVersion = FormatVersion
	}
	if p.FormatVersion != FormatVersion {
		return fmt.Errorf("%w: unsupported formatVersion %d", domain.ErrInvalidCountryPack, p.FormatVersion)
	}
	p.Code = strings.ToUpper(strings.TrimSpace(p.Code))
	if !codePattern.MatchString(p.Code) {
		return fmt.Errorf("%w: country code must be two letters (ISO 3166-1 alpha-2)", domain.ErrInvalidCountryPack)
	}
	p.Version = strings.TrimSpace(p.Version)
	if p.Version == "" {
		p.Version = "1"
	}
	if err := normalizeNames(p.Names, "country"); err != nil {
		return err
	}
	for key, labels := range p.Labels {
		if err := normalizeNames(labels, "label "+key); err != nil {
			return err
		}
	}
	if len(p.Regions) == 0 {
		return fmt.Errorf("%w: at least one governorate/region is required", domain.ErrInvalidCountryPack)
	}
	if len(p.Regions) > 1000 {
		return fmt.Errorf("%w: too many governorates/regions", domain.ErrInvalidCountryPack)
	}
	seen := map[string]bool{}
	totalCities, totalAreas := 0, 0
	for ri := range p.Regions {
		region := &p.Regions[ri]
		region.ID = strings.TrimSpace(region.ID)
		if region.ID == "" {
			return fmt.Errorf("%w: region %d needs an id", domain.ErrInvalidCountryPack, ri+1)
		}
		if seen[region.ID] {
			return fmt.Errorf("%w: duplicate id %q", domain.ErrInvalidCountryPack, region.ID)
		}
		seen[region.ID] = true
		if err := normalizeNames(region.Names, "region"); err != nil {
			return err
		}
		if len(region.Cities) == 0 {
			return fmt.Errorf("%w: region %q needs at least one city", domain.ErrInvalidCountryPack, region.ID)
		}
		for ci := range region.Cities {
			city := &region.Cities[ci]
			city.ID = strings.TrimSpace(city.ID)
			if city.ID == "" {
				return fmt.Errorf("%w: city in region %q needs an id", domain.ErrInvalidCountryPack, region.ID)
			}
			if seen[city.ID] {
				return fmt.Errorf("%w: duplicate id %q", domain.ErrInvalidCountryPack, city.ID)
			}
			seen[city.ID] = true
			if err := normalizeNames(city.Names, "city"); err != nil {
				return err
			}
			totalCities++
			if totalCities > 20000 {
				return fmt.Errorf("%w: too many cities", domain.ErrInvalidCountryPack)
			}
			for ai := range city.Areas {
				area := &city.Areas[ai]
				area.ID = strings.TrimSpace(area.ID)
				if area.ID == "" {
					return fmt.Errorf("%w: area in city %q needs an id", domain.ErrInvalidCountryPack, city.ID)
				}
				if seen[area.ID] {
					return fmt.Errorf("%w: duplicate id %q", domain.ErrInvalidCountryPack, area.ID)
				}
				seen[area.ID] = true
				if err := normalizeNames(area.Names, "area"); err != nil {
					return err
				}
				totalAreas++
				if totalAreas > 200000 {
					return fmt.Errorf("%w: too many areas", domain.ErrInvalidCountryPack)
				}
			}
		}
	}
	p.Source = strings.TrimSpace(p.Source)
	p.Attribution = strings.TrimSpace(p.Attribution)
	return nil
}

func normalizeNames(names Names, what string) error {
	if names == nil {
		return fmt.Errorf("%w: %s needs a name", domain.ErrInvalidCountryPack, what)
	}
	cleaned := Names{}
	for lang, value := range names {
		value = strings.TrimSpace(value)
		if value != "" {
			cleaned[lang] = value
		}
	}
	if len(cleaned["en"]) == 0 {
		return fmt.Errorf("%w: %s needs an English name", domain.ErrInvalidCountryPack, what)
	}
	for lang, value := range cleaned {
		if lang == "" || len(value) > 200 {
			return fmt.Errorf("%w: %s has an invalid localized name", domain.ErrInvalidCountryPack, what)
		}
	}
	// Keep the required/known languages only plus any future locale codes.
	p := Names{}
	p["en"] = cleaned["en"]
	if cleaned["ar"] != "" {
		p["ar"] = cleaned["ar"]
	}
	for lang, value := range cleaned {
		if lang != "en" && lang != "ar" {
			p[lang] = value
		}
	}
	replaceNames(names, p)
	return nil
}

func replaceNames(dst Names, src Names) {
	for key := range dst {
		delete(dst, key)
	}
	for key, value := range src {
		dst[key] = value
	}
}

func (p *Pack) Summary() Summary {
	cities, areas := 0, 0
	for _, region := range p.Regions {
		cities += len(region.Cities)
		for _, city := range region.Cities {
			areas += len(city.Areas)
		}
	}
	return Summary{
		Code:        p.Code,
		Names:       p.Names,
		Version:     p.Version,
		Source:      p.Source,
		Attribution: p.Attribution,
		Regions:     len(p.Regions),
		Cities:      cities,
		Areas:       areas,
	}
}

// Label returns the localized label for admin1/admin2/area, falling back to
// English and then to a default.
func (p *Pack) Label(level, lang, fallback string) string {
	if lang == "" {
		lang = "en"
	}
	if names, ok := p.Labels[level]; ok {
		if value := strings.TrimSpace(names[lang]); value != "" {
			return value
		}
		if value := strings.TrimSpace(names["en"]); value != "" {
			return value
		}
	}
	return fallback
}

// ResolveLocation validates a submitted address location against the pack and
// returns a canonical copy with names resolved from the dataset. An entirely
// empty location is returned unchanged to keep pre-geography legacy addresses
// editable.
func (p *Pack) ResolveLocation(in domain.AddressLocation) (domain.AddressLocation, error) {
	code := strings.ToUpper(strings.TrimSpace(in.CountryCode))
	if code == "" && strings.TrimSpace(in.GovernorateID) == "" && strings.TrimSpace(in.CityID) == "" &&
		strings.TrimSpace(in.AreaID) == "" {
		// Legacy/free-text location preserved without dataset ids.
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
		if out.GovernorateName == "" && out.CityName == "" && out.AreaName == "" && out.PostalCode == "" {
			return domain.AddressLocation{}, nil
		}
		// Existing migrated addresses keep their free-text city/area/postal.
		if out.CountryCode != "" {
			return out, nil
		}
		if out.CityName != "" || out.AreaName != "" {
			return out, nil
		}
		return out, nil
	}
	if code == "" {
		return domain.AddressLocation{}, fmt.Errorf("%w: country is required", domain.ErrInvalidAddress)
	}
	if code != p.Code {
		return domain.AddressLocation{}, fmt.Errorf("%w: country %q is not available", domain.ErrInvalidAddress, code)
	}

	govID := strings.TrimSpace(in.GovernorateID)
	if govID == "" {
		return domain.AddressLocation{}, fmt.Errorf("%w: governorate/region is required", domain.ErrInvalidAddress)
	}
	var region *Region
	for ri := range p.Regions {
		if p.Regions[ri].ID == govID {
			region = &p.Regions[ri]
			break
		}
	}
	if region == nil {
		return domain.AddressLocation{}, fmt.Errorf("%w: governorate/region is not valid for %s", domain.ErrInvalidAddress, p.Code)
	}

	cityID := strings.TrimSpace(in.CityID)
	if cityID == "" {
		return domain.AddressLocation{}, fmt.Errorf("%w: city is required", domain.ErrInvalidAddress)
	}
	var city *City
	for ci := range region.Cities {
		if region.Cities[ci].ID == cityID {
			city = &region.Cities[ci]
			break
		}
	}
	if city == nil {
		return domain.AddressLocation{}, fmt.Errorf("%w: city is not valid for the selected governorate/region", domain.ErrInvalidAddress)
	}

	areaID := strings.TrimSpace(in.AreaID)
	areaName := strings.TrimSpace(in.AreaName)
	areaNameAr := strings.TrimSpace(in.AreaNameAr)
	if areaID != "" {
		found := false
		for ai := range city.Areas {
			if city.Areas[ai].ID == areaID {
				areaName = city.Areas[ai].Names["en"]
				areaNameAr = city.Areas[ai].Names["ar"]
				if areaNameAr == "" {
					areaNameAr = areaName
				}
				found = true
				break
			}
		}
		if !found {
			return domain.AddressLocation{}, fmt.Errorf("%w: area is not valid for the selected city", domain.ErrInvalidAddress)
		}
	} else {
		if len(areaName) > 120 {
			return domain.AddressLocation{}, fmt.Errorf("%w: area must be at most 120 characters", domain.ErrInvalidAddress)
		}
		areaNameAr = areaName
	}

	postal := strings.TrimSpace(in.PostalCode)
	if len(postal) > 20 {
		return domain.AddressLocation{}, fmt.Errorf("%w: postal code must be at most 20 characters", domain.ErrInvalidAddress)
	}

	return domain.AddressLocation{
		CountryCode:       p.Code,
		CountryName:       p.Names["en"],
		CountryNameAr:     namesOrFallback(p.Names["ar"], p.Names["en"]),
		GovernorateID:     region.ID,
		GovernorateName:   region.Names["en"],
		GovernorateNameAr: namesOrFallback(region.Names["ar"], region.Names["en"]),
		CityID:            city.ID,
		CityName:          city.Names["en"],
		CityNameAr:        namesOrFallback(city.Names["ar"], city.Names["en"]),
		AreaID:            areaID,
		AreaName:          areaName,
		AreaNameAr:        areaNameAr,
		PostalCode:        postal,
	}, nil
}

func namesOrFallback(value, fallback string) string {
	if strings.TrimSpace(value) == "" {
		return fallback
	}
	return value
}

// BuiltinPacks returns the country packs embedded in the application binary.
func BuiltinPacks() ([]*Pack, error) {
	entries, err := fs.ReadDir(packFS, "packs")
	if err != nil {
		return nil, fmt.Errorf("read embedded country packs: %w", err)
	}
	names := make([]string, 0, len(entries))
	for _, entry := range entries {
		if !entry.IsDir() && strings.HasSuffix(entry.Name(), ".json") {
			names = append(names, entry.Name())
		}
	}
	sort.Strings(names)
	packs := make([]*Pack, 0, len(names))
	for _, name := range names {
		data, err := packFS.ReadFile("packs/" + name)
		if err != nil {
			return nil, fmt.Errorf("read built-in country pack %s: %w", name, err)
		}
		pack, err := ParsePack(data)
		if err != nil {
			return nil, fmt.Errorf("parse built-in country pack %s: %w", name, err)
		}
		packs = append(packs, pack)
	}
	if len(packs) == 0 {
		return nil, fmt.Errorf("no built-in country packs embedded")
	}
	return packs, nil
}
