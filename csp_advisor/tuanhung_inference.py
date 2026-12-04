"""
MODULE 4 — DOMAIN PRUNING & INFERENCE (Nguyễn Tuấn Hùng)

Forward Checking (FC): right after assigning var = value, look "ahead" at the unassigned
variables and REMOVE from their domains the values that are no longer valid.
  - If a domain becomes empty -> certainly a dead end -> backtrack AT ONCE,
    without going deeper (saves many nodes).
  - Every removed value is RECORDED so it can be put back when backtracking (restore).

Arc Consistency (AC-3 idea): done ONCE BEFORE the search, for the "same street/same district" constraints.
  Home x of person A is kept only if person B (who must live close to A) still has at least ONE
  home on the same street/in the same district as x. Repeated until nothing more is removed.
"""

from anhkiet_constraints import is_consistent


def forward_check(csp, assignment, var):
    """
    Called AFTER assignment[var] has been set.
    Returns (removed, ok):
      removed : list of (variable, value) that were removed — to restore later
      ok      : False if some variable's domain became empty (dead end)
    """
    removed = []
    for other in csp.variables:
        if other in assignment:                       # only UNASSIGNED variables
            continue
        for house_id in list(csp.domains[other]):     # list(...) = iterate over a copy
            if not is_consistent(csp, assignment, other, house_id):
                csp.domains[other].remove(house_id)   # prune
                removed.append((other, house_id))     # record it for restore
        if not csp.domains[other]:                    # empty domain -> fail early
            return removed, False
    return removed, True


def restore(csp, removed):
    """Put back the values removed by forward_check (used when backtracking)."""
    touched = set()
    for var, house_id in removed:
        csp.domains[var].append(house_id)
        touched.add(var)
    for var in touched:
        csp.domains[var].sort()      # back to the original order (by id)


def place(csp, house_id, level):
    """Location of a home: (district, street) for "same street", only the district for "same district"."""
    house = csp.houses[house_id]
    if level == "district":
        return house["district"]
    if not house["street"]:
        return None                       # no street in the listing -> never "same street" as anyone
    return (house["district"], house["street"])


def arc_consistency(csp):
    """Remove homes that have no partner on the same street/in the same district in the other person's domain."""
    arcs = []                             # each arc (x, y, level): x must live close to y
    for a, b in csp.same_street_pairs:
        arcs += [(a, b, "street"), (b, a, "street")]
    for a, b in csp.same_district_pairs:
        arcs += [(a, b, "district"), (b, a, "district")]

    changed = True
    while changed:                        # repeat until stable (as in AC-3)
        changed = False
        for x, y, level in arcs:
            places_of_y = {place(csp, h, level) for h in csp.domains[y]} - {None}
            kept = [h for h in csp.domains[x] if place(csp, h, level) in places_of_y]
            if len(kept) < len(csp.domains[x]):
                csp.domains[x] = kept
                changed = True
