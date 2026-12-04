"""
WEB INTERFACE (a rule-based question-and-answer chatbot) for the group's CSP solver.

Run:   python3 web/server.py        (opens http://127.0.0.1:8000 in the browser)
       python3 web/server.py 8080   (use another port if 8000 is busy)

This file contains NO search algorithm. It only:
  1. receives the customer's request from the browser (as JSON),
  2. builds the problem with Module 1 and shrinks the domains (Modules 2, 3, 4, as in prepare_domains),
  3. calls the Module 5 solver (branch and bound for suggestions, backtracking to compare heuristics),
  4. sends the results and the counters (nodes, backtracks, pruned values) back to the page.
Python standard library only — nothing to install.
The page itself (web/static) is in Vietnamese and was built with AI help.
"""

import csv
import json
import sys
import time
import webbrowser
from collections import Counter
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "csp_advisor"))   # the modules use flat imports (from viethung_problem ...)

from viethung_problem import CSP, DATA_FILE, load_houses
from anhkiet_constraints import apply_node_consistency
from duyhung_heuristics import MAX_CANDIDATES, keep_best_candidates
from tuanhung_inference import arc_consistency
from minhhien_solver import MAX_NODES, backtrack, suggest

STATIC = Path(__file__).resolve().parent / "static"
PORT = 8000
NODE_LIMIT = 1_000_000          # stop one search that runs too long on a hard request (about 1 second)
PRIORITIES = ("tiết kiệm", "rộng", "đáng tiền")
MAX_PEOPLE = 5

CONFIGS = [
    ("Backtracking thuần",      {"mrv": False, "lcv": False, "fc": False}),
    ("+ Forward Checking",      {"mrv": False, "lcv": False, "fc": True}),
    ("+ FC + MRV/Degree",       {"mrv": True,  "lcv": False, "fc": True}),
    ("+ FC + MRV/Degree + LCV", {"mrv": True,  "lcv": True,  "fc": True}),
]

HOUSES = load_houses()
TYPES = Counter(h["type"] for h in HOUSES.values())
DISTRICTS = Counter(h["district"] for h in HOUSES.values())


def load_details():
    """Fields used for DISPLAY only (listing title, ward, bathrooms) — the CSP does not use them."""
    with open(DATA_FILE, encoding="utf-8") as f:
        return {i: {"title": r["title"], "ward": r["ward"], "bathrooms": r["bathrooms"]}
                for i, r in enumerate(csv.DictReader(f))}


DETAILS = load_details()


class NodeLimitReached(Exception):
    pass


class LimitedStats(dict):
    """Like the counters dict of Module 5, but stops the search when nodes exceed NODE_LIMIT."""
    def __setitem__(self, key, value):
        if key == "nodes" and value > NODE_LIMIT:
            raise NodeLimitReached
        super().__setitem__(key, value)


# ---------------------------------------------------------------------------
# Checking the data sent by the browser
# ---------------------------------------------------------------------------
def optional_number(value, kind=float):
    return None if value is None else kind(value)


def parse_request(body):
    people = body.get("people")
    if not isinstance(people, list) or not 1 <= len(people) <= MAX_PEOPLE:
        raise ValueError(f"Cần từ 1 đến {MAX_PEOPLE} căn.")
    requirements = {}
    for p in people:
        name = str(p.get("name", "")).strip()[:40]
        if not name or name in requirements:
            raise ValueError("Mỗi căn cần một tên riêng.")
        types = p.get("types") or None
        districts = p.get("districts") or None
        if types is not None and not set(types) <= set(TYPES):
            raise ValueError("Loại nhà không hợp lệ.")
        if districts is not None and not set(districts) <= set(DISTRICTS):
            raise ValueError("Quận không hợp lệ.")
        requirements[name] = {
            "max_price": optional_number(p.get("max_price")),
            "min_area": optional_number(p.get("min_area")),
            "min_bedrooms": optional_number(p.get("min_bedrooms"), int),
            "types": types,
            "districts": districts,
        }

    def pairs(key):
        out = []
        for a, b in body.get(key) or []:
            if a in requirements and b in requirements and a != b:
                out.append((a, b))
        return out

    priority = body.get("priority") or "tiết kiệm"
    if priority not in PRIORITIES:
        raise ValueError("Ưu tiên không hợp lệ.")
    exclude = {int(i) for i in body.get("exclude") or []}
    return (requirements, pairs("same_street_pairs"), pairs("same_district_pairs"),
            optional_number(body.get("total_budget")), priority, exclude)


