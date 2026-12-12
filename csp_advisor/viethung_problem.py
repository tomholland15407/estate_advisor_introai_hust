"""
MODULE 1 — PROBLEM MODEL (Nguyễn Việt Hưng)

Problem: a customer wants to buy ONE OR MORE homes in Hanoi, one for each person (or purpose).
Each home has its own requirements (price, area, bedrooms, home type, district); a requirement
the customer does NOT care about is None. There may be shared requirements between homes:
some people want to live on the SAME STREET or in the SAME DISTRICT, the total price must fit
the budget, and no home may be bought twice.

The system does not return "one single answer": it returns A FEW of the best suggestions so
the customer can choose.

The problem is written as a CSP (Constraint Satisfaction Problem) with three parts:
    X (Variables)   : one variable per home to buy       -> e.g. "Bố mẹ", "Ông bà", "Con gái"
    D (Domains)     : the values of each variable         -> ids of the homes in the dataset
    C (Constraints) : the rules (see Module 2)
plus a COST FUNCTION to rank valid solutions: the lower the cost, the better.

Person names are kept in Vietnamese (Bố mẹ = Parents, Ông bà = Grandparents,
Con gái = Daughter, Con trai = Son) so that they match the web interface.
"""

import csv
import random
from pathlib import Path

DATA_FILE = Path(__file__).resolve().parent.parent / "data" / "listings.csv"

REQUIREMENTS = {
    "Bố mẹ":    {"max_price": 8.0, "min_area": 70, "min_bedrooms": 3,
                 "districts": ["Hai Bà Trưng"]},
    "Ông bà":   {"max_price": 4.0, "min_area": 50, "min_bedrooms": 2,
                 "types": ["Nhà tập thể", "Căn hộ chung cư"]},
    "Con gái":  {"max_price": 5.0, "min_bedrooms": 2,
                 "types": ["Căn hộ chung cư"]},
    "Con trai": {"min_area": 60,
                 "districts": ["Cầu Giấy", "Đống Đa"]},
}

SAME_STREET_PAIRS = [("Bố mẹ", "Ông bà")]
SAME_DISTRICT_PAIRS = [("Bố mẹ", "Con gái")]

TOTAL_BUDGET = 10.0

PRIORITY = "tiết kiệm"


def load_houses(path=None):
    """Read the CSV file and return {id: home}. Each home is a dict."""
    path = path or DATA_FILE
    if not Path(path).exists():
        print(f"[!] {path} not found, using synthetic data.")
        return make_synthetic_houses()

    houses = {}
    with open(path, encoding="utf-8") as f:
        for i, row in enumerate(csv.DictReader(f)):
            houses[i] = {
                "id": i,
                "type": row["property_type"],
                "district": row["district"],
                "street": row["street"],
                "project": row["project"],
                "price": float(row["price_billion_vnd"]),
                "area": float(row["area_m2"]),
                "bedrooms": int(row["bedrooms"]) if row["bedrooms"] else None,
            }
    return houses


def make_synthetic_houses(n=300, seed=42):
    """Generate fake data so the code still runs when the CSV file is missing."""
    rng = random.Random(seed)
    streets = ["Minh Khai", "Lò Đúc", "Bạch Mai", "Thanh Nhàn", "Kim Ngưu"]
    houses = {}
    for i in range(n):
        area = rng.randint(30, 130)
        kind = rng.choice(["Căn hộ chung cư", "Nhà tập thể"])
        houses[i] = {"id": i, "type": kind, "district": "Hai Bà Trưng",
                     "street": rng.choice(streets), "project": "",
                     "price": round(area * rng.uniform(0.04, 0.12), 2),
                     "area": float(area), "bedrooms": rng.randint(1, 4)}
    return houses


class CSP:
    def __init__(self, houses, requirements, same_street_pairs, same_district_pairs,
                 total_budget, priority="tiết kiệm"):
        self.houses = houses
        self.requirements = requirements
        self.same_street_pairs = same_street_pairs
        self.same_district_pairs = same_district_pairs
        self.total_budget = total_budget
        self.priority = priority

        self.variables = list(requirements)

        self.domains = {var: list(houses) for var in self.variables}

        self.neighbors = {var: set() for var in self.variables}
        for a, b in same_street_pairs + same_district_pairs:
            self.neighbors[a].add(b)
            self.neighbors[b].add(a)

    def cost(self, house_id):
        """Cost of one home for the customer's priority. Best solution = lowest TOTAL cost."""
        house = self.houses[house_id]
        if self.priority == "rộng":
            return -house["area"]
        if self.priority == "đáng tiền":
            return house["price"] * 1000 / house["area"]
        return house["price"]


def build_csp(total_budget=TOTAL_BUDGET, priority=PRIORITY):
    """Build the example problem above (full domains, not filtered yet)."""
    return CSP(load_houses(), REQUIREMENTS, SAME_STREET_PAIRS, SAME_DISTRICT_PAIRS,
               total_budget, priority)
