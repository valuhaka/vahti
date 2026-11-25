"""Parallel collection groups sources by host (pipeline/backfill.py)."""

from __future__ import annotations

from pipeline.adapters import Source
from pipeline.backfill import by_host


def _source(sid: str, base_url: str) -> tuple[str, Source]:
    return sid, Source(
        org=sid,
        org_name_fi=sid,
        org_kind="municipality",
        platform="cloudnc",
        base_url=base_url,
        body_name_fi="Valtuusto",
        body_kind="council",
    )


def test_by_host_keeps_one_host_in_one_group_in_order():
    selected = [
        _source("a-valtuusto", "https://a.cloudnc.fi"),
        _source("b-valtuusto", "https://b.cloudnc.fi"),
        _source("a-hallitus", "https://A.cloudnc.fi/"),
        _source("c", "https://c.example.org/x"),
    ]
    groups = [[sid for sid, _ in g] for g in by_host(selected)]
    assert groups == [["a-valtuusto", "a-hallitus"], ["b-valtuusto"], ["c"]]
