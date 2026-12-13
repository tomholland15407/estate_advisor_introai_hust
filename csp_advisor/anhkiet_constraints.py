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