"""Find who sits on each municipal board (kunnanhallitus / kaupunginhallitus).

A one-off survey for docs/municipalities/. Boards are elected by the
council, so no election file lists them; most municipalities list the
members on a page of their website. For every municipality this reads the
front page and follows links about decision-makers (hallitus, styrelse,
luottamushenkilöt, päättäjät, toimielimet), up to a dozen pages, and looks
for the names of that municipality's councillors and substitutes
(docs/municipalities/councillors-2025.csv) on each. The page about the board
with the most of them wins. On it, the first councillor named on a line is
taken to be a member and any further ones on that line their personal
deputies; a line that says varajäsen / ersättare names deputies only.
Board members who are not councillors are not found this way, so
``found_members`` is compared with the usual board size.

Politely, through pipeline.http.PoliteClient (robots.txt respected, one
request a second per host). Writes docs/municipalities/boards-2025.csv
(one row per person found) and boards-survey.csv (one per municipality).

    uv run python scripts/scout_municipal_boards.py [--only 837,091] [--workers 16]
"""

from __future__ import annotations

import argparse
import contextlib
import csv
import html
import json
import re
import sys
import time
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from urllib.parse import urlsplit

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from scout_municipal_sources import DIR, Links, client, domains  # noqa: E402

from pipeline.http import RobotsDisallowed  # noqa: E402
from pipeline.people import fold  # noqa: E402

BOARD = re.compile(r"(kunnan|kaupungin)hallitu|(kommun|stads)styrelse", re.I)
FOLLOW = re.compile(
    r"hallitu|styrelse|luottamushenkil|förtroendevald|p[aä][aä]tt[aä]j|toimielim|organ"
    r"|p[aä][aä]t[oö]ksenteko|beslutsfattande|hallinto|f[oö]rvaltning",
    re.I,
)
DEPUTY = re.compile(r"varaj[aä]sen|varalla|ers[aä]ttare|henkil[oö]kohtai|personlig", re.I)
CHAIR = re.compile(r"puheenjohtaja|ordförande", re.I)
VICE = re.compile(r"varapuheenjohtaja|vice ordförande|(^|\s)[12]\.\s*vpj|vpj", re.I)


def page_text(raw: str) -> list[str]:
    raw = re.sub(r"(?is)<(script|style|nav|header|footer)\b.*?</\1>", " ", raw)
    raw = re.sub(r"(?i)<(br|/p|/li|/tr|/h\d|/div|/dt|/dd)\b[^>]*>", "\n", raw)
    raw = re.sub(r"(?i)</t[dh]>", " | ", raw)
    text = html.unescape(re.sub(r"<[^>]+>", " ", raw)).replace("\u00ad", "")
    return [" ".join(line.split()) for line in text.splitlines() if line.strip()]


class Names:
    """The councillors and substitutes of one municipality, findable in text."""

    def __init__(self, rows: list[dict]) -> None:
        self.rows = rows
        self.patterns = []
        for r in rows:
            first = r["given_names"].split()[0] if r["given_names"] else ""
            fam, giv = fold(r["family_name"]), fold(first)
            if not fam or not giv:
                continue
            pat = re.compile(rf"\b({giv} {fam}|{fam} {giv})\b")
            self.patterns.append((pat, r))

    def find(self, line: str) -> list[tuple[int, dict]]:
        folded = fold(line)
        hits = []
        for pat, r in self.patterns:
            m = pat.search(folded)
            if m:
                hits.append((m.start(), r))
        hits.sort(key=lambda h: h[0])
        # The same human under two rows (member and deputy lists) is rare; keep the first.
        seen, out = set(), []
        for pos, r in hits:
            key = (r["given_names"], r["family_name"])
            if key not in seen:
                seen.add(key)
                out.append((pos, r))
        return out


MEMBERS_HEADING = re.compile(r"^(varsinaiset )?j[aä]senet\b|^ledam[oö]ter\b|^j[aä]sen$", re.I)


def read_board(lines: list[str], names: Names) -> list[dict]:
    """Members and deputies named on a board page. A short line with no names
    that says varajäsenet / ersättare starts a list of deputies, one that says
    jäsenet / ledamöter a list of members; in a table row (or a line naming
    two councillors) the first is the member and the rest their deputies."""
    out = []
    deputies_section = False
    label = ""  # a chair's title on the line before their name
    for line in lines:
        hits = names.find(line)
        if not hits:
            if len(line) < 40 and DEPUTY.search(line):
                deputies_section = True
            elif len(line) < 40 and MEMBERS_HEADING.search(line):
                deputies_section = False
            label = line if len(line) < 40 and CHAIR.search(line) else ""
            continue
        line = f"{label} {line}" if label else line
        label = ""
        # 'Matti Virtanen, varajäsen Liisa Korhonen' with only one of them a
        # councillor: the word's place says which one it is.
        word = DEPUTY.search(fold(line))
        deputy_line = len(hits) == 1 and (
            (word is not None and word.start() < hits[0][0]) or (word is None and deputies_section)
        )
        for i, (_, r) in enumerate(hits):
            role = "deputy" if deputy_line or i > 0 else "member"
            if role == "member" and VICE.search(line):
                role = "vice_chair"
            elif role == "member" and CHAIR.search(line):
                role = "chair"
            out.append({"role": role, "person": r, "member_of": hits[0][1] if i > 0 else None})
    return out


