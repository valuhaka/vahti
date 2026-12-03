-- Each downloaded file's size in bytes, for the About page's charts of how
-- much data Vahti holds (site/src/inventory.ts). The site build runs where
-- the raw files are not, so the size goes in the database. The pipeline
-- writes it when it stores a file, and `just process sizes` (also part of
-- `just process`) fills it in for the files stored before this, from the raw
-- files on the machine that has them. NULL = not known yet. Same column as
-- the SQLite schema in pipeline/raw_store.py.
ALTER TABLE document ADD COLUMN bytes bigint;
