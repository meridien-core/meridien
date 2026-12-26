package dto

import (
	"github.com/meridien-engine/meridien-desktop/internal/geo"
)

func CountrySummaryFromGeo(s geo.Summary) CountrySummaryDTO {
	names := make(map[string]string, len(s.Names))
	for k, v := range s.Names {
		names[k] = v
	}
	return CountrySummaryDTO{
		Code:        s.Code,
		Names:       names,
		Version:     s.Version,
		Builtin:     s.Builtin,
		Source:      s.Source,
		Attribution: s.Attribution,
		Regions:     s.Regions,
		Cities:      s.Cities,
		Areas:       s.Areas,
		UpdatedAt:   s.UpdatedAt,
	}
}

func CountrySummariesFromGeo(items []geo.Summary) []CountrySummaryDTO {
	out := make([]CountrySummaryDTO, 0, len(items))
	for _, item := range items {
		out = append(out, CountrySummaryFromGeo(item))
	}
	return out
}

func copyNames(in geo.Names) map[string]string {
	out := make(map[string]string, len(in))
	for k, v := range in {
		out[k] = v
	}
	return out
}

func CountryPackFromGeo(p *geo.Pack) CountryPackDTO {
	labels := make(map[string]map[string]string, len(p.Labels))
	for k, v := range p.Labels {
		labels[k] = copyNames(v)
	}
	regions := make([]CountryRegionDTO, 0, len(p.Regions))
	for _, region := range p.Regions {
		cities := make([]CountryCityDTO, 0, len(region.Cities))
		for _, city := range region.Cities {
			areas := make([]CountryAreaDTO, 0, len(city.Areas))
			for _, area := range city.Areas {
				areas = append(areas, CountryAreaDTO{ID: area.ID, Names: copyNames(area.Names)})
			}
			cities = append(cities, CountryCityDTO{ID: city.ID, Names: copyNames(city.Names), Areas: areas})
		}
		regions = append(regions, CountryRegionDTO{ID: region.ID, Names: copyNames(region.Names), Cities: cities})
	}
	return CountryPackDTO{
		FormatVersion: p.FormatVersion,
		Code:          p.Code,
		Version:       p.Version,
		Names:         copyNames(p.Names),
		Labels:        labels,
		Source:        p.Source,
		Attribution:   p.Attribution,
		Regions:       regions,
	}
}
