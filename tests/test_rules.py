import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
POWER = (
    ["cmd.exe", "/d", "/c", "check.cmd"]
    if sys.platform == "win32"
    else [sys.executable, "check_power_balance.py"]
)


def run_check(command, expected_exit):
    result = subprocess.run(
        command,
        cwd=ROOT,
        check=False,
        capture_output=True,
        text=True,
        timeout=30,
        creationflags=subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0,
    )
    assert result.returncode == expected_exit, result.stdout + result.stderr
    assert result.stdout.strip(), result.stderr
    return result.stdout.strip()


def test_base_power_passes():
    output = run_check(POWER, 0)
    assert output.startswith("OK:")


def test_upgrade_reports_a_real_counterexample():
    output = run_check([*POWER, "--allow-steam-upgrade"], 1)
    match = re.fullmatch(
        r"COUNTEREXAMPLE: (\d+) facilities per side, steam upgrade=True, "
        r"steam=(\d+) kW, oil=(\d+) kW",
        output,
    )
    assert match, output
    count, steam, oil = map(int, match.groups())
    assert count > 0
    assert (steam, oil) == (130 * count, 120 * count)


def test_material_conflict():
    output = run_check([sys.executable, "check_material_rules.py"], 1)
    assert output == "CONFLICT: ALL_INTERACT, SOME_INTERACT_WITH_HALF"


def test_energy_conflict():
    output = run_check([sys.executable, "check_energy_rules.py"], 1)
    assert output == (
        "CONFLICT: GENERATOR_EFFICIENCY, MINIMUM_ELECTRIC_OUTPUT, TURBINE_EFFICIENCY"
    )
