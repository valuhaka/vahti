-- Two indexes that no query needs (see docs/storage.md).
--
-- ballot_vote is ballot(vote_id), the leading column of the UNIQUE
-- (vote_id, name) index, which serves every lookup by vote_id as well. It
-- costs about 4% of the ballot table and slows every ballot write.
--
-- document_url is document(source_url). Every lookup by URL also gives
-- meeting_id (pipeline/raw_store.py, split_items.py), which the UNIQUE
-- (meeting_id, source_url, sha256) index covers; the LIKE '%...' searches in
-- explain.py and gym.py cannot use a b-tree anyway. Same change as the
-- SQLite schema in pipeline/raw_store.py.
DROP INDEX IF EXISTS ballot_vote;
DROP INDEX IF EXISTS document_url;
