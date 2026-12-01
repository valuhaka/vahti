# Municipal councils: scouting, December 2026

What it would take to add Finland's municipal councils (kunnanvaltuustot)
and boards (kunnanhallitukset) to Vahti: who sits on them, which meetings
to collect, and where each municipality publishes its minutes. Nothing here
is collected or imported yet; every file is made by a script that can be
run again (`just scout`, or one step: `just scout councillors`).

## In short

- **Councillors are ready.** All 8,586 councillors elected on 13 April 2025
  in the 292 mainland municipalities, and their 7,731 substitutes, with
  their party or local list and a Vahti uuid each
  ([councillors-2025.csv](councillors-2025.csv)). 1,486 of them already
  have a page on havain.org (county councillors and MPs) and keep that uuid.
- **Boards are partly known.** Boards are elected by the councils, so no
  election file lists them. Their websites named the members of 150 boards
  (1,483 members and 889 deputies, [boards-2025.csv](boards-2025.csv)),
  117 of them with a plausible 7 to 15 members; the other 142 municipalities
  have no board page that names their councillors. Collecting the boards' minutes
  fills in the rest, as for the counties: the attendance list of every
  meeting names the members.
- **Two meeting types again, as for the counties:** the council (valtuusto,
  about 10 meetings a year) and the board (hallitus, 20 to 45 a year, where
  most of the contested votes are). Committees (lautakunnat) can wait.
- **150 municipalities, with 47% of the voters, can be collected today**
  with the existing Dynasty and CloudNC adapters, robots.txt allowing it.
  Their draft source rows are in [sources-draft.yaml](sources-draft.yaml),
  and ten picked at random listed their meetings with the existing
  adapters. Helsinki (12% of voters) has an open API and needs a small
  importer of its own, which makes 59%. Most of the rest is on Tweb, whose
  hosts refuse cloud addresses and often disallow crawlers.

## Files

| File | One row per | Made by |
|---|---|---|
| [councils-2025.csv](councils-2025.csv) | municipality: code, slug, names, county, city or not, language, electorate, council size, seats by party | `just scout councillors` |
| [councillors-2025.csv](councillors-2025.csv) | elected councillor (`role` member) or substitute (`deputy`), with uuid, party and list | `just scout councillors` |
| [sources-survey.csv](sources-survey.csv) | municipality: website, meeting platform, platform URL, robots.txt for VahtiBot | `just scout sources` |
| [sources-manual.csv](sources-manual.csv) | municipality the crawl could not place, looked up by hand | by hand |
| [bodies.csv](bodies.csv) | body (toimielin) listed on a Dynasty or CloudNC site, sorted into kinds | `just scout bodies` |
| [sources-draft.yaml](sources-draft.yaml) | council and board, as `pipeline/config/sources.yaml` rows (`enabled: false`) | `just scout bodies` |
| [boards-2025.csv](boards-2025.csv) | board member or deputy found on a municipal website | `just scout boards` |
| [boards-survey.csv](boards-survey.csv) | municipality: the board page found and how many members it named | `just scout boards` |

Åland's 16 municipalities are not here: they hold their own elections (last
in October 2023) and are not in the Ministry of Justice's files.

## Councillors and their ids

The source is the Ministry of Justice's result service for the municipal
elections of 13 April 2025 (tulospalvelu.vaalit.fi/KV-2025), the same
fixed-width files `pipeline/elections.py` reads for the county elections,
read by `pipeline/kuntavaalit.py`: the candidate file (who was elected or is
a substitute, `varalla`), the party file (the full names of local lists) and
the area file (council sizes, language, electorate). The councils took
office on 1 June 2025.

| Party | Seats | | Party | Seats |
|---|---:|---|---|---:|
| Keskusta (kesk) | 2,623 | | RKP (r) | 452 |
| SDP (sd) | 1,699 | | Vihreät (vihr) | 418 |
| Kokoomus (kok) | 1,592 | | KD (kd) | 299 |
| Perussuomalaiset (ps) | 651 | | Local lists and others | 278 |
| Vasemmistoliitto (vas) | 536 | | Liike Nyt, Sininen tulevaisuus | 38 |

