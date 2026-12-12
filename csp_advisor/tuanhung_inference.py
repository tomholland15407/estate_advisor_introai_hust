from anhkiet_constraints import is_consistent


def forward_check(csp, assignment, var):
    removed = []
    for other in csp.variables:
        if other in assignment:
            continue
        for house_id in list(csp.domains[other]):
            if not is_consistent(csp, assignment, other, house_id):
                csp.domains[other].remove(house_id)
                removed.append((other, house_id))
        if not csp.domains[other]:
            return removed, False
    return removed, True


def restore(csp, removed):
    touched = set()
    for var, house_id in removed:
        csp.domains[var].append(house_id)
        touched.add(var)
    for var in touched:
        csp.domains[var].sort()


def place(csp, house_id, level):
    house = csp.houses[house_id]
    if level == "district":
        return house["district"]
    if not house["street"]:
        return None
    return (house["district"], house["street"])


def arc_consistency(csp):
    arcs = []
    for a, b in csp.same_street_pairs:
        arcs += [(a, b, "street"), (b, a, "street")]
    for a, b in csp.same_district_pairs:
        arcs += [(a, b, "district"), (b, a, "district")]

    changed = True
    while changed:
        changed = False
        for x, y, level in arcs:
            places_of_y = {place(csp, h, level) for h in csp.domains[y]} - {None}
            kept = [h for h in csp.domains[x] if place(csp, h, level) in places_of_y]
            if len(kept) < len(csp.domains[x]):
                csp.domains[x] = kept
                changed = True
