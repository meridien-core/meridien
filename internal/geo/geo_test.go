package geo_test

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"github.com/meridien-engine/meridien-desktop/internal/domain"
	"github.com/meridien-engine/meridien-desktop/internal/geo"
)

func TestBuiltinEgyptPack(t *testing.T) {
	packs, err := geo.BuiltinPacks()
	if err != nil {
		t.Fatalf("builtin packs: %v", err)
	}
	var egypt *geo.Pack
	for _, pack := range packs {
		if pack.Code == "EG" {
			egypt = pack
			break
		}
	}
	if egypt == nil {
		t.Fatalf("expected built-in EG pack, got %d packs", len(packs))
	}
	if egypt.Names["en"] != "Egypt" || egypt.Names["ar"] != "مصر" {
		t.Fatalf("unexpected country names: %+v", egypt.Names)
	}
	if egypt.Labels["admin1"]["en"] == "" || egypt.Labels["admin1"]["ar"] == "" {
		t.Fatalf("missing admin1 labels: %+v", egypt.Labels)
	}
	if len(egypt.Regions) != 27 {
		t.Fatalf("expected 27 Egyptian governorates, got %d", len(egypt.Regions))
	}
	cities := 0
	arabicRegions := 0
	arabicCities := 0
	for _, region := range egypt.Regions {
		if region.ID == "" || region.Names["en"] == "" || len(region.Cities) == 0 {
			t.Fatalf("invalid Egyptian region: %+v", region)
		}
		if region.Names["ar"] != "" {
			arabicRegions++
		}
		for _, city := range region.Cities {
			if city.Names["ar"] != "" && city.Names["ar"] != city.Names["en"] {
				arabicCities++
			}
		}
		cities += len(region.Cities)
	}
	if cities < 200 || arabicRegions != 27 {
		t.Fatalf("expected broad Egypt coverage with Arabic governorates, got cities=%d arabicRegions=%d", cities, arabicRegions)
	}
	if arabicCities != cities {
		t.Fatalf("expected every Egyptian city/markaz to have an Arabic name, got %d of %d", arabicCities, cities)
	}
	foundCairo := false
	for _, region := range egypt.Regions {
		for _, city := range region.Cities {
			if city.Names["en"] == "Cairo" && city.Names["ar"] == "القاهرة" {
				foundCairo = true
			}
		}
	}
	if !foundCairo {
		t.Fatal("expected Cairo to be localized as القاهرة in the built-in Egypt pack")
	}
	if egypt.Attribution == "" || egypt.Source == "" {
		t.Fatal("built-in pack must include source and attribution")
	}
}

