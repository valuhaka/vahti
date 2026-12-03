"""Build step 2c: mark agenda items that record a vote.

A cheap keyword pass so that only likely items go to the LLM in step 3. It
looks for wording that records a vote that was actually held, not for the
word "vote": the rules of procedure (hallintosääntö) and reports talk about
voting at length without recording one, and a bare capital EI turns up in
tables. What counts:

- narrative of a vote held: "äänestyksessä annettiin", "suoritetussa /
  toimitetussa äänestyksessä", "äänestys suoritettiin / toimitettiin",
  "äänestettiin" (past tense: the rules of procedure use the present);
  Swedish "omröstningen verkställdes / förrättades /
  utföll", "i den förrättade omröstningen", "röstade", "omröstning ska
  förrättas", "röstar ja / nej" (the chair's proposal of how to vote);
- a result: "jaa-ääniä", "ei-ääniä", "äänin 52-27", "JAA 52",
  "Äänestystulokset" (the heading CloudNC puts over each vote's result),
  "Jaa-äänet: 41" (Helsinki), "med 52 röster mot 27", "ja-röster",
  "Omröstningsresultat", "JA 52, NEJ 27";
- a roll call: at least three lines that end in JAA, EI, TYHJÄ or POISSA
  (or JA, NEJ, BLANK, FRÅNVARANDE).

Matched terms are stored with digits replaced by N ("jaa N", "äänin N-N")
so they group across items. ``vote_spans`` gives the positions too; step 3
uses them to cut long items down to the parts around the vote.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field

from . import item_text, text_store
from .console import Progress
from .db import Connection

_PHRASES = re.compile(
    r"(?i:"
    r"äänestykse(?:ssä|stä)\s+annett?i{1,2}n"
    r"|äänestystulokset"
    r"|äänestyksen\s+tulos:?\s*\d+"
    r"|(?:suoritetussa|toimitetussa|käydyssä)\s+äänestyksessä"
    r"|äänestys\s+(?:suoritettiin|toimitettiin|käytiin)"
    r"|suoritettiin\s+äänestys"
    r"|äänestettiin"
    r"|(?:jaa|ei|tyhjä|tyhjiä)-ään(?:tä|i|iä|ellä|in|et)\b"
    r"|äänin\s+\d+\s*[-–]\s*\d+"
    r"|omröstning(?:en)?\s+(?:verkställdes|förrättades|utföll)"
    r"|omröstning(?:en)?\s+(?:ska|skall|bör)\s+(?:verkställas|förrättas)"
    r"|omröstningsresultat\w*"
    r"|röstar\s+(?:ja|nej)\b"
    r"|(?:verkställda|förrättade)\s+omröstningen"
    r"|röstade"
    r"|med\s+\d+\s+röster\s+mot\s+\d+"
    r"|(?:ja|nej|blanka?)-?röster\w*"
    r")"
    r"|\bJAA\b[\s:.,–-]*\d+"
    r"|\bJA\b[\s:.,–-]*\d+[\s,;]*NEJ\b"
)
# A line that is a name followed by a ballot, as in a roll-call list.
_ROLL_LINE = re.compile(
    r"^[A-ZÅÄÖ][^\t\n]{2,60}?[ \t]+(?:JAA|EI|TYHJÄ|POISSA|JA|NEJ|BLANK|FRÅNVARANDE)[ \t]*$",
    re.M,
)
ROLL_CALL_MIN_LINES = 3
ROLL_CALL_TERM = "jaa/ei-luettelo"
# Items marked between commits, so a stopped run keeps most of its work.
COMMIT_EVERY = 100


def _norm(term: str) -> str:
    return re.sub(r"\d+", "N", " ".join(term.lower().split())).replace(" -", "-")


def vote_spans(text: str) -> list[tuple[int, int, str]]:
    """(start, end, term) of every match, in text order."""
    spans = [(m.start(), m.end(), _norm(m.group(0))) for m in _PHRASES.finditer(text)]
    roll = list(_ROLL_LINE.finditer(text))
    if len(roll) >= ROLL_CALL_MIN_LINES:
        spans += [(m.start(), m.end(), ROLL_CALL_TERM) for m in roll]
    return sorted(spans)


def vote_terms(text: str) -> list[str]:
    """Distinct matched terms, normalised, in first-seen order."""
    seen: dict[str, None] = {}
    for _, _, term in vote_spans(text):
        seen.setdefault(term, None)
    return list(seen)


@dataclass
class FilterStats:
    items: int = 0
    candidates: int = 0
    # Items left as they were: an attachment's text is not on this machine.
    no_text: int = 0
    by_meeting: dict[str, int] = field(default_factory=dict)


class _TextNotHere(Exception):
    pass


def _attachments(db: Connection, meeting_id: int, section_no: str) -> list[dict]:
    """The item's attachments that have text: {"id", "text"} each. Raises
    ``_TextNotHere`` when an attachment's text is not on this machine."""
    out = []
    for (doc_id,) in db.execute(
        "SELECT d.id FROM document d"
        " WHERE d.meeting_id = ? AND d.kind = 'attachment' AND lower(d.section_no) = ?"
        " ORDER BY d.id",
        (meeting_id, section_no),
    ).fetchall():
        pages = text_store.pages_or_none(db, doc_id)
        if pages is None:
            raise _TextNotHere(doc_id)
        if pages:
            out.append({"id": doc_id, "text": "\n".join(pages)})
    return out


def run(db: Connection, meeting_ids: list[int] | None = None) -> FilterStats:
    """Mark the items of ``meeting_ids`` (the meetings just split) and any
    item not marked yet; with None, every item. An item whose attachment
    text is not on this machine is left as it is."""
    sql = (
        "SELECT ai.id, ai.meeting_id, ai.section_no, ai.text, ai.text_z, m.held_on"
        " FROM agenda_item ai JOIN meeting m ON m.id = ai.meeting_id"
        # Items imported from structured data already have their votes.
        " WHERE ai.source != 'api'"
    )
    params: tuple = ()
    if meeting_ids is not None:
        sql += " AND (ai.vote_terms IS NULL"
        if meeting_ids:
            sql += f" OR ai.meeting_id IN ({', '.join('?' * len(meeting_ids))})"
            params = tuple(meeting_ids)
        sql += ")"
    stats = FilterStats()
    items = db.execute(sql, params).fetchall()
    with Progress("filter", len(items), "agenda items") as progress:
        for item in items:
            terms = vote_terms(item_text.of(item))
            att_ids = []
            try:
                attachments = _attachments(db, item["meeting_id"], item["section_no"])
            except _TextNotHere:
                stats.no_text += 1
                progress.step()
                continue
            for att in attachments:
                found = vote_terms(att["text"] or "")
                if found:
                    att_ids.append(att["id"])
                    terms += [t for t in found if t not in terms]
            for att_id in att_ids:
                text_store.share(db, att_id)  # for step 3 on a machine without the raw files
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
            if stats.items % COMMIT_EVERY == 0:
                # Keep what is done if the run is stopped (a CI time limit):
                # a marked item is not read again by the next run.
                db.commit()
            progress.step()
    db.commit()
    return stats
