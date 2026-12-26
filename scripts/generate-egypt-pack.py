#!/usr/bin/env python3
"""Build internal/geo/packs/eg.json from public datasets.

Inputs:
  --all       dr5hn/countries-states-cities-database `all.json`
              https://github.com/dr5hn/countries-states-cities-database (ODbL)
  --admin2    GeoNames EG admin2Codes.txt (optional)
              https://download.geonames.org/export/dump/admin2Codes.txt (CC BY 4.0)
  --geonames  GeoNames EG.zip or EG.txt for Arabic city/markaz names
              https://download.geonames.org/export/dump/EG.zip (CC BY 4.0)

Usage:
  python3 scripts/generate-egypt-pack.py --all /path/to/all.json \
    --admin2 /path/to/admin2Codes.txt --geonames /path/to/EG.zip \
    --out internal/geo/packs/eg.json
"""
import argparse
import io
import json
import re
import unicodedata
import zipfile
from collections import defaultdict
from pathlib import Path

NUM_TO_ISO = {
    "01": "DK", "02": "BA", "03": "BH", "04": "FYM", "05": "GH",
    "06": "ALX", "07": "IS", "08": "GZ", "09": "MNF", "10": "MN",
    "11": "C", "12": "KB", "13": "WAD", "14": "SHR", "15": "SUZ",
    "16": "ASN", "17": "AST", "18": "BNS", "19": "PTS", "20": "DT",
    "21": "KFS", "22": "MT", "23": "KN", "24": "SHG", "26": "JS",
    "27": "SIN", "28": "LX",
}
ISO_TO_NUM = {iso: num for num, iso in NUM_TO_ISO.items()}
ARABIC_RE = re.compile(r"[\u0600-\u06FF]")

# Curated Arabic names for cities/markaz whose GeoNames records are missing,
# ambiguous, or use a different standard spelling. Keys are the English names
# emitted by the source dataset.
AR_OVERRIDES = {
    # Alexandria
    "Abu Qir": "أبو قير",
    "Agami": "العجمي",
    "Alexandria": "الإسكندرية",
    "Markaz Maryut": "مريوط",
    "Montaza": "المنتزة",
    "New Borg El Arab": "برج العرب الجديدة",
    # Aswan
    "Darāw": "دراو",
    "Kom Ombo": "كوم أمبو",
    "Markaz `Unaybah": "عنيبة",
    # Asyut
    "El Ghanayem": "الغنايم",
    "Sahel Selim": "ساحل سليم",
    # Beheira
    "Itay El Barud": "إيتاي البارود",
    "Kawm Ḩamādah": "كوم حمادة",
    "Ḩawsh ‘Īsá": "حوش عيسى",
    # Beni Suef
    "Būsh": "بوش",
    "Markaz Bush": "بوش",
    "Sumusţā as Sulţānī": "سمسطا السلطاني",
    # Cairo
    "Al Marj": "المرج",
    "Badr": "مدينة بدر",
    "Cairo": "القاهرة",
    "Cairo Downtown": "وسط البلد",
    "El Mataria": "المطرية",
    "Hadayek El Kobba": "حدائق القبة",
    "Mostafa El Serwy": "مصطفى السويري",
    "Nasr City": "مدينة نصر",
    "New Administrative Capital of Egypt": "العاصمة الإدارية الجديدة",
    "Rehab": "الرحاب",
    "Tura": "طرة",
    # Dakahlia
    "Al Manşūrah": "المنصورة",
    "Bahr El Bakr": "بحر البقر",
    "Mahallat Damana": "محلة دمنة",
    "Mit Yazid": "ميت يزيد",
    # Damietta
    "Kafr Saad": "كفر سعد",
    "New Damietta": "دمياط الجديدة",
    "‘Izbat al Burj": "عزبة البرج",
    # Faiyum
    "Sinnuris": "سنورس",
    # Gharbia
    "El Santa": "السنطة",
    # Giza
    "Al ‘Ayyāţ": "العياط",
    "Al Ḩawāmidīyah": "الحوامدية",
    "Atfih": "أطفيح",
    "Badrashin": "البدرشين",
    "Giza": "الجيزة",
    "Madīnat Sittah Uktūbar": "مدينة السادس من أكتوبر",
    "Walikale": "واليكالي",
    # Ismailia
    "Ismailia": "الإسماعيلية",
    "Kassassin": "القصاصين",
    # Kafr El-Sheikh
    "Markaz al Burullus": "البرلس",
    "Sidi Ghazy": "سيدي غازي",
    # Luxor
    "Al Zayniyyah": "الزينية",
    "Armant": "أرمنت",
    "Esna": "إسنا",
    "Luxor": "الأقصر",
    # Matrouh
    "Sīdī Barānī": "سيدي براني",
    # Monufia
    "Birkat as Sab‘": "بركة السبع",
    # New Valley
    "Baris Shurtah": "باريس",
    "Mūţ": "موط",
    "Qaşr al Farāfirah": "قصر الفرافرة",
    "Shurtah al-Farafirah": "الفرافرة",
    # North Sinai
    "Arish": "العريش",
    # Port Said
    "Port Said": "بورسعيد",
    # Qalyubia
    "Al Khānkah": "الخانكة",
    "Mostorod": "مسطرد",
    "Musturud": "مسطرد",
    "Obour City": "مدينة العبور",
    # Qena
    "Al Waqf": "الوقف",
    "Naja' Ḥammādī": "نجع حمادي",
    # Red Sea
    "Hala'ib": "حلايب",
    "Hurghada": "الغردقة",
    "Makadi Bay": "خليج مكادي",
    "Ras Gharib": "رأس غارب",
    "Safaga": "سفاجا",
    "Shalateen": "شلاتين",
    # Sharqia
    "10th of Ramadan": "العاشر من رمضان",
    "Al Qurein": "القرين",
    "Bahr El Bakar": "بحر البقر",
    "Diyarb Negm": "ديرب نجم",
    "El Husseiniya": "الحسينية",
    "Faqous": "فاقوس",
    "Mashtoul El Souk": "مشتول السوق",
    "New Salhia": "الصالحية الجديدة",
    # Sohag
    "Dar El Salam": "دار السلام",
    "Markaz Awlad Tawq Sharq": "أولاد طوق شرق",
    # South Sinai
    "Saint Catherine": "سانت كاترين",
    # Suez
    "Suez": "السويس",
}