func TestParsePackValidatesFormat(t *testing.T) {
	valid := geo.Pack{
		FormatVersion: 1,
		Code:          "xy",
		Version:       "  2026.1 ",
		Names:         geo.Names{"en": " Example ", "ar": "مثال", "fr": "Exemple"},
		Labels:        map[string]geo.Names{"admin1": {"en": "Region"}},
		Regions: []geo.Region{{
			ID:    "XY-1",
			Names: geo.Names{"en": "North"},
			Cities: []geo.City{{
				ID:    "XY-1-a",
				Names: geo.Names{"en": "Alpha", "ar": "ألفا"},
				Areas: []geo.Area{{ID: "XY-1-a-1", Names: geo.Names{"en": "Centre"}}},
			}},
		}},
	}
	data, err := json.Marshal(valid)
	if err != nil {
		t.Fatal(err)
	}
	pack, err := geo.ParsePack(data)
	if err != nil {
		t.Fatalf("parse valid pack: %v", err)
	}
	if pack.Code != "XY" || pack.Names["en"] != "Example" || pack.Version != "2026.1" {
		t.Fatalf("pack not normalized: %+v", pack)
	}
	if pack.Names["ar"] != "مثال" || pack.Names["fr"] != "Exemple" {
		t.Fatalf("localized names lost: %+v", pack.Names)
	}
	summary := pack.Summary()
	if summary.Regions != 1 || summary.Cities != 1 || summary.Areas != 1 {
		t.Fatalf("unexpected summary counts: %+v", summary)
	}
	if pack.Label("admin1", "fr", "fallback") != "Region" {
		t.Fatalf("expected English fallback for unknown locale, got %q", pack.Label("admin1", "fr", "fallback"))
	}
	if pack.Label("area", "en", "Fallback") != "Fallback" {
		t.Fatalf("expected default fallback for missing level, got %q", pack.Label("area", "en", "Fallback"))
	}
	if pack.Label("admin1", "ar", "fallback") != "Region" {
		t.Fatalf("expected English fallback label, got %q", pack.Label("admin1", "ar", "fallback"))
	}

	invalidCases := []struct {
		name   string
		mutate func(*geo.Pack)
		raw    string
	}{
		{"empty", nil, ""},
		{"badjson", nil, "{"},
		{"unknownfield", nil, `{"code":"XY","unknown":true}`},
		{"version", func(p *geo.Pack) { p.FormatVersion = 2 }, ""},
		{"code", func(p *geo.Pack) { p.Code = "XYZ" }, ""},
		{"country name", func(p *geo.Pack) { p.Names = geo.Names{"ar": "مثال"} }, ""},
		{"no regions", func(p *geo.Pack) { p.Regions = nil }, ""},
		{"duplicate ids", func(p *geo.Pack) {
			p.Regions[0].Cities[0].ID = p.Regions[0].ID
		}, ""},
		{"no cities", func(p *geo.Pack) {
			p.Regions[0].Cities = nil
		}, ""},
		{"blank city name", func(p *geo.Pack) {
			p.Regions[0].Cities[0].Names = geo.Names{"en": "  "}
		}, ""},
		{"area without id", func(p *geo.Pack) {
			p.Regions[0].Cities[0].Areas[0].ID = ""
		}, ""},
	}
	for _, tc := range invalidCases {
		t.Run(tc.name, func(t *testing.T) {
			raw := tc.raw
			if tc.mutate != nil {
				candidate := valid
				candidate.Regions = append([]geo.Region(nil), valid.Regions...)
				candidate.Regions[0].Cities = append([]geo.City(nil), valid.Regions[0].Cities...)
				candidate.Regions[0].Cities[0].Areas = append([]geo.Area(nil), valid.Regions[0].Cities[0].Areas...)
				candidate.Regions[0].Names = geo.Names{"en": valid.Regions[0].Names["en"]}
				candidate.Regions[0].Cities[0].Names = geo.Names{"en": valid.Regions[0].Cities[0].Names["en"], "ar": valid.Regions[0].Cities[0].Names["ar"]}
				candidate.Regions[0].Cities[0].Areas[0].Names = geo.Names{"en": valid.Regions[0].Cities[0].Areas[0].Names["en"]}
				tc.mutate(&candidate)
				encoded, err := json.Marshal(candidate)
				if err != nil {
					t.Fatal(err)
				}
				raw = string(encoded)
			}
			if _, err := geo.ParsePack([]byte(raw)); !errors.Is(err, domain.ErrInvalidCountryPack) {
				t.Fatalf("expected ErrInvalidCountryPack, got %v", err)
			}
		})
	}
}