`party` is the slug from `pipeline/config/parties.yaml`; a local list
(valitsijayhdistys or yhteislista) has no slug, only `list_abbreviation`
and `list_name`. Councils range from 13 seats to Helsinki's 85 (median 27).

Each row's `uuid` follows `pipeline/people.py`: the uuid5 of the identity
`kuntavaalit-2025:<municipality code>:<candidate number>`, unless Vahti
already has the person (`reused_from`):

- **county**: the county elections were held the same day, so a municipal
  candidate and a county candidate with the same given names, family name,
  sex, age and home municipality are one person (4,741 municipal
  councillors and substitutes also stood for their county council). When
  that person is on havain.org (made from the county election, or from
  ballots in that county under the same name and party) the row takes
  their uuid; an elected county councillor not there yet takes the uuid
  `just people aluevaalit` will give them. 1,329 rows.
- **eduskunta**: a candidate who is a sitting MP (the file says so), or who
  matched a county councillor the county import folded into an MP, takes
  the MP's uuid when exactly one MP on havain.org has that name and party.
  157 rows; 10 of the 164 sitting MPs elected to a council were not matched
  (a different form of the name) and have new ids.

The rest, 14,831 rows, are new uuids. Existing people come from
havain.org's open data dump (`/data/vahti.sqlite.gz`), so the script needs
no database.

## Boards (kunnanhallitus)

A board has 7 to 15 members and a personal deputy for each, elected by the
council for two years at a time (the first half of this term runs to
mid-2027). Members are usually councillors but need not be.

`just scout boards` reads each municipality's website, follows links about
decision-makers, and on the page about the board looks for the names of that
municipality's councillors and substitutes: the first name on a line is a
member (with `chair` or `vice_chair` when the line or the one above says
so), further names on the line or names under a "varajäsenet" heading are
deputies (`deputy_for` names their member when the page pairs them).

Of the 292 municipalities, 150 have a board page naming councillors: 117
with 7 to 15 members (a full board), 18 with 5 or 6 (members who are not
councillors, or names written another way, are missed) and 15 with more
than 15 (usually a page that lists deputies without saying so, or the
council's presidium too). 134 have no such page (the members are only in a
PDF, or on the platform), 7 websites did not answer the cloud, and Luoto's
robots.txt disallows every crawler.

So these are a start, not a roster. The better source is the minutes: like
the county boards, every board meeting's minutes list who attended and as
whose deputy, and `just people update` already turns ballots and attendance
into seats. Once boards are collected, their membership follows from the
meetings, with the election file supplying each person's party.

## What to gather: meeting types

As for the counties (aluevaltuusto and aluehallitus), two kinds of meeting:

| Body | Meetings | Votes | Notes |
|---|---|---|---|
| Council (valtuusto, fullmäktige) | about 10 a year (9 to 18 since June 2025 in the sample below) | budget, plans, appointments; named votes in most meetings with a contested item | elected; every councillor in `councillors-2025.csv` |
| Board (hallitus, styrelse) | 20 to 45 a year (25 to 44 since June 2025 in the sample) | more frequent, smaller votes (7 to 15 voters) | prepares and executes council decisions |
| Committees (lautakunnat, nämnder) | monthly | votes rare | 3 per municipality is the median on Dynasty and CloudNC sites (tekninen, sivistys, hyvinvointi, ympäristö...); [bodies.csv](bodies.csv) lists them |
| Sections (jaostot), advisory councils (vanhus-, vammais-, nuorisovaltuusto), election boards, audit committee, municipal enterprise boards | | no or few votes | not worth collecting |
| Officials' decisions (viranhaltijapäätökset) | daily | none | not votes |

On the Dynasty and CloudNC sites surveyed, 145 municipalities list 1,738
bodies: 155 councils, 145 boards, 594 committees, 199 sections, 139 audit
committees, 134 election boards, 202 advisory councils and 170 others
(enterprise boards, working groups). The site's body names are what
`sources-draft.yaml` uses (`Kunnanvaltuusto`, `Kaupunginhallitus`,
`Valtuusto`...).

