"""
MODULE 5 — BACKTRACKING SOLVER & MAIN PROGRAM (Lê Minh Hiển)

Run:   python3 csp_advisor/minhhien_solver.py          (default budget from Module 1)
       python3 csp_advisor/minhhien_solver.py 8.6      (another total budget, billion VND)

Backtracking search = depth-first search (DFS) that assigns one more variable per level.
If a variable has no valid value left -> go back (backtrack) to the previous variable.

Two kinds of search:
  - backtrack()        : stops at the FIRST VALID solution (used to compare the heuristics).
  - branch_and_bound() : finds the solution with the LOWEST TOTAL COST (used for the suggestions).
"""

import sys
import time

from viethung_problem import build_csp, TOTAL_BUDGET
from anhkiet_constraints import apply_node_consistency, is_consistent
from duyhung_heuristics import (select_unassigned_variable, order_domain_values,
                                order_by_cost, keep_best_candidates)
from tuanhung_inference import forward_check, restore, arc_consistency


def prepare_domains(csp):
    """Shrink the domains BEFORE the search."""
    apply_node_consistency(csp)
    arc_consistency(csp)
    keep_best_candidates(csp)
    arc_consistency(csp)


def backtracking_search(csp, use_mrv=True, use_lcv=True, use_fc=True):
    """Wrapper: set up the counters, then call the recursive function."""
    stats = {"nodes": 0, "backtracks": 0, "pruned": 0}
    options = {"mrv": use_mrv, "lcv": use_lcv, "fc": use_fc}
    result = backtrack({}, csp, options, stats)
    return result, stats


def backtrack(assignment, csp, options, stats):
    if len(assignment) == len(csp.variables):
        return dict(assignment)

    var = select_unassigned_variable(csp, assignment, options["mrv"])

    for value in order_domain_values(csp, var, assignment, options["lcv"]):
        stats["nodes"] += 1

        if not is_consistent(csp, assignment, var, value):
            continue

        assignment[var] = value
        removed, ok = [], True
        if options["fc"]:
            removed, ok = forward_check(csp, assignment, var)
            stats["pruned"] += len(removed)

        if ok:
            result = backtrack(assignment, csp, options, stats)
            if result is not None:
                return result

        restore(csp, removed)
        del assignment[var]

    stats["backtracks"] += 1
    return None


MAX_NODES = 5000

def lower_bound(csp, assignment, skip=None):
    """Lower bound: each unassigned variable costs AT LEAST its cheapest home still in the domain."""
    return sum(min(map(csp.cost, csp.domains[v]))
               for v in csp.variables if v not in assignment and v != skip)


def branch_and_bound(csp, stats, max_nodes=MAX_NODES):
    best = {"cost": float("inf"), "solution": None}
    stop_at = stats["nodes"] + max_nodes

    def search(assignment, cost_so_far):
        if len(assignment) == len(csp.variables):
            best["cost"], best["solution"] = cost_so_far, dict(assignment)
            return

        var = select_unassigned_variable(csp, assignment, True)
        rest = lower_bound(csp, assignment, skip=var)

        for value in order_by_cost(csp, var):
            if stats["nodes"] >= stop_at:
                stats["stopped_early"] = True
                return
            new_cost = cost_so_far + csp.cost(value)
            if new_cost + rest >= best["cost"]:
                break
            stats["nodes"] += 1
            if not is_consistent(csp, assignment, var, value):
                continue
            assignment[var] = value
            removed, ok = forward_check(csp, assignment, var)
            stats["pruned"] += len(removed)
            if ok and new_cost + lower_bound(csp, assignment) < best["cost"]:
                search(assignment, new_cost)
            restore(csp, removed)
            del assignment[var]

    if all(csp.domains[v] for v in csp.variables):
        search({}, 0)
    return best["solution"]


def suggest(csp, how_many=3, stats=None):
    """
    Give several DIFFERENT suggestions: find the best solution, remove its homes from every
    domain, then find the next best solution, and so on.
    """
    stats = stats if stats is not None else {"nodes": 0, "backtracks": 0, "pruned": 0}
    suggestions = []
    for _ in range(how_many):
        solution = branch_and_bound(csp, stats)
        if solution is None:
            break
        suggestions.append(solution)
        used = set(solution.values())
        for var in csp.variables:
            csp.domains[var] = [h for h in csp.domains[var] if h not in used]
    return sorted(suggestions, key=lambda sol: sum(csp.cost(h) for h in sol.values()))


def print_solution(csp, solution):
    total = 0
    for var in csp.variables:
        h = csp.houses[solution[var]]
        total += h["price"]
        beds = h["bedrooms"] if h["bedrooms"] is not None else "?"
        print(f"  {var:<9}-> home #{h['id']:<6} {h['type']:<16} {h['district']:<13} "
              f"{h['street'][:16]:<16} {h['price']:>6.2f} bn {h['area']:>6.1f} m²  {beds} BR")
    budget = f" / {csp.total_budget} bn" if csp.total_budget is not None else ""
    print(f"  Total: {total:.2f}{budget}")


def main():
    budget = float(sys.argv[1]) if len(sys.argv) > 1 else TOTAL_BUDGET

    csp = build_csp(budget)
    print(f"Total budget: {budget} bn VND — priority: {csp.priority}")
    print(f"Homes in the data: {len(csp.houses)}")
    prepare_domains(csp)
    print("Domains after filtering (unary constraints + arc consistency + best candidates):")
    for var in csp.variables:
        print(f"  {var:<9}: {len(csp.domains[var])} homes")

    configs = [
        ("Plain backtracking",       dict(use_mrv=False, use_lcv=False, use_fc=False)),
        ("+ Forward Checking",       dict(use_mrv=False, use_lcv=False, use_fc=True)),
        ("+ FC + MRV/Degree",        dict(use_mrv=True,  use_lcv=False, use_fc=True)),
        ("+ FC + MRV/Degree + LCV",  dict(use_mrv=True,  use_lcv=True,  use_fc=True)),
    ]
    print(f"\n{'Setting':<26}{'Nodes':>8}{'Backtr.':>10}{'Pruned':>9}{'Time':>11}")
    for name, opts in configs:
        csp = build_csp(budget)
        prepare_domains(csp)
        start = time.perf_counter()
        solution, stats = backtracking_search(csp, **opts)
        ms = (time.perf_counter() - start) * 1000
        print(f"{name:<26}{stats['nodes']:>8}{stats['backtracks']:>10}"
              f"{stats['pruned']:>9}{ms:>9.1f}ms")

    csp = build_csp(budget)
    prepare_domains(csp)
    stats = {"nodes": 0, "backtracks": 0, "pruned": 0}
    start = time.perf_counter()
    suggestions = suggest(csp, 3, stats)
    ms = (time.perf_counter() - start) * 1000
    print(f"\nSuggestions (branch and bound: {stats['nodes']} nodes, {ms:.0f} ms):")
    if stats.get("stopped_early"):
        print(f"  (a search stopped early after {MAX_NODES} nodes — good suggestions, but maybe not optimal)")
    if not suggestions and not stats.get("stopped_early"):
        print("  No solution — no valid choice exists among the homes considered.")
        print("  Raise the budget or relax the requirements in viethung_problem.py")
    elif not suggestions:
        print("  No solution found within the limit — try relaxing the requirements.")
    for i, solution in enumerate(suggestions, 1):
        print(f"\n Suggestion {i}:")
        print_solution(csp, solution)


if __name__ == "__main__":
    main()
