from argparse import ArgumentParser

from z3 import Bool, If, Int, Not, Solver, sat, unsat

parser = ArgumentParser(description="Check equal-count steam and oil power output.")
parser.add_argument("--allow-steam-upgrade", action="store_true")
options = parser.parse_args()

facility_count = Int("facility_count")
steam_upgraded = Bool("steam_upgraded")
steam_power = If(steam_upgraded, 130 * facility_count, 100 * facility_count)
oil_power = 120 * facility_count

solver = Solver()
solver.add(facility_count > 0)
if not options.allow_steam_upgrade:
    solver.add(Not(steam_upgraded))

# Search only for states that would violate the design rule.
solver.add(steam_power > oil_power)
result = solver.check()

if result == sat:
    model = solver.model()
    print(
        f"COUNTEREXAMPLE: {model.eval(facility_count)} facilities per side, "
        f"steam upgrade={model.eval(steam_upgraded)}, "
        f"steam={model.eval(steam_power)} kW, oil={model.eval(oil_power)} kW"
    )
    raise SystemExit(1)

if result != unsat:
    print(f"UNKNOWN: {solver.reason_unknown()}")
    raise SystemExit(2)

print("OK: steam cannot exceed oil with the same number of facilities.")
