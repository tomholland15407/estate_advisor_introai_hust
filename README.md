# Hanoi Home Advisor

Course project for **Introduction to Artificial Intelligence (IT3160E)**, Hanoi University of Science and Technology.
Group 19 · class 176273 · lecturer Đàm Quang Tuấn.

A family wants to buy several homes in Hanoi at once, one for each person. Every person has their own requirements,
some people must live close to each other, and all homes together must fit one budget. The program models this as a
**Constraint Satisfaction Problem (CSP)** with a cost function and returns the three best, clearly different sets of
homes from 145,328 real listings.

## Team

| Member | Student ID | Module | File |
|---|---|---|---|
| Nguyễn Việt Hưng | 202516567 | 1 – Problem model: variables, domains, data loading, cost function | `csp_advisor/viethung_problem.py` |
| Nguyễn Đăng Anh Kiệt | 202516585 | 2 – Constraint checker: unary, binary and global constraints, node consistency | `csp_advisor/anhkiet_constraints.py` |
| Trần Duy Hưng | 202516568 | 3 – Heuristics: MRV, Degree, LCV, candidate selection; dataset cleaning | `csp_advisor/duyhung_heuristics.py` |
| Nguyễn Tuấn Hùng | 202516566 | 4 – Inference: forward checking, restore, arc consistency | `csp_advisor/tuanhung_inference.py` |
| Lê Minh Hiển | 202516555 | 5 – Search: backtracking, branch and bound, suggestions, main program | `csp_advisor/minhhien_solver.py` |

The chat web page in `web/` was built with help from an AI tool. It contains no search logic: it sends the request to
`web/server.py`, which calls the five modules above.

## Method

- **Variables:** one per home to buy (e.g. Parents, Grandparents, Daughter, Son). **Domains:** listing ids.
- **Constraints:** unary (each person's price, area, bedrooms, home type, district), binary (two people on the same
  street or in the same district; no shared home) and global (total price ≤ budget).
- **Cost function:** total price, total area or price per m², chosen by the customer.
- **Before the search:** node consistency → arc consistency → keep the 150 lowest-cost homes per person → arc
  consistency again.
- **Search:** backtracking with MRV + Degree, LCV and forward checking (to compare the heuristics), and branch and
  bound with a lower bound (to find the best solutions). Three different suggestions are found by removing the homes
  of each suggestion and searching again.

```
viethung_problem.py      build the CSP (X, D, C) and the cost function
        │
prepare_domains()        anhkiet: node consistency → tuanhung: arc consistency → duyhung: keep 150 best
        │
minhhien_solver.py       backtrack() / branch_and_bound(), each step using:
                           duyhung: choose variable, order values
                           anhkiet: is_consistent()
                           tuanhung: forward_check(), restore()
        │
suggest()                3 best, different suggestions
```

## Repository structure

```
csp_advisor/        the five modules (Python standard library only)
data/listings.csv   145,328 cleaned Hanoi listings; source and cleaning steps in data/README.md
scripts/            build_dataset.py, the cleaning script
web/                chat interface: server.py (standard library HTTP server) and static/ (HTML, CSS, JS)
```

## Running

Requires Python 3.8 or newer; nothing to install.

```bash
python3 csp_advisor/minhhien_solver.py        # example family, budget 10 billion VND
python3 csp_advisor/minhhien_solver.py 8.6    # same family, budget 8.6 billion VND (no solution)
python3 web/server.py                         # chat interface at http://127.0.0.1:8000
```

The example family is defined in `csp_advisor/viethung_problem.py`. The web page needs internet access to load its
fonts and Tailwind CSS.

## Results (example family)

After preparation each person has 150 candidate homes. Number of nodes until the first valid solution:

| Setting | Budget 10 bn (solution exists) | Budget 8.6 bn (no solution) |
|---|---:|---:|
| Plain backtracking | 138,211 | 483,600 |
| + Forward checking | 923 | 3,219 |
| + FC + MRV/Degree | 755 | 2,537 |
| + FC + MRV/Degree + LCV | 37 | 2,537 |

Branch and bound finds three suggestions costing 8.68, 9.30 and 10.00 billion VND (4,044 nodes in total). Node counts
are the same on every machine; running times are not.

## Data

`data/listings.csv` is derived from the Kaggle dataset
[Vietnam Real Estates](https://www.kaggle.com/datasets/yashdev01/vietnam-real-estates) (CC BY-NC-SA 4.0) and is shared
under the same licence for non-commercial use. See [`data/README.md`](data/README.md).