def fold(value: str) -> str:
    text = unicodedata.normalize("NFKD", value)
    text = "".join(char for char in text if not unicodedata.combining(char))
    text = text.replace("‘", "'").replace("’", "'").replace("`", "'")
    text = text.replace("–", "-").replace("—", "-")
    return re.sub(r"[^a-z0-9]+", " ", text.casefold()).strip()


def normalize_markaz(value: str) -> str:
    return re.sub(r"^markaz\s+", "", fold(value))


def pick_arabic(row: dict) -> str | None:
    names = row["ar"]
    if not names:
        return None

    def score(name: str) -> tuple[int, int, str]:
        penalty = 0
        if any(part in name for part in ("مركز", "قسم", "محافظة", "مدينة", "حي ")):
            penalty += 5
        if any(part in name for part in ("(", "（", ")")):
            penalty += 2
        if "،" in name or "," in name:
            penalty += 3
        return (penalty, len(name), name)

    return sorted(names, key=score)[0]


def clean_arabic(value: str) -> str:
    value = value.replace("\u200e", "").replace("\u200f", "").strip()
    value = re.sub(r"^مركز\s+", "", value)
    return value


def load_geonames(path: Path) -> list[dict]:
    if not path.exists():
        raise FileNotFoundError(f"GeoNames file not found: {path}")
    if path.suffix.lower() == ".zip":
        with zipfile.ZipFile(path) as archive:
            raw = archive.read("EG.txt").decode("utf-8")
    else:
        raw = path.read_text(encoding="utf-8")

    rows = []
    for line in raw.splitlines():
        parts = line.split("\t")
        if len(parts) <= 18:
            continue
        alternates = [part.strip() for part in parts[3].split(",") if part.strip()]
        rows.append({
            "id": parts[0],
            "name": parts[1],
            "ascii": parts[2],
            "alternates": alternates,
            "ar": [part for part in alternates if ARABIC_RE.search(part)],
            "fclass": parts[6],
            "fcode": parts[7],
            "admin1": parts[10],
        })
    return rows


def build_geonames_index(rows: list[dict]):
    by_id = {row["id"]: row for row in rows}
    by_name = defaultdict(lambda: defaultdict(list))
    by_normalized = defaultdict(lambda: defaultdict(list))
    for row in rows:
        if not row["ar"]:
            continue
        for name in [row["name"], row["ascii"], *row["alternates"]]:
            if not name.strip():
                continue
            by_name[row["admin1"]][fold(name)].append(row)
            by_normalized[row["admin1"]][normalize_markaz(name)].append(row)
    return by_id, by_name, by_normalized


def resolve_arabic(city: dict, iso: str, by_id, by_name, by_normalized) -> str:
    english = city["names"]["en"]
    if english in AR_OVERRIDES:
        return clean_arabic(AR_OVERRIDES[english])

    admin1 = ISO_TO_NUM.get(iso)
    if admin1:
        geo_id = city["id"].split("-")[-1]
        direct = by_id.get(geo_id)
        if direct and pick_arabic(direct):
            return clean_arabic(pick_arabic(direct) or "")

        candidates = [row for row in by_name[admin1].get(fold(english), []) if row["ar"]]
        candidates.sort(key=lambda row: (
            0 if row["fclass"] == "P" else 1,
            0 if row["fcode"].startswith("PPL") and row["fcode"] != "PPLA" else 1,
            len(pick_arabic(row) or ""),
        ))
        if candidates:
            return clean_arabic(pick_arabic(candidates[0]) or "")

        candidates = [row for row in by_normalized[admin1].get(normalize_markaz(english), []) if row["ar"]]
        candidates.sort(key=lambda row: (
            0 if row["fclass"] == "P" else 1,
            len(pick_arabic(row) or ""),
        ))
        if candidates:
            return clean_arabic(pick_arabic(candidates[0]) or "")

    raise ValueError(f"no Arabic name found for {city['id']} ({english})")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--all", default="all.json")
    parser.add_argument("--admin2", default="")
    parser.add_argument("--geonames", required=True, help="GeoNames EG.zip or EG.txt")
    parser.add_argument("--out", default="internal/geo/packs/eg.json")
    parser.add_argument("--version", default="2026.12.1")
    args = parser.parse_args()

    all_data = json.loads(Path(args.all).read_text(encoding="utf-8"))
    egypt = next(country for country in all_data if country.get("iso2") == "EG")

    geonames = load_geonames(Path(args.geonames))
    by_id, by_name, by_normalized = build_geonames_index(geonames)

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
            arabic = resolve_arabic(city, iso, by_id, by_name, by_normalized)
            cities.append({
                "id": city["id"],
                "names": {"en": name, "ar": arabic},
                "areas": city.get("areas", []),
            })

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
            "additional markaz and Arabic names: GeoNames EG admin2 codes and alternate names"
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
