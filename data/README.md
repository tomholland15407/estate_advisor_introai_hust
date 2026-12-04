# Dataset

`listings.csv` contains **145,328 home listings for sale** in Hanoi's 30 districts (asking prices, listings from June–December 2025):

| Type (`property_type`) | Listings |
|---|---:|
| `Nhà riêng` (house) | 84,401 |
| `Căn hộ chung cư` (apartment) | 45,096 |
| `Biệt thự/Liền kề` (villa / townhouse) | 13,098 |
| `Shophouse` | 1,416 |
| `Nhà tập thể` (collective apartment) | 1,317 |

| Column | Type | Description |
|---|---|---|
| `id` | int | Row number, used as the home's id in the CSP |
| `property_type` | string | One of the five types above |
| `district` | string | District as written in the listing, e.g. `Cầu Giấy` (never empty) |
| `ward` | string | Ward (empty in 14% of rows) |
| `street` | string | Street (empty in 27% of rows — such homes can never satisfy a "same street" constraint) |
| `project` | string | Building / project name (empty in 63% of rows) |
| `price_billion_vnd` | float | Asking price in billion VND |
| `area_m2` | float | Area in m² as listed |
| `bedrooms` | int or empty | Number of bedrooms (empty in 30% of rows — such homes fail any minimum-bedroom requirement) |
| `bathrooms` | int or empty | Number of bathrooms (empty in 34% of rows; display only) |
| `title` | string | Listing title, cut to 120 characters (display only) |

Median price is 9.8 billion VND (apartments 6.5, houses 11.8) and median area 64 m².

## How it was built

Trần Duy Hưng filtered the Hanoi rows out of the Kaggle dataset below and cleaned them into `hanoi_properties_final.csv`
(182,641 rows, ≈90 MB — not included in this repository because of its size).
`scripts/build_dataset.py` turns it into `listings.csv`:
1. drops rows the first cleaning step flagged as suspicious (`area_review`, `unit_price_review`) or with no district,
2. drops land sales filed as houses (titles starting with "Bán đất…"),
3. drops typos: price per m² outside 15–1,000 million VND or area outside 15–1,000 m²,
4. keeps only the columns the CSP and the web page use, and leaves unknown bedrooms/bathrooms empty instead of guessing,
5. removes listings posted twice (same type, district, street, price, area and bedrooms).

## Source & license

The raw listings come from [Vietnam Real Estates](https://www.kaggle.com/datasets/yashdev01/vietnam-real-estates) on Kaggle by Yash,
licensed [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/). The files here are shared under the same license, for non-commercial use.
