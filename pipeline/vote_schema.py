"""Build step 3: the vote output contract and the checks run on every vote.

The contract is ``config/vote_output.schema.json``: an object with a
``votes`` list, each vote shaped as in vahti-stack.md section 5. It is the
same file passed to the agent CLI (``codex exec --output-schema``), so what
the model is asked for and what is accepted cannot drift apart.

``parse_output`` turns a backend's raw reply into that object or raises
``OutputError``. ``check_vote`` applies the validation rules that can run
before the roster exists (step 5):

1. Tallied ballots equal the stated counts.
2. A name may appear only once per vote, and so may a person picked from
   the body's members list (``person``; pipeline/extract_votes.py drops a
   person id that is not on the list and flags it as ``unknown_person``).
3. ``source_quote`` occurs verbatim in the text the model was given.

A vote that fails any check is stored with status ``needs_review``.
"""

from __future__ import annotations

import hashlib
import json
import re
from functools import cache
from importlib import resources
from typing import Any

import jsonschema

CHOICES = ("yes", "no", "blank", "absent")


class OutputError(ValueError):
    """The backend's reply is not JSON matching the contract."""


@cache
def schema_text() -> str:
    return resources.files("pipeline").joinpath("config/vote_output.schema.json").read_text()


@cache
def schema() -> dict[str, Any]:
    return json.loads(schema_text())


@cache
def model_schema_text() -> str:
    """The schema as handed to an agent CLI: without ``$schema`` and ``title``,
    which strict structured-output modes may reject."""
    data = {k: v for k, v in schema().items() if k not in ("$schema", "title")}
    return json.dumps(data, ensure_ascii=False)


def schema_sha() -> str:
    return hashlib.sha256(schema_text().encode()).hexdigest()


_FENCE_RE = re.compile(r"^```(?:json)?\s*\n(.*)\n```\s*$", re.S)


def parse_output(raw: str) -> dict[str, Any]:
    text = raw.strip()
    if m := _FENCE_RE.match(text):
        text = m.group(1)
    try:
        data = json.loads(text)
    except json.JSONDecodeError as e:
        raise OutputError(f"not JSON: {e}") from e
    # Replies cached and gym cases written before ballots had "person" are
    # still valid: a missing person is no person.
    if isinstance(data, dict):
        for vote in data.get("votes") or []:
            for b in (vote.get("ballots") or []) if isinstance(vote, dict) else []:
                if isinstance(b, dict):
                    b.setdefault("person", None)
    errors = sorted(jsonschema.Draft202012Validator(schema()).iter_errors(data), key=str)
    if errors:
        first = errors[0]
        where = "/".join(str(p) for p in first.absolute_path) or "(root)"
        raise OutputError(f"schema: {where}: {first.message}")
    return data


def normalise_space(text: str) -> str:
    return " ".join(text.split())


def check_vote(vote: dict[str, Any], source_text: str) -> list[str]:
    """Problems with one vote; an empty list means it passes."""
    problems: list[str] = []
    counts = vote["stated_counts"]
    ballots = vote["ballots"]

    # Rule 1: tallies against stated counts.
    if ballots:
        tally = {c: 0 for c in CHOICES}
        for b in ballots:
            tally[b["choice"]] += 1
        for choice in CHOICES:
            stated = counts[choice]
            if stated is not None and stated != tally[choice]:
                problems.append(
                    f"count_mismatch: {choice} stated {stated}, ballots tally {tally[choice]}"
                )
    elif all(counts[c] is None for c in ("yes", "no")):
        problems.append("no_result: neither yes/no counts nor ballots")
    for choice in CHOICES:
        if counts[choice] is not None and counts[choice] < 0:
            problems.append(f"negative_count: {choice}")

    # Rule 2 (stand-in until the roster is loaded): each name once per vote.
    seen: set[str] = set()
    for b in ballots:
        key = normalise_space(b["name"]).casefold()
        if not key:
            problems.append("empty_name")
        elif key in seen:
            problems.append(f"duplicate_name: {b['name']}")
        seen.add(key)

    # Rule 2b: a person picked from the members list votes once.
    picked: set[str] = set()
    for b in ballots:
        person = b.get("person")
        if person is None:
            continue
        if person in picked:
            problems.append(f"duplicate_person: {b['name']}")
        picked.add(person)

    # Rule 3: the quote is verbatim (whitespace-insensitive) in the source.
    quote = normalise_space(vote["source_quote"])
    if not quote:
        problems.append("quote_missing")
    elif quote not in normalise_space(source_text):
        problems.append("quote_not_found")
    return problems
