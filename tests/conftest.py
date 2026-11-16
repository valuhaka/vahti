"""Test-wide setup.

PyMuPDF's SWIG bindings emit "builtin type ... has no __module__ attribute"
DeprecationWarnings on some Python builds. pyproject.toml ignores them while
tests run; this module-level filter also covers the one Python prints at
interpreter exit ("sys:1: DeprecationWarning ..."), after pytest has restored
its own filters. Nothing else is silenced.
"""

import warnings

warnings.filterwarnings(
    "ignore",
    message=r"builtin type (SwigPyPacked|SwigPyObject|swigvarlink) has no __module__ attribute",
    category=DeprecationWarning,
)


import pytest  # noqa: E402


@pytest.fixture(autouse=True)
def _sqlite_by_default(monkeypatch):
    """Tests use SQLite files under tmp_path even when the shell has
    VAHTI_DATABASE_URL set (after `make db up`). tests/test_postgres.py
    sets it itself."""
    monkeypatch.delenv("VAHTI_DATABASE_URL", raising=False)
