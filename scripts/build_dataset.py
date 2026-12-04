"""Build data/listings.csv from the team's cleaned Hanoi listings.

Input:  hanoi_properties_final.csv (≈90 MB, the first cleaning step; not included because of its size).
        Default location: data/raw/hanoi_properties_final.csv (git-ignored), or pass a path:
            python3 scripts/build_dataset.py path/to/hanoi_properties_final.csv
Output: data/listings.csv — only the columns the CSP and the web page use.
"""
import csv
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw" / "hanoi_properties_final.csv"
OUT = ROOT / "data" / "listings.csv"

TYPE_NAMES = {
    "apartment": "Căn hộ chung cư",
    "collective_housing": "Nhà tập thể",
    "house": "Nhà riêng",
    "villa_townhouse": "Biệt thự/Liền kề",
    "shophouse": "Shophouse",
}
# Listings the first cleaning step already marked as suspicious (area or price per m² looks like a typo)
BAD_FLAGS = {"area_review", "unit_price_review"}
# Land sales filed as houses (e.g. "Bán đất tặng nhà ...") — unusually cheap per m²
LAND_TITLE = re.compile(r"\s*(cần\s+)?bán\s+(gấp\s+)?(lô\s+)?đất", re.IGNORECASE)


def count(s):
    """'3' -> 3, '' -> '' (unknown stays empty), '3.0' -> 3"""
    return int(float(s)) if s.strip() else ""


def clean(row):
    if BAD_FLAGS & set(row["quality_flags"].split("|")) or not row["district_name"].strip():
        return None
    if LAND_TITLE.match(row["name"].lstrip("'")):
        return None                                    # land, not a home
    price = float(row["price_vnd"]) / 1e9              # billion VND
    area = float(row["area_m2"])
    price_per_m2 = price * 1000 / area                 # million VND / m²
    if not (15 <= price_per_m2 <= 1000 and 15 <= area <= 1000):
        return None                                    # almost always a typo
    return {
        "property_type": TYPE_NAMES[row["property_group"]],
        "district": row["district_name"].strip(),
        "ward": row["ward_name"].strip(),
        "street": row["street_name"].strip(),
        "project": row["project_name"].strip(),
        "price_billion_vnd": round(price, 3),
        "area_m2": round(area, 1),
        "bedrooms": count(row["bedroom_count"]),
        "bathrooms": count(row["bathroom_count"]),
        "title": " ".join(row["name"].lstrip("'").split())[:120],
    }


def main():
    raw_path = Path(sys.argv[1]) if len(sys.argv) > 1 else RAW
    csv.field_size_limit(10**9)
    with open(raw_path, encoding="utf-8-sig", newline="") as f:
        raw = list(csv.DictReader(f))
    rows = [c for c in map(clean, raw) if c]
    # Same type, place, price, area and bedrooms = the same home posted again.
    key = lambda r: (r["property_type"], r["district"], r["street"], r["price_billion_vnd"],
                     r["area_m2"], r["bedrooms"])
    unique = list({key(r): r for r in rows}.values())
    with open(OUT, "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["id", *unique[0]])
        w.writeheader()
        for i, r in enumerate(unique):
            w.writerow({"id": i, **r})
    print(f"{len(raw)} raw -> {len(rows)} clean -> {len(unique)} unique rows in {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
