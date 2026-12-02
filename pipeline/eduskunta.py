"""Import Finnish Parliament plenary votes from the open data API.

Eduskunta publishes every plenary vote as structured data at
https://avoindata.eduskunta.fi, so no documents are read and no LLM is
needed: the votes go straight into ``vote`` and ``ballot``.

Tables used (``/api/v1/tables/<name>/rows?columnName=&columnValue=&perPage=&page=``):

- ``SaliDBAanestys``: one row per vote and language. ``KieliId`` 1 is
  Finnish, 2 Swedish; the two rows of one vote share
  (IstuntoVPVuosi, IstuntoNumero, AanestysNumero) but have different
  ``AanestysId``. Counts are in ``AanestysTulosJaa/Ei/Tyhjia/Poissa/Yhteensa``.
- ``SaliDBAanestysEdustaja``: one row per member and vote, keyed by the
  Finnish ``AanestysId``. ``EdustajaAanestys`` is 'Jaa', 'Ei', 'Tyhjää' or
  'Poissa'. The primary key is ``EdustajaId``.

Paging is not stable. The API pages without a fixed order, and for recent
votes (2026) page 1 can repeat rows of page 0 and leave out others: one vote
of 199 members came back as 100 + 99 rows of which 26 were repeats, so 26
members were never seen. Importing that as is gave every recent vote wrong
ballot counts and duplicate names. ``member_rows`` therefore collects rows
by ``EdustajaId`` over several passes with different page sizes until it
holds as many members as the vote's stated total.

Every value comes back as a string, many padded with trailing spaces
("134       "). ``IstuntoPvm`` is midnight local time written as UTC
("2022-12-19 22:00:00" for the 20 December session), so the session date is
taken from the start times instead.

Mapping to the shared schema:

- organisation ``eduskunta`` / body ``Täysistunto`` (plenary session);
- meeting: one per plenary session, linked to its minutes (PTK n/yyyy vp);
- agenda_item: one per agenda point (asiakohta) that had a vote,
  ``source = 'api'``;
- vote: one per Finnish ``SaliDBAanestys`` row, ``extracted_by = 'source'``,
  ``external_id = 'eduskunta:<AanestysId>'``;
- ballot: one per member.

The raw API rows of each vote (Finnish and Swedish vote row plus all member
rows) are kept in the raw store as one JSON file, document kind
``vote_data``, so every published vote can be traced and re-imported offline.
"""

from __future__ import annotations

import datetime as dt
import json
import logging
from collections.abc import Iterator
from dataclasses import dataclass, field
from urllib.parse import urlencode

from .adapters.base import DocumentRef, FetchedDocument, Meeting, Source
from .http import PoliteClient
from .item_text import columns as text_columns
from .raw_store import Index, LocalRawStore
from .votes import Ballot, Vote, normalise_choice, save_vote

log = logging.getLogger(__name__)

WEB = "https://www.eduskunta.fi"
PER_PAGE = 100  # the API refuses larger pages
# Passes over a vote's member rows before giving up on a complete set (see
# ``EduskuntaImporter.member_rows``).
MEMBER_PASSES = 6
FINNISH, SWEDISH = "1", "2"


def _s(value) -> str | None:
    """API string, stripped; empty -> None."""
    if value is None:
        return None
    text = str(value).strip()
    return text or None


def _int(value) -> int | None:
    text = _s(value)
    try:
        return int(text) if text is not None else None
    except ValueError:
        return None


def rows(payload: dict) -> list[dict]:
    cols = payload.get("columnNames") or []
    return [dict(zip(cols, r, strict=False)) for r in payload.get("rowData") or []]


def session_date(row: dict) -> dt.date | None:
    """The session's date in Finnish time (see the module docstring)."""
    for key in ("IstuntoIlmoitettuAlkuaika", "IstuntoAlkuaika", "AanestysAlkuaika"):
        text = _s(row.get(key))
        if text:
            try:
                return dt.date.fromisoformat(text[:10])
            except ValueError:
                continue
    text = _s(row.get("IstuntoPvm"))
    if not text:
        return None
    # Midnight Helsinki time stored as UTC: 22:00 or 21:00 the day before.
    stamp = dt.datetime.fromisoformat(text[:19])
    return (stamp + dt.timedelta(hours=3)).date()


