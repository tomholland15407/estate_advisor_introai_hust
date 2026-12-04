"""
MODULE 3 — HEURISTICS (Trần Duy Hưng)

At each step, backtracking must answer two questions:
  (1) Which variable to assign next?   -> MRV, ties broken by the Degree heuristic
  (2) Which value to try first?        -> LCV (Least Constraining Value),
                                          or "cheapest first" when looking for the BEST solution (Module 5)

Principle:
  - Choosing a VARIABLE: "fail-first" -> pick the hardest variable so dead ends are found early.
  - Choosing a VALUE:    "fail-last"  -> pick the least restrictive value to keep options open for the others.

The Hanoi dataset is large (one person can match tens of thousands of homes), so before the
search each variable keeps only the MAX_CANDIDATES best homes by cost (keep_best_candidates).
"""

from anhkiet_constraints import satisfies_binary

MAX_CANDIDATES = 150     # number of best homes kept for each variable


def keep_best_candidates(csp, n=MAX_CANDIDATES):
    """Each variable keeps only the n homes with the lowest cost (Module 1: csp.cost)."""
    for var in csp.variables:
        best = sorted(csp.domains[var], key=csp.cost)[:n]
        csp.domains[var] = sorted(best)            # keep the domain ordered by id, as before


def select_unassigned_variable(csp, assignment, use_mrv=True):
    """Choose the next unassigned variable."""
    unassigned = [v for v in csp.variables if v not in assignment]

    if not use_mrv:
        return unassigned[0]               # no heuristic: fixed order

    def degree(var):
        # Degree = number of UNASSIGNED variables linked to var in the constraint graph
        return sum(1 for n in csp.neighbors[var] if n not in assignment)

    # MRV: smallest domain first. Ties -> LARGEST degree (hence the minus sign).
    return min(unassigned, key=lambda v: (len(csp.domains[v]), -degree(v)))


def order_domain_values(csp, var, assignment, use_lcv=True):
    """Order the values in the domain of var in the order they should be tried."""
    if not use_lcv:
        return list(csp.domains[var])

    assigned_cost = sum(csp.houses[h]["price"] for h in assignment.values())
    others = [v for v in csp.variables if v not in assignment and v != var]
    budget = csp.total_budget if csp.total_budget is not None else float("inf")

    def ruled_out(house_id):
        # Count how many values of the other variables would be ruled out by choosing house_id
        remaining = budget - assigned_cost - csp.houses[house_id]["price"]
        count = 0
        for other in others:
            for h in csp.domains[other]:
                if (not satisfies_binary(csp, var, house_id, other, h)
                        or csp.houses[h]["price"] > remaining):
                    count += 1
        return count

    # Fewest ruled out first; ties -> cheaper home first
    return sorted(csp.domains[var], key=lambda h: (ruled_out(h), csp.houses[h]["price"]))


def order_by_cost(csp, var):
    """Try the lowest-cost home first — used when looking for the BEST solution (Module 5)."""
    return sorted(csp.domains[var], key=csp.cost)
