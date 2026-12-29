"""Prove the actual tests catch the 5px boundary mutant using an isolated Vitest process."""

import json
import tempfile
from pathlib import Path

from .policy import HERE, ROOT
from .run import command


def test_detects_threshold_mutation(request):
    work = ROOT / ".harness"
    work.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=work) as tmp:
        report = Path(tmp) / "mutant.json"
        result = command(
            [
                "node",
                "node_modules/vitest/vitest.mjs",
                "run",
                "drag.test.js",
                "--environment",
                "jsdom",
                "--config",
                str(HERE / "drag-mutant.mjs"),
                "--reporter=json",
                f"--outputFile={report}",
            ],
            cwd=ROOT / "tests/frontend",
            timeout=60,
        )
        assert result.returncode == 1 and report.is_file()
        data = json.loads(report.read_bytes())
    assert data["numPassedTests"] == 3
    failed = {
        case["fullName"]
        for suite in data["testResults"]
        for case in suite["assertionResults"]
        if case["status"] == "failed"
    }
    request.node.user_properties.append(("mutantDetections", len(failed)))
    assert failed == {
        "exactly 5px commits the drag",
        "a 3 by 4 diagonal reaches the Euclidean threshold",
    }
