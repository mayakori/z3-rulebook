from z3 import Reals, Solver, sat, unsat

steam_energy = 100  # kJ per cycle
shaft_energy, electric_energy = Reals("shaft_energy electric_energy")

solver = Solver()
solver.add(shaft_energy >= 0, electric_energy >= 0)
solver.assert_and_track(100 * shaft_energy <= 80 * steam_energy, "TURBINE_EFFICIENCY")
solver.assert_and_track(100 * electric_energy <= 90 * shaft_energy, "GENERATOR_EFFICIENCY")
solver.assert_and_track(electric_energy >= 75, "MINIMUM_ELECTRIC_OUTPUT")

result = solver.check()
if result == unsat:
    rules = ", ".join(sorted(str(rule) for rule in solver.unsat_core()))
    print(f"CONFLICT: {rules}")
    raise SystemExit(1)

if result != sat:
    print(f"UNKNOWN: {solver.reason_unknown()}")
    raise SystemExit(2)

print("OK: the energy rules can coexist.")
