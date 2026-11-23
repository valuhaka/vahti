-- Parliamentary group names in Swedish and English beside the Finnish one
-- (party_membership.group_name), so the site shows Finnish by default and
-- translates. Same columns as pipeline/raw_store.py (SCHEMA).
ALTER TABLE party_membership ADD COLUMN IF NOT EXISTS group_name_sv text;
ALTER TABLE party_membership ADD COLUMN IF NOT EXISTS group_name_en text;