def _key(row: dict) -> tuple[str | None, str | None, str | None]:
    return (
        _s(row.get("IstuntoVPVuosi")),
        _s(row.get("IstuntoNumero")),
        _s(row.get("AanestysNumero")),
    )


def _order(row: dict) -> tuple:
    return (
        session_date(row) or dt.date.min,
        _int(row.get("IstuntoNumero")) or 0,
        _int(row.get("AanestysNumero")) or 0,
    )


def section_no(row: dict) -> str:
    """Agenda point number: '3.2' for a sub-point, '3', else the order number."""
    for key in ("AliKohtaTunniste", "KohtaTunniste", "KohtaJarjestys"):
        text = _s(row.get(key))
        if text:
            return text.lower()
    return "0"


def item_text(row: dict) -> str:
    """Readable text for the agenda item, from the vote row's headings."""
    parts = [
        _s(row.get("PaaKohtaOtsikko")),
        _s(row.get("PaaKohtaHuomautus")),
        _s(row.get("KohtaOtsikko")),
        _s(row.get("KohtaHuomautus")),
        _s(row.get("KohtaKasittelyOtsikko")),
    ]
    asia = _s(row.get("AanestysValtiopaivaasia"))
    if asia and asia.strip(" /vp") and asia != "/ vp":
        parts.append(f"Asia: {asia}")
    lines: list[str] = []
    for p in parts:
        if p and p not in lines:
            lines.append(p)
    return "\n".join(lines) or (_s(row.get("AanestysOtsikko")) or "")


def minutes_url(row: dict) -> str:
    path = _s(row.get("AanestysPoytakirjaUrl"))
    if path and path.startswith("/"):
        return WEB + path
    year, number = _s(row.get("IstuntoVPVuosi")), _s(row.get("IstuntoNumero"))
    return f"{WEB}/valtiopaivaasiakirjat/PTK+{number}/{year}"


def build_vote(row: dict, members: list[dict]) -> Vote:
    question = _s(row.get("AanestysOtsikko")) or _s(row.get("KohtaOtsikko")) or "Äänestys"
    extra = _s(row.get("AanestysLisaOtsikko"))
    if extra:
        question = f"{question} ({extra})"
    ballots: list[Ballot] = []
    for m in members:
        first, last = _s(m.get("EdustajaEtunimi")) or "", _s(m.get("EdustajaSukunimi")) or ""
        raw_choice = _s(m.get("EdustajaAanestys"))
        choice = normalise_choice(raw_choice)
        if choice is None:
            log.warning("Unknown choice %r in vote %s", raw_choice, row.get("AanestysId"))
            choice = raw_choice or ""
        ballots.append(
            Ballot(
                name=f"{first} {last}".strip(),
                choice=choice,
                party=_s(m.get("EdustajaRyhmaLyhenne")),
                person_external_id=_s(m.get("EdustajaHenkiloNumero")),
            )
        )
    path = _s(row.get("Url"))
    return Vote(
        seq=_int(row.get("AanestysNumero")) or 0,
        question=question,
        stated_yes=_int(row.get("AanestysTulosJaa")),
        stated_no=_int(row.get("AanestysTulosEi")),
        stated_blank=_int(row.get("AanestysTulosTyhjia")),
        stated_absent=_int(row.get("AanestysTulosPoissa")),
        stated_total=_int(row.get("AanestysTulosYhteensa")),
        ballots=ballots,
        source_url=WEB + path if path and path.startswith("/") else None,
        external_id=f"eduskunta:{_s(row.get('AanestysId'))}",
    )


@dataclass
class ImportStats:
    votes: int = 0
    skipped: int = 0
    needs_review: int = 0
    rejected: int = 0
    meetings: set = field(default_factory=set)
    failed: int = 0


