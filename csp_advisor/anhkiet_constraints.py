"""
MODULE 2 — CONSTRAINT CHECKER (Nguyễn Đăng Anh Kiệt)

The problem has 3 kinds of constraints:
  1. Unary  : involve 1 variable.      E.g. the home of "Bố mẹ" must have >= 3 bedrooms.
  2. Binary : involve 2 variables.     E.g. "Bố mẹ" and "Ông bà" must be on the same street.
  3. Global : involve many variables.  E.g. the total price of all homes <= the family budget;
                                            no two people may buy the same home (AllDiff).

A requirement the customer left as None = "not important" -> SKIPPED, not checked.
A listing with missing data (e.g. no bedroom count) for a requirement the customer DID give
-> rejected, because we cannot be sure it satisfies the requirement.
"""

# ---------------------------------------------------------------------------
# 1. UNARY CONSTRAINTS
# ---------------------------------------------------------------------------
def satisfies_unary(csp, var, house_id):
    """Does home house_id meet the own requirements of person var?"""
    house = csp.houses[house_id]
    req = csp.requirements[var]                        # req.get(...) is None if not given
    if req.get("max_price") is not None and house["price"] > req["max_price"]:
        return False                                   # over the person's own price limit
    if req.get("min_area") is not None and house["area"] < req["min_area"]:
        return False                                   # too small
    if req.get("min_bedrooms") is not None:
        if house["bedrooms"] is None or house["bedrooms"] < req["min_bedrooms"]:
            return False                               # too few bedrooms, or not stated
    if req.get("types") and house["type"] not in req["types"]:
        return False                                   # wrong home type
    if req.get("districts") and house["district"] not in req["districts"]:
        return False                                   # not in a wanted district
    return True


def apply_node_consistency(csp):
    """
    Node consistency: remove from each domain every value that breaks a unary constraint.
    Done ONCE BEFORE the search -> much smaller domains -> faster search.
    """
    for var in csp.variables:
        csp.domains[var] = [h for h in csp.domains[var] if satisfies_unary(csp, var, h)]


# ---------------------------------------------------------------------------
# 2. BINARY CONSTRAINTS
# ---------------------------------------------------------------------------
def satisfies_binary(csp, var_a, house_a, var_b, house_b):
    """Are the two choices (var_a = house_a) and (var_b = house_b) compatible?"""
    if house_a == house_b:                     # AllDiff: two people never buy the same home
        return False
    a, b = csp.houses[house_a], csp.houses[house_b]
    if is_pair(var_a, var_b, csp.same_district_pairs):       # these two must be in the same district
        if a["district"] != b["district"]:
            return False
    if is_pair(var_a, var_b, csp.same_street_pairs):         # these two must be on the same street
        # one street name can exist in two districts -> the district must match too;
        # a listing without a street -> rejected
        if not a["street"] or a["street"] != b["street"] or a["district"] != b["district"]:
            return False
    return True


def is_pair(var_a, var_b, pairs):
    """Is (var_a, var_b) in the list of pairs (in either order)?"""
    return (var_a, var_b) in pairs or (var_b, var_a) in pairs


# ---------------------------------------------------------------------------
# 3. GLOBAL CONSTRAINT: TOTAL BUDGET
# ---------------------------------------------------------------------------
def within_total_budget(csp, assignment, var, house_id):
    """Is the total price of the chosen homes (including the new one) <= the family budget?"""
    if csp.total_budget is None:               # the customer set no total budget
        return True
    total = csp.houses[house_id]["price"]
    for other_var, other_house in assignment.items():
        if other_var != var:
            total += csp.houses[other_house]["price"]
    return total <= csp.total_budget


# ---------------------------------------------------------------------------
# 4. COMBINED CHECK
# ---------------------------------------------------------------------------
def is_consistent(csp, assignment, var, house_id):
    """
    Is var = house_id consistent with the variables ALREADY ASSIGNED in assignment?
    assignment is a dict, e.g. {"Bố mẹ": 12, "Con trai": 305}
    """
    if not satisfies_unary(csp, var, house_id):
        return False
    for other_var, other_house in assignment.items():      # compare with each assigned variable
        if other_var == var:
            continue
        if not satisfies_binary(csp, var, house_id, other_var, other_house):
            return False
    return within_total_budget(csp, assignment, var, house_id)
