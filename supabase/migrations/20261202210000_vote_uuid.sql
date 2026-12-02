-- Every vote gets a public id, its permanent address on the site
-- (/aanestykset/<uuid>/). It is the uuid5 of the source's own id
-- (eduskunta:55560) or of the meeting's address, the § and the vote's number
-- (pipeline/votes.py, vote_uuid), set once and never changed, so links keep
-- working whatever the site's other addresses become. The pipeline fills it
-- in for the votes already stored the next time it opens the database. Same
-- column as the SQLite schema in pipeline/raw_store.py.
ALTER TABLE vote ADD COLUMN uuid text;
CREATE UNIQUE INDEX vote_uuid ON vote (uuid);