def survey(row: dict, councillors: list[dict], max_pages: int = 12) -> tuple[dict, list[dict]]:
    names = Names(councillors)
    summary = {
        "code": row["code"],
        "name_fi": row["name_fi"],
        "board_page": "",
        "found_members": 0,
        "found_deputies": 0,
        "parties": "",
        "error": "",
    }
    best: tuple[int, str, list[dict]] = (0, "", [])
    with client() as c:
        home = None
        for host in domains(row["name_fi"], row["name_sv"], row["code"]):
            try:
                resp = c.get(f"https://{host}/")
                home = str(resp.url)
                break
            except RobotsDisallowed as e:
                summary["error"] = f"website robots.txt: {e.rule}"
                return summary, []
            except (httpx.HTTPError, ValueError):
                continue
        if home is None:
            summary["error"] = "website not found"
            return summary, []
        site = urlsplit(home).netloc.removeprefix("www.")
        queue: list[tuple[int, str]] = []
        seen: set[str] = set()
        pages = 0

        def add_links(resp_text: str, base: str) -> None:
            p = Links()
            with contextlib.suppress(Exception):  # a broken page still gives its links
                p.feed(resp_text)
            from urllib.parse import urljoin

            for h, t in p.links:
                url = urljoin(base, h).split("#")[0]
                if urlsplit(url).netloc.removeprefix("www.") != site or url in seen:
                    continue
                if re.search(r"\.(pdf|docx?|xlsx?|jpg|png)$", url, re.I):
                    continue
                if BOARD.search(t) or BOARD.search(url):
                    queue.append((0, url))
                elif FOLLOW.search(t) or FOLLOW.search(url):
                    queue.append((1, url))

        add_links(resp.text, home)
        deadline = time.monotonic() + 150
        while queue and pages < max_pages and time.monotonic() < deadline:
            queue.sort(key=lambda q: q[0])
            _, url = queue.pop(0)
            if url in seen:
                continue
            seen.add(url)
            try:
                resp = c.get(url)
            except (RobotsDisallowed, httpx.HTTPError, ValueError):
                continue
            if "html" not in resp.headers.get("content-type", "html"):
                continue
            pages += 1
            add_links(resp.text, str(resp.url))
            lines = page_text(resp.text)
            title = " ".join(lines[:5]) + " " + url
            if not BOARD.search(title) and not any(BOARD.search(x) for x in lines[:40]):
                continue
            found = read_board(lines, names)
            members = sum(1 for f in found if f["role"] != "deputy")
            # A board has 7 to 15 members; a page naming dozens is the council.
            if 5 <= members <= 17 and members > best[0]:
                best = (members, str(resp.url), found)
    members, url, found = best
    rows = []
    parties: dict[str, int] = defaultdict(int)
    for f in found:
        r = f["person"]
        if f["role"] != "deputy":
            parties[r["party"] or r["list_abbreviation"]] += 1
        rows.append(
            {
                "municipality_code": row["code"],
                "municipality_fi": row["name_fi"],
                "body": "hallitus",
                "role": f["role"],
                "uuid": r["uuid"],
                "given_names": r["given_names"],
                "family_name": r["family_name"],
                "party": r["party"],
                "list_abbreviation": r["list_abbreviation"],
                "deputy_for": f["member_of"]["uuid"] if f["member_of"] else "",
                "source_url": url,
            }
        )
    summary.update(
        board_page=url,
        found_members=members,
        found_deputies=sum(1 for f in found if f["role"] == "deputy"),
        parties=" ".join(f"{p}:{n}" for p, n in sorted(parties.items(), key=lambda kv: -kv[1])),
        error=summary["error"] or ("" if url else "no board page with councillors found"),
    )
    return summary, rows


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", help="municipality codes, comma-separated")
    ap.add_argument("--workers", type=int, default=16)
    args = ap.parse_args()
    councils = list(csv.DictReader((DIR / "councils-2025.csv").open()))
    if args.only:
        keep = set(args.only.split(","))
        councils = [r for r in councils if r["code"] in keep]
    by_code: dict[str, list[dict]] = defaultdict(list)
    for r in csv.DictReader((DIR / "councillors-2025.csv").open()):
        by_code[r["municipality_code"]].append(r)
    # Results go to a JSON-lines file as they come, so a run that stops can resume.
    partial = DIR / ("boards-survey.jsonl" if not args.only else "boards-survey-partial.jsonl")
    done: dict[str, tuple[dict, list[dict]]] = {}
    if partial.exists():
        for line in partial.read_text().splitlines():
            s, rows = json.loads(line)
            done[s["code"]] = (s, rows)
    todo = [r for r in councils if r["code"] not in done]
    with ThreadPoolExecutor(args.workers) as pool, partial.open("a") as log:
        futures = [pool.submit(survey, r, by_code[r["code"]]) for r in todo]
        for fut in as_completed(futures):
            s, rows = fut.result()
            print(
                f"{s['code']} {s['name_fi']:<20} {s['found_members']:>3} {s['found_deputies']:>3} "
                f"{s['parties']:<40} {s['error']}",
                flush=True,
            )
            log.write(json.dumps([s, rows], ensure_ascii=False) + "\n")
            log.flush()
            done[s["code"]] = (s, rows)
    summaries = [done[r["code"]][0] for r in councils if r["code"] in done]
    people = [p for r in councils if r["code"] in done for p in done[r["code"]][1]]
    suffix = "" if not args.only else "-partial"
    for name, data in (
        (f"boards-survey{suffix}.csv", summaries),
        (f"boards-2025{suffix}.csv", people),
    ):
        if not data:
            continue
        with (DIR / name).open("w", newline="") as fh:
            w = csv.DictWriter(fh, fieldnames=list(data[0]), lineterminator="\n")
            w.writeheader()
            w.writerows(data)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
