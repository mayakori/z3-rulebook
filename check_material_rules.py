from itertools import combinations

from z3 import And, Bool, If, Or, Solver, Sum, sat, unsat

materials = ["iron_ore", "copper_ore", "coal", "iron_plate", "copper_wire"]
possible_partners = len(materials) - 1

# One true/false value per pair of different materials.
interactions = {
    (a, b): Bool(f"{a}__{b}")
    for a, b in combinations(materials, 2)
}

partner_counts = []
for material in materials:
    count = Sum([
        If(enabled, 1, 0)
        for pair, enabled in interactions.items()
        if material in pair
    ])
    partner_counts.append(count)

solver = Solver()
solver.assert_and_track(
    And([count == possible_partners for count in partner_counts]),
    "ALL_INTERACT",
)
solver.assert_and_track(
    Or([2 * count == possible_partners for count in partner_counts]),
    "SOME_INTERACT_WITH_HALF",
)

result = solver.check()
if result == unsat:
    rules = ", ".join(sorted(str(rule) for rule in solver.unsat_core()))
    print(f"CONFLICT: {rules}")
    raise SystemExit(1)

if result != sat:
    print(f"UNKNOWN: {solver.reason_unknown()}")
    raise SystemExit(2)

print("OK: material rules can coexist.")
