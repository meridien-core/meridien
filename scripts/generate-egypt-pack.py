#!/usr/bin/env python3
"""Build internal/geo/packs/eg.json from public datasets.

Inputs:
  --all    dr5hn/countries-states-cities-database `all.json`
           https://github.com/dr5hn/countries-states-cities-database (ODbL)
  --admin2 GeoNames EG admin2Codes.txt (optional)
           https://download.geonames.org/export/dump/admin2Codes.txt (CC BY 4.0)

Usage:
  python3 scripts/generate-egypt-pack.py --all /path/to/all.json \
    --admin2 /path/to/admin2Codes.txt --out internal/geo/packs/eg.json
"""
import argparse
import json
import re
from pathlib import Path

NUM_TO_ISO = {
    "01": "DK", "02": "BA", "03": "BH", "04": "FYM", "05": "GH",
    "06": "ALX", "07": "IS", "08": "GZ", "09": "MNF", "10": "MN",
    "11": "C", "12": "KB", "13": "WAD", "14": "SHR", "15": "SUZ",
    "16": "ASN", "17": "AST", "18": "BNS", "19": "PTS", "20": "DT",
    "21": "KFS", "22": "MT", "23": "KN", "24": "SHG", "26": "JS",
    "27": "SIN", "28": "LX",
}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--all", default="all.json")
    parser.add_argument("--admin2", default="")
    parser.add_argument("--out", default="internal/geo/packs/eg.json")
    parser.add_argument("--version", default="2026.12")
    args = parser.parse_args()

    all_data = json.loads(Path(args.all).read_text(encoding="utf-8"))
    egypt = next(country for country in all_data if country.get("iso2") == "EG")

    extra = {iso: [] for iso in NUM_TO_ISO.values()}
    if args.admin2:
        for line in Path(args.admin2).read_text(encoding="utf-8").splitlines():
            if not line.startswith("EG."):
                continue
            parts = line.split("\t")
            admin1, admin2 = parts[0].split(".")[1:3]
            iso = NUM_TO_ISO.get(admin1)
            name = parts[2].strip() if len(parts) > 2 else ""
            if not iso or not name:
                continue
            extra[iso].append({
                "id": f"EG-{iso}-markaz-{admin2}",
                "names": {"en": name},
                "areas": [],
            })

    regions = []
    for state in egypt["states"]:
        iso = state["iso3166_2"].split("-")[1]
        cities = []
        seen = set()

        def add_city(city: dict) -> None:
            name = city["names"]["en"].strip()
            key = re.sub(r"[^a-z0-9]+", " ", name.casefold()).strip()
            normalized = re.sub(r"^markaz (el |al )?", "", key)
            if not name or key in seen or normalized in seen:
                return
            seen.add(key)
            seen.add(normalized)
            cities.append(city)

        for city in state.get("cities", []):
            add_city({
                "id": f"EG-{iso}-city-{city['id']}",
                "names": {"en": city["name"].strip()},
                "areas": [],
            })
        for city in extra.get(iso, []):
            add_city(city)
        cities.sort(key=lambda entry: entry["names"]["en"].casefold())
        regions.append({
            "id": state["iso3166_2"],
            "names": {"en": state["name"], "ar": state.get("native") or state["name"]},
            "cities": cities,
        })

    pack = {
        "formatVersion": 1,
        "code": "EG",
        "version": args.version,
        "names": {"en": "Egypt", "ar": "مصر"},
        "labels": {
            "admin1": {"en": "Governorate", "ar": "المحافظة"},
            "admin2": {"en": "City / Markaz", "ar": "المدينة / المركز"},
            "area": {"en": "Area / District", "ar": "المنطقة / الحي"},
        },
        "source": (
            "Governorates and cities: dr5hn/countries-states-cities-database (Egypt); "
            "additional markaz: GeoNames EG admin2 codes"
        ),
        "attribution": (
            "Contains data from GeoNames (CC BY 4.0, geonames.org) and "
            "countries-states-cities-database (ODbL)."
        ),
        "regions": regions,
    }

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(pack, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(
        f"wrote {out}: {len(regions)} regions, "
        f"{sum(len(region['cities']) for region in regions)} cities"
    )


if __name__ == "__main__":
    main()
