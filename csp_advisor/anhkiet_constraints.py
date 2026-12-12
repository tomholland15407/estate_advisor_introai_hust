def satisfies_unary(csp, var, house_id):
    house = csp.houses[house_id]
    req = csp.requirements[var]
    if req.get("max_price") is not None and house["price"] > req["max_price"]:
        return False
    if req.get("min_area") is not None and house["area"] < req["min_area"]:
        return False
    if req.get("min_bedrooms") is not None:
        if house["bedrooms"] is None or house["bedrooms"] < req["min_bedrooms"]:
            return False
    if req.get("types") and house["type"] not in req["types"]:
        return False
    if req.get("districts") and house["district"] not in req["districts"]:
        return False
    return True


def apply_node_consistency(csp):
    for var in csp.variables:
        csp.domains[var] = [h for h in csp.domains[var] if satisfies_unary(csp, var, h)]


def satisfies_binary(csp, var_a, house_a, var_b, house_b):
    if house_a == house_b:
        return False
    a, b = csp.houses[house_a], csp.houses[house_b]
    if is_pair(var_a, var_b, csp.same_district_pairs):
        if a["district"] != b["district"]:
            return False
    if is_pair(var_a, var_b, csp.same_street_pairs):
        if not a["street"] or a["street"] != b["street"] or a["district"] != b["district"]:
            return False
    return True


def is_pair(var_a, var_b, pairs):
    return (var_a, var_b) in pairs or (var_b, var_a) in pairs


def within_total_budget(csp, assignment, var, house_id):
    if csp.total_budget is None:
        return True
    total = csp.houses[house_id]["price"]
    for other_var, other_house in assignment.items():
        if other_var != var:
            total += csp.houses[other_house]["price"]
    return total <= csp.total_budget


def is_consistent(csp, assignment, var, house_id):
    if not satisfies_unary(csp, var, house_id):
        return False
    for other_var, other_house in assignment.items():
        if other_var == var:
            continue
        if not satisfies_binary(csp, var, house_id, other_var, other_house):
            return False
    return within_total_budget(csp, assignment, var, house_id)
