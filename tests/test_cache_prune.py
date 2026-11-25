"""pipeline/cache_prune.py: the Actions copy of the raw store stays under its limits."""

from __future__ import annotations

import os
import sqlite3

from pipeline.cache_prune import prune
from pipeline.text_store import TextStore

DAY = 86400
NOW = 1_800_000_000.0


def _raw(data_dir, sha, size, age_days):
    path = data_dir / "raw" / "org" / f"{sha}.pdf"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"x" * size)
    t = NOW - age_days * DAY
    os.utime(path, (t, t))
    return path


def test_prune_by_age_then_size_and_drops_their_text(tmp_path):
    old = _raw(tmp_path, "a" * 64, 100, 40)
    big = _raw(tmp_path, "b" * 64, 300, 2)
    new = _raw(tmp_path, "c" * 64, 300, 1)
    store = TextStore(tmp_path / "text.sqlite")
    for sha in ("a" * 64, "b" * 64, "c" * 64):
        store.put(sha, ["page 1", "page 2"])
    store.close()

    stats = prune(tmp_path, keep_days=30, max_bytes=500, now=NOW)

    assert not old.exists()  # too old
    assert not big.exists()  # does not fit after the newer one
    assert new.exists()
    assert stats["files_kept"] == 1 and stats["files_deleted"] == 2
    db = sqlite3.connect(tmp_path / "text.sqlite")
    left = {r[0] for r in db.execute("SELECT DISTINCT sha256 FROM page_text")}
    assert left == {"c" * 64}


def test_prune_without_a_raw_store(tmp_path):
    assert prune(tmp_path, keep_days=30, max_bytes=1, now=NOW)["files_kept"] == 0
