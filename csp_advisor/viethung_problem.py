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

# Our dataset: ~145,000 Hanoi home listings (June–December 2025), see data/README.md
DATA_FILE = Path(__file__).resolve().parent.parent / "data" / "listings.csv"

# ---------------------------------------------------------------------------
# 1. CUSTOMER REQUIREMENTS (example for the command line; on the web the customer enters them)
#    A requirement set to None (or left out) = "not important".
#    max_price    : highest price (billion VND)   min_area : smallest area (m²)
#    min_bedrooms : fewest bedrooms               types    : accepted home types
#    districts    : wanted districts
# Home types in the data: "Căn hộ chung cư", "Nhà tập thể", "Nhà riêng",
#                         "Biệt thự/Liền kề", "Shophouse"
# ---------------------------------------------------------------------------
# The order below = the order in which variables are assigned when MRV is NOT used.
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

# Pairs that must be on the SAME STREET / in the SAME DISTRICT (binary constraints)
SAME_STREET_PAIRS = [("Bố mẹ", "Ông bà")]
SAME_DISTRICT_PAIRS = [("Bố mẹ", "Con gái")]

# Total budget (billion VND) - a global constraint. None = no limit.
# 10: a solution exists but is hard to find. 8.6: NO solution exists.
TOTAL_BUDGET = 10.0

# What the customer cares about when ranking suggestions:
#   "tiết kiệm" = lowest total price | "rộng" = largest total area | "đáng tiền" = lowest price per m²
PRIORITY = "tiết kiệm"


# ---------------------------------------------------------------------------
# 2. READING THE DATA
# ---------------------------------------------------------------------------
def load_houses(path=None):
    """Read the CSV file and return {id: home}. Each home is a dict."""
    path = path or DATA_FILE
    if not Path(path).exists():
        print(f"[!] {path} not found, using synthetic data.")
        return make_synthetic_houses()

    houses = {}
    with open(path, encoding="utf-8") as f:
        for i, row in enumerate(csv.DictReader(f)):   # each CSV row -> one dict
            houses[i] = {                              # the home's id = its row number
                "id": i,
                "type": row["property_type"],
                "district": row["district"],
                "street": row["street"],                       # may be empty (no street in the listing)
                "project": row["project"],
                "price": float(row["price_billion_vnd"]),      # text -> number
                "area": float(row["area_m2"]),
                # A listing without a bedroom count -> None (never guessed)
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
                     "price": round(area * rng.uniform(0.04, 0.12), 2),  # 40–120 million VND/m²
                     "area": float(area), "bedrooms": rng.randint(1, 4)}
    return houses


# ---------------------------------------------------------------------------
# 3. THE CSP STRUCTURE
# ---------------------------------------------------------------------------
class CSP:
    def __init__(self, houses, requirements, same_street_pairs, same_district_pairs,
                 total_budget, priority="tiết kiệm"):
        self.houses = houses                           # look up a home by id
        self.requirements = requirements               # unary constraints of each variable
        self.same_street_pairs = same_street_pairs     # binary constraints "same street"
        self.same_district_pairs = same_district_pairs # binary constraints "same district"
        self.total_budget = total_budget               # global price constraint (None = no limit)
        self.priority = priority                       # used by the cost function below

        # X: the variables
        self.variables = list(requirements)

        # D: at first EVERY variable may take ANY home (filtered in Module 2)
        self.domains = {var: list(houses) for var in self.variables}

        # Constraint graph: two variables are linked if they share a "same street"/"same district" rule
        self.neighbors = {var: set() for var in self.variables}
        for a, b in same_street_pairs + same_district_pairs:
            self.neighbors[a].add(b)
            self.neighbors[b].add(a)

    def cost(self, house_id):
        """Cost of one home for the customer's priority. Best solution = lowest TOTAL cost."""
        house = self.houses[house_id]
        if self.priority == "rộng":
            return -house["area"]                      # the larger, the lower the cost
        if self.priority == "đáng tiền":
            return house["price"] * 1000 / house["area"]   # million VND / m²
        return house["price"]                          # "tiết kiệm": lowest total price


def build_csp(total_budget=TOTAL_BUDGET, priority=PRIORITY):
    """Build the example problem above (full domains, not filtered yet)."""
    return CSP(load_houses(), REQUIREMENTS, SAME_STREET_PAIRS, SAME_DISTRICT_PAIRS,
               total_budget, priority)