func TestResolveLocation(t *testing.T) {
	pack := &geo.Pack{
		FormatVersion: 1,
		Code:          "XY",
		Names:         geo.Names{"en": "Example", "ar": "مثال"},
		Regions: []geo.Region{{
			ID:    "XY-1",
			Names: geo.Names{"en": "North", "ar": "الشمال"},
			Cities: []geo.City{
				{
					ID:    "XY-1-a",
					Names: geo.Names{"en": "Alpha", "ar": "ألفا"},
					Areas: []geo.Area{{ID: "XY-1-a-1", Names: geo.Names{"en": "Centre", "ar": "الوسط"}}},
				},
				{
					ID:    "XY-1-b",
					Names: geo.Names{"en": "Beta"},
				},
			},
		}},
	}

	resolved, err := pack.ResolveLocation(domain.AddressLocation{
		CountryCode:   " xy ",
		GovernorateID: "XY-1",
		CityID:        "XY-1-a",
		AreaID:        "XY-1-a-1",
		AreaName:      "Ignored custom text",
		PostalCode:    " 12345 ",
		CountryName:   "Spoofed",
	})
	if err != nil {
		t.Fatalf("resolve valid location: %v", err)
	}
	if resolved.CountryCode != "XY" || resolved.CountryName != "Example" || resolved.CountryNameAr != "مثال" {
		t.Fatalf("country not canonical: %+v", resolved)
	}
	if resolved.GovernorateName != "North" || resolved.GovernorateNameAr != "الشمال" ||
		resolved.CityName != "Alpha" || resolved.CityNameAr != "ألفا" ||
		resolved.AreaID != "XY-1-a-1" || resolved.AreaName != "Centre" || resolved.AreaNameAr != "الوسط" ||
		resolved.PostalCode != "12345" {
		t.Fatalf("location not canonical: %+v", resolved)
	}

	// Free-text area is allowed when a city has no area selection, and Arabic
	// city names fall back to English when the pack lacks them.
	free, err := pack.ResolveLocation(domain.AddressLocation{
		CountryCode: "XY", GovernorateID: "XY-1", CityID: "XY-1-b",
		AreaName: "  Custom District  ", PostalCode: "555",
	})
	if err != nil {
		t.Fatalf("resolve free-text area: %v", err)
	}
	if free.CityName != "Beta" || free.CityNameAr != "Beta" ||
		free.AreaID != "" || free.AreaName != "Custom District" || free.AreaNameAr != "Custom District" {
		t.Fatalf("unexpected free-text location: %+v", free)
	}

	// Entirely empty location is preserved for legacy addresses.
	legacy, err := pack.ResolveLocation(domain.AddressLocation{})
	if err != nil || legacy != (domain.AddressLocation{}) {
		t.Fatalf("empty legacy location should stay empty, got %+v, %v", legacy, err)
	}
	legacy, err = pack.ResolveLocation(domain.AddressLocation{CityName: " Old City ", AreaName: " Old Area ", PostalCode: " 1 "})
	if err != nil || legacy.CountryCode != "" || legacy.CityID != "" || legacy.CityName != "Old City" ||
		legacy.AreaName != "Old Area" || legacy.PostalCode != "1" {
		t.Fatalf("legacy free-text location should be preserved, got %+v, %v", legacy, err)
	}

	invalid := []domain.AddressLocation{
		{CountryCode: "", GovernorateID: "XY-1"},
		{CountryCode: "ZZ", GovernorateID: "XY-1", CityID: "XY-1-a"},
		{CountryCode: "XY"},
		{CountryCode: "XY", GovernorateID: "missing", CityID: "XY-1-a"},
		{CountryCode: "XY", GovernorateID: "XY-1"},
		{CountryCode: "XY", GovernorateID: "XY-1", CityID: "missing"},
		{CountryCode: "XY", GovernorateID: "XY-1", CityID: "XY-1-a", AreaID: "missing"},
		{CountryCode: "XY", GovernorateID: "XY-1", CityID: "XY-1-a", AreaName: strings.Repeat("a", 121)},
		{CountryCode: "XY", GovernorateID: "XY-1", CityID: "XY-1-a", PostalCode: strings.Repeat("1", 21)},
	}
	for _, location := range invalid {
		if _, err := pack.ResolveLocation(location); !errors.Is(err, domain.ErrInvalidAddress) {
			t.Fatalf("expected ErrInvalidAddress for %+v, got %v", location, err)
		}
	}
}