# ---------------------------------------------------------------------------
# Build the problem and shrink the domains — as prepare_domains() in Module 5,
# but record the domain sizes after EACH step so the page can explain them.
# ---------------------------------------------------------------------------
def build(request):
    requirements, street_pairs, district_pairs, budget, priority, exclude = request
    csp = CSP(HOUSES, requirements, street_pairs, district_pairs, budget, priority)
    sizes = lambda: {v: len(csp.domains[v]) for v in csp.variables}
    apply_node_consistency(csp)                                   # Module 2
    for var in csp.variables:                                     # "more suggestions": drop homes already suggested
        csp.domains[var] = [h for h in csp.domains[var] if h not in exclude]
    steps = {"unary": sizes()}
    arc_consistency(csp)                                          # Module 4
    steps["arc"] = sizes()
    keep_best_candidates(csp)                                     # Module 3
    arc_consistency(csp)
    steps["final"] = sizes()
    return csp, steps


def house_info(csp, var, house_id):
    h = HOUSES[house_id]
    return {"person": var, **h, **DETAILS[house_id], "cost": round(csp.cost(house_id), 3)}


def solve(body):
    request = parse_request(body)
    csp, steps = build(request)
    stats = LimitedStats(nodes=0, backtracks=0, pruned=0)
    start = time.perf_counter()
    try:
        found, status = suggest(csp, 3, stats), "done"           # Module 5: branch and bound
    except NodeLimitReached:
        found, status = [], "limit"
    ms = (time.perf_counter() - start) * 1000

    suggestions = []
    for solution in found:
        homes = [house_info(csp, var, solution[var]) for var in csp.variables]
        suggestions.append({"homes": homes, "total": round(sum(h["price"] for h in homes), 3),
                            "area": round(sum(h["area"] for h in homes), 1)})

    requirements, street_pairs, district_pairs, budget, priority, _ = request
    if status == "done" and not suggestions and stats.get("stopped_early"):
        status = "limit"                    # stopped early without a solution: no conclusion
    return {
        "status": "limit" if status == "limit" else ("solved" if suggestions else "infeasible"),
        "suggestions": suggestions,
        "steps": steps,
        "requirements": requirements,
        "same_street_pairs": street_pairs,
        "same_district_pairs": district_pairs,
        "budget": budget,
        "priority": priority,
        "search": {"nodes": stats["nodes"], "pruned": stats["pruned"], "ms": round(ms, 1),
                   "stopped_early": bool(stats.get("stopped_early"))},
        "max_candidates": MAX_CANDIDATES,
        "max_nodes": MAX_NODES,
        "node_limit": NODE_LIMIT,
    }


def compare(body):
    """Run the 4 backtracking settings (stop at the first solution), as in the table of minhhien_solver.py."""
    request = parse_request(body)
    runs = []
    for name, options in CONFIGS:
        csp, steps = build(request)
        stats = LimitedStats(nodes=0, backtracks=0, pruned=0)
        start = time.perf_counter()
        try:
            result, status = backtrack({}, csp, options, stats), "done"   # Module 5
        except NodeLimitReached:
            result, status = None, "limit"
        runs.append({"name": name, "status": status, "found": result is not None,
                     "ms": round((time.perf_counter() - start) * 1000, 1), **stats})
    return {"runs": runs, "steps": steps, "node_limit": NODE_LIMIT}


def meta():
    return {
        "houses": len(HOUSES),
        "types": TYPES.most_common(),
        "districts": DISTRICTS.most_common(),
        "max_people": MAX_PEOPLE,
        "max_candidates": MAX_CANDIDATES,
    }


# ---------------------------------------------------------------------------
# HTTP server
# ---------------------------------------------------------------------------
class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(STATIC), **kwargs)

    def send_json(self, code, payload):
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/api/meta":
            return self.send_json(200, meta())
        return super().do_GET()

    def do_POST(self):
        routes = {"/api/solve": solve, "/api/compare": compare}
        if self.path not in routes:
            return self.send_json(404, {"error": "Không có đường dẫn này."})
        try:
            length = int(self.headers.get("Content-Length", 0))
            body = json.loads(self.rfile.read(length) or b"{}")
            return self.send_json(200, routes[self.path](body))
        except (ValueError, KeyError, TypeError) as e:
            return self.send_json(400, {"error": str(e) or "Yêu cầu không hợp lệ."})

    def log_message(self, fmt, *args):
        if self.path.startswith("/api/") and self.command == "POST":
            sys.stderr.write("  [api] " + (fmt % args) + "\n")


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    port = int(args[0]) if args else PORT
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    url = f"http://127.0.0.1:{port}"
    print(f"Loaded {len(HOUSES)} homes. Open {url} in the browser (Ctrl+C to stop).")
    if "--no-browser" not in sys.argv:
        try:
            webbrowser.open(url)
        except Exception:
            pass
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")


if __name__ == "__main__":
    main()
