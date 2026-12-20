"""Peak-memory regression test for the trained BC agent on a 512 MB instance."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import textwrap
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]

# Importing PyTorch alone maps about 300 MB of resident libraries, which no cache
# setting can change, so the budget is the growth above that point.  Measured after
# the fix: about 270 MB for all six registered configurations in a row; before it,
# about 530 MB.
MAX_GROWTH_MB = 350

_SCRIPT = textwrap.dedent(
    """
    import json, resource
    from pathlib import Path

    import torch  # noqa: F401  (the baseline is taken once torch is mapped)

    def peak_mb():
        return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024

    baseline = peak_mb()
    from api import game_service
    from ui import services

    root = Path.cwd()
    services.configure_matrix_cache(max_entries=2, max_bytes=100 * 1024 * 1024)
    game_service.bc_out(root)  # what GET /api/ai/bc does
    solved = []
    for name in services.BC_CHECKPOINTS:
        config = services.get_config(name, root)
        matrix = services.get_matrix(config)
        result = game_service.solve_with_ai(config, matrix, "bc", seed=1, root=root)
        solved.append([name, result.status if isinstance(result.status, str) else str(result.status)])
    print(json.dumps({"baseline": baseline, "peak": peak_mb(), "solved": solved,
                      "cached_solvers": len(services._BC_SOLVERS)}))
    """
)


@pytest.mark.ml
@pytest.mark.slow
@pytest.mark.skipif(sys.platform != "linux", reason="ru_maxrss is only comparable on Linux")
def test_bc_solves_in_sequence_stay_within_memory_budget() -> None:
    pytest.importorskip("torch")
    from ui.services import BC_CHECKPOINTS

    missing = [path for path in BC_CHECKPOINTS.values() if not (ROOT / path).is_file()]
    if missing:
        pytest.skip(f"BC checkpoints are not present: {sorted(set(missing))}")

    env = {**os.environ, "WORDLE_PROJECT_ROOT": str(ROOT), "PYTHONPATH": str(ROOT)}
    completed = subprocess.run(
        [sys.executable, "-c", _SCRIPT],
        cwd=ROOT,
        env=env,
        capture_output=True,
        text=True,
        timeout=900,
        check=False,
    )
    assert completed.returncode == 0, completed.stderr[-2000:]
    report = json.loads(completed.stdout.strip().splitlines()[-1])

    assert len(report["solved"]) == len(BC_CHECKPOINTS)
    assert report["cached_solvers"] <= 2
    growth = report["peak"] - report["baseline"]
    assert growth < MAX_GROWTH_MB, (
        f"peak RSS {report['peak']:.0f} MB is {growth:.0f} MB above the torch import "
        f"({report['baseline']:.0f} MB); budget is {MAX_GROWTH_MB} MB"
    )


def test_bc_solver_cache_is_a_two_entry_lru() -> None:
    import threading

    from ui import services

    services.clear_runtime_cache()
    try:
        keys = [(f"/m/{n}", 1, 1, f"cfg{n}") for n in range(3)]
        with services._BC_STATUS_LOCK:
            for key in keys:
                info = services.BCModelInfo(config_name=key[3], available=True)
                services._bc_cache_put_locked(key, (object(), threading.Lock()), info)
                if key is keys[1]:  # touch the first one so it is the most recent
                    services._BC_SOLVERS.move_to_end(keys[0])
        assert list(services._BC_SOLVERS) == [keys[0], keys[2]]
        assert list(services._BC_INFO) == [keys[0], keys[2]]
    finally:
        services.clear_runtime_cache()


def test_matrix_is_evicted_before_a_new_one_would_exceed_the_budget(monkeypatch) -> None:
    from ui import services

    class Fake:
        def __init__(self, size: int) -> None:
            self.memory_bytes = size

    services.clear_runtime_cache()
    monkeypatch.setattr(services, "_MATRIX_CACHE_SIZE", 4)
    monkeypatch.setattr(services, "_MATRIX_CACHE_MAX_BYTES", 100)
    with services._MATRIX_GUARD:
        services._MATRICES["a"] = Fake(60)
        services._MATRICES["b"] = Fake(30)
        services._evict_matrices_locked(incoming_bytes=40, incoming_entries=1)
        assert list(services._MATRICES) == ["b"]
        services._evict_matrices_locked(incoming_bytes=80, incoming_entries=1)
        assert not services._MATRICES
        services._MATRICES["huge"] = Fake(500)  # larger than the whole budget
        services._evict_matrices_locked()
        assert not services._MATRICES
    services.clear_runtime_cache()