Collecting boards as well as councils roughly triples the municipal meeting
count assumed in [docs/storage.md](../storage.md) (10 council meetings a
year): about 10 + 30 meetings a year per municipality.

## Where each municipality publishes

`just scout sources` finds each municipality's website (`<name>.fi`, a few
by hand), reads the front page and up to eight pages about decision-making,
and records every link to a meeting platform. Then it reads robots.txt on
the platform host and tests the paths the collector would fetch. Fourteen
municipalities the crawl could not place were looked up by web search
([sources-manual.csv](sources-manual.csv)).

| Platform | Municipalities | Share of voters | robots.txt for VahtiBot | Adapter |
|---|---:|---:|---|---|
| Dynasty 10 (`*.oncloudos.com`, or the municipality's own host) | 158 | 39% | 125 have none, 5 allow; 28 hosts refused this cloud's address | `dynasty.py` |
| CloudNC (`<name>.cloudnc.fi`) | 25 | 15% | 20 allow (only RSS is disallowed); 5 refused this cloud's address | `cloudnc.py` |
| Tweb (Triplan; `*.tweb.fi`, `*.triplancloud.fi` or own host) | 86 | 26% | 15 disallow every crawler (Oulu, Seinäjoki, Hyvinkää, Riihimäki...), 3 have none (Vantaa, Alajärvi, Isojoki); 68 hosts refused this cloud's address | `tweb.py`, unverified |
| Helsinki's Ahjo (paatokset.hel.fi, open API) | 1 | 12% | allowed | none; an API importer like Eduskunta's |
| M-Files | 2 | 2% | Lappeenranta allows, Imatra disallows | none |
| PDFs on the municipality's own site (Turku's ah.turku.fi, Kotka's archive, small municipalities) | 16 | 5% | mostly not checked; Turku's host refused this cloud's address | none, one per site |
| Not found (Luoto's website disallows all crawlers; Perho, Pieksämäki, Tervo) | 4 | 0.5% | | |

"Refused this cloud's address" is the same thing the county Tweb sites do
(docs/plan.md, cloud dry-run of 23 November 2026): the host resets the TLS
connection from cloud addresses, so its robots.txt could not be read from
here. Run `just scout sources --recheck` from a Finnish home or office
network to fill those in.

Grouped by what it takes:

| | Municipalities | Share of voters |
|---|---:|---:|
| Collectable now: Dynasty or CloudNC, robots.txt allows | 150 | 47% |
| Helsinki: open API, needs an importer | 1 | 12% |
| Dynasty or CloudNC, robots.txt not yet read (host refused the cloud) | 33 | 7% |
| Tweb, robots.txt allows (3) or not yet read (68); adapter unverified | 71 | 18% |
| robots.txt disallows (15 Tweb, Imatra's M-Files) | 16 | 9% |
| A new adapter per site (Lappeenranta's M-Files, own-site PDFs) | 17 | 7% |
| Not found | 4 | 0.5% |

The largest cities: Helsinki (Ahjo API), Espoo (Dynasty), Tampere and
Jyväskylä (CloudNC), Vantaa (Tweb, no robots.txt), Oulu (Tweb, disallowed),
Turku (its own archive), Kuopio, Lahti, Kouvola, Joensuu and Salo (Dynasty),
Pori and Rovaniemi (CloudNC, not reached from here).

## Suggested next steps

1. Import the councillors into the database (`membership` rows with source
   `election` for each municipality's council, as `pipeline/elections.py`
   does for the counties), so the vote extractor has every name.
2. Pick a pilot from `sources-draft.yaml`, for example the 20 largest
   municipalities that are collectable now, copy their rows into
   `pipeline/config/sources.yaml`, and check the size estimate in
   docs/storage.md against real meetings before going wider.
3. Run `just scout sources --recheck` from a Finnish network for the 101
   hosts that refused the cloud, and save real Tweb pages into
   `tests/fixtures/tweb/` (the same open item as the county Tweb sites).
4. Write a Helsinki importer for the Ahjo open API.
