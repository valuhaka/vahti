"""Build step 2c: mark agenda items that may contain a recorded vote.

This is a cheap keyword pass so that only likely items go to the LLM in
step 3. It is tuned for recall: a false positive costs one LLM call, a false
negative loses a vote. The item text and the text of the item's attachments
are both searched, because vote lists are often attached as a separate file.

The terms extend the plan's ``äänest|JAA|EI\\b|omröst|röstade`` with "äänin"
(``hyväksyi äänin 52-27``) and "röster" (``med 52 röster mot 27``), which
state a vote result without the word for "vote".
"""

from __future__ import annotations

import json
import re
import sqlite3
from dataclasses import dataclass, field

# JAA / EI are only meaningful in capitals (the vote-list convention);
# the word stems are matched in any case.
VOTE_RE = re.compile(
    r"(?i:äänest\w*|äänin\b|omröst\w*|röstade|röster\b)|\bJAA\b|\bEI\b",
)


def vote_terms(text: str) -> list[str]:
    """Distinct matched terms, normalised to lower case, in first-seen order."""
    seen: dict[str, None] = {}
    for m in VOTE_RE.finditer(text):
        seen.setdefault(m.group(0).lower(), None)
    return list(seen)


@dataclass
class FilterStats:
    items: int = 0
    candidates: int = 0
    by_meeting: dict[str, int] = field(default_factory=dict)


def _attachments(db: sqlite3.Connection, meeting_id: int, section_no: str) -> list[sqlite3.Row]:
    return db.execute(
        "SELECT d.id, group_concat(t.text, char(10)) AS text"
        " FROM document d JOIN document_text t ON t.document_id = d.id"
        " WHERE d.meeting_id = ? AND d.kind = 'attachment' AND lower(d.section_no) = ?"
        " GROUP BY d.id ORDER BY d.id",
        (meeting_id, section_no),
    ).fetchall()


def run(db: sqlite3.Connection) -> FilterStats:
    stats = FilterStats()
    items = db.execute(
        "SELECT ai.id, ai.meeting_id, ai.section_no, ai.text, m.held_on"
        " FROM agenda_item ai JOIN meeting m ON m.id = ai.meeting_id"
        # Items imported from structured data already have their votes.
        " WHERE ai.source != 'api'"
    ).fetchall()
    for item in items:
        terms = vote_terms(item["text"])
        att_ids = []
        for att in _attachments(db, item["meeting_id"], item["section_no"]):
            found = vote_terms(att["text"] or "")
            if found:
                att_ids.append(att["id"])
                terms += [t for t in found if t not in terms]
        candidate = 1 if terms else 0
        db.execute(
            "UPDATE agenda_item SET vote_candidate = ?, vote_terms = ?, vote_attachment_ids = ?"
            " WHERE id = ?",
            (candidate, json.dumps(terms, ensure_ascii=False), json.dumps(att_ids), item["id"]),
        )
        stats.items += 1
        stats.candidates += candidate
        if candidate:
            stats.by_meeting[item["held_on"]] = stats.by_meeting.get(item["held_on"], 0) + 1
    db.commit()
    return stats
