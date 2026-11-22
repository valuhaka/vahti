Fixtures for the Eduskunta open data API (avoindata.eduskunta.fi).

- `aanestys_2022_p0.json`: `SaliDBAanestys` rows 50000 (Swedish) and 50001
  (Finnish), copied from the live API in November 2026, including the padded
  values and the UTC-shifted `IstuntoPvm`.
- `aanestys_2022_p1.json`: made-up votes 60001–60003 in a later session, in the
  same shape, to test blank votes, a stated count that differs from the
  ballots, and an annulled vote (`AanestysMitatoity = 1`).
- `aanestys_2023_p0.json`: an empty year.
- `member_9001.xml`: a made-up `MemberOfParliament` XmlDataFi document for
  member 9001, in the element names the importer reads (pipeline/people.py).
- `edustaja.json`: member rows for the made-up votes. The test generates the
  199 member rows of vote 50001 from its stated counts.