class EduskuntaImporter:
    platform = "eduskunta"

    def __init__(self, client: PoliteClient, per_page: int = PER_PAGE) -> None:
        self.client = client
        self.per_page = per_page

    def api_url(
        self,
        source: Source,
        table: str,
        column: str,
        value: str,
        page: int = 0,
        per_page: int | None = None,
    ) -> str:
        query = urlencode(
            {
                "columnName": column,
                "columnValue": value,
                "perPage": per_page or self.per_page,
                "page": page,
            }
        )
        return f"{source.base_url.rstrip('/')}/api/v1/tables/{table}/rows?{query}"

    def table_rows(
        self, source: Source, table: str, column: str, value: str, per_page: int | None = None
    ) -> Iterator[dict]:
        page = 0
        while True:
            url = self.api_url(source, table, column, value, page, per_page)
            payload = self.client.get(url).json()
            yield from rows(payload)
            if not payload.get("hasMore"):
                return
            page += 1

    def member_rows(self, source: Source, aanestys_id: str, expected: int | None) -> list[dict]:
        """Every member row of one vote, once each, in ``EdustajaId`` order.

        One pass over the pages can repeat some rows and miss others (module
        docstring), so rows are keyed by ``EdustajaId`` and further passes,
        each with a different page size so that the page boundaries move, add
        the rows the earlier ones missed. Stops when ``expected`` rows (the
        vote's ``AanestysTulosYhteensa``) are held, when ``expected`` is
        unknown after one pass, after two passes in a row add no row, or
        after ``MEMBER_PASSES`` passes; ``check`` then flags a vote that is
        still short. Some votes are short in the open data itself (vote
        49119, December 2026: 199 members stated, 198 rows under every page
        size, one absent member missing), so paging longer would not help.
        """
        p = self.per_page
        sizes = list(dict.fromkeys(max(1, n) for n in (p, p - 1, p // 2, p - 3, p // 3, p - 7)))
        seen: dict[str, dict] = {}
        stalled = 0  # passes in a row that added no row
        for attempt in range(MEMBER_PASSES):
            before = len(seen)
            per_page = sizes[attempt % len(sizes)]
            for row in self.table_rows(
                source, "SaliDBAanestysEdustaja", "AanestysId", aanestys_id, per_page=per_page
            ):
                key = _s(row.get("EdustajaId")) or _s(row.get("EdustajaHenkiloNumero"))
                seen.setdefault(key or f"row{len(seen)}", row)
            if expected is None or len(seen) >= expected:
                break
            stalled = stalled + 1 if attempt and len(seen) == before else 0
            if stalled >= 2:
                break
            log.debug(
                "Vote %s: %d of %d member rows after pass %d, paging again",
                aanestys_id, len(seen), expected, attempt + 1,
            )  # fmt: skip
        if expected is not None and len(seen) < expected:
            log.warning(
                "Vote %s: the open data has %d member rows for %d members (%d passes);"
                " stored marked for review",
                aanestys_id, len(seen), expected, attempt + 1,
            )  # fmt: skip
        return sorted(seen.values(), key=lambda r: _int(r.get("EdustajaId")) or 0)

    def list_votes(
        self, source: Source, today: dt.date | None = None
    ) -> list[tuple[dict, dict | None]]:
        """(Finnish row, Swedish row or None) for every vote since ``source.since``,
        oldest first."""
        today = today or dt.date.today()
        first_year = source.since.year if source.since else 1996
        out: list[tuple[dict, dict | None]] = []
        for year in range(first_year, today.year + 1):
            fi: dict[tuple, dict] = {}
            sv: dict[tuple, dict] = {}
            for row in self.table_rows(source, "SaliDBAanestys", "IstuntoVPVuosi", str(year)):
                lang = _s(row.get("KieliId"))
                (fi if lang == FINNISH else sv if lang == SWEDISH else {})[_key(row)] = row
            for key, row in fi.items():
                held_on = session_date(row)
                if source.since and held_on and held_on < source.since:
                    continue
                out.append((row, sv.get(key)))
        out.sort(key=lambda pair: _order(pair[0]))
        return out

    def import_source(
        self,
        source_id: str,
        source: Source,
        store: LocalRawStore,
        index: Index,
        *,
        refresh: bool = False,
        limit: int | None = None,
        today: dt.date | None = None,
    ) -> dict:
        stats = ImportStats()
        run_id = index.start_run(source_id)
        body_id = index.body_id(source)
        db = index.db
        error: str | None = None
        try:
            votes = self.list_votes(source, today)
            log.info("%s: %d votes listed", source_id, len(votes))
            for row, row_sv in votes:
                if limit is not None and stats.votes >= limit:
                    break
                external_id = f"eduskunta:{_s(row.get('AanestysId'))}"
                # A vote that failed its check is fetched again: until this
                # importer handled the API's unstable paging, every recent
                # vote was stored with members missing (module docstring).
                if (
                    not refresh
                    and db.execute(
                        "SELECT 1 FROM vote WHERE external_id = ? AND status <> 'needs_review'",
                        (external_id,),
                    ).fetchone()
                ):
                    stats.skipped += 1
                    continue
                try:
                    self._import_vote(source, body_id, row, row_sv, store, index, stats)
                except Exception as exc:  # keep going; retried next run
                    db.rollback()
                    stats.failed += 1
                    log.exception("Failed: vote %s", external_id)
                    error = f"{external_id}: {exc!r}"
        except Exception as exc:
            error = repr(exc)
            raise
        finally:
            index.finish_run(
                run_id,
                fetched=stats.votes,
                parsed=len(stats.meetings),
                failed=stats.failed,
                error=error,
            )
        return {
            "votes": stats.votes,
            "skipped": stats.skipped,
            "meetings": len(stats.meetings),
            "needs_review": stats.needs_review,
            "rejected": stats.rejected,
            "failed": stats.failed,
        }

    def _import_vote(
        self,
        source: Source,
        body_id: int,
        row: dict,
        row_sv: dict | None,
        store: LocalRawStore,
        index: Index,
        stats: ImportStats,
    ) -> None:
        db = index.db
        aanestys_id = _s(row.get("AanestysId")) or ""
        members = self.member_rows(source, aanestys_id, _int(row.get("AanestysTulosYhteensa")))
        held_on = session_date(row)
        if held_on is None:
            raise ValueError(f"no session date for vote {aanestys_id}")

        meeting = Meeting(
            source=source,
            held_on=held_on,
            source_url=minutes_url(row),
            status="minutes",
            title=_s(row.get("AanestysPoytakirja")) or "",
        )
        mrow = index.upsert_meeting(body_id, meeting)
        meeting_id = mrow["id"]

        raw = {"vote": row, "vote_sv": row_sv, "ballots": members}
        content = json.dumps(raw, ensure_ascii=False, sort_keys=True, indent=1).encode()
        api_url = self.api_url(source, "SaliDBAanestysEdustaja", "AanestysId", aanestys_id)
        doc = FetchedDocument(
            ref=DocumentRef(
                kind="vote_data",
                source_url=api_url,
                title=f"Äänestys {_s(row.get('AanestysNumero'))}, {meeting.title}".strip(", "),
                section_no=section_no(row),
            ),
            content=content,
            content_type="application/json",
        )
        key, sha, _ = store.put(source.org, content, "json")
        index.add_document(meeting_id, doc, key, sha, structured=True)
        document_id = index.document_id(meeting_id, api_url, sha)

        now = dt.datetime.now(dt.UTC).isoformat(timespec="seconds")
        no = section_no(row)
        title = _s(row.get("KohtaOtsikko")) or _s(row.get("PaaKohtaOtsikko")) or ""
        item_id = db.execute(
            "INSERT INTO agenda_item (meeting_id, section_no, title, text, text_z, document_id,"
            " source, vote_candidate, vote_terms, vote_attachment_ids, updated_at)"
            " VALUES (?, ?, ?, ?, ?, ?, 'api', 0, '[]', '[]', ?)"
            " ON CONFLICT(meeting_id, section_no) DO UPDATE SET title=excluded.title,"
            " text=excluded.text, text_z=excluded.text_z, document_id=excluded.document_id,"
            " source='api', updated_at=excluded.updated_at RETURNING id",
            (meeting_id, no, title, *text_columns(item_text(row)), document_id, now),
        ).fetchone()[0]

        vote = build_vote(row, members)
        status = None
        if _s(row.get("AanestysMitatoity")) not in (None, "0"):
            status = "rejected"  # the vote was annulled in the session
        _, status = save_vote(db, item_id, vote, extracted_by="source", status=status)
        index.mark_collected(meeting_id, "minutes")
        db.commit()
        stats.votes += 1
        stats.meetings.add(meeting_id)
        stats.needs_review += status == "needs_review"
        stats.rejected += status == "rejected"
