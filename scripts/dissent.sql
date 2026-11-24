-- Dissents per MP: present ballots where the MP's choice differs from the
-- plurality of their group in that vote (same rule as the site).
WITH counts AS (
  SELECT vote_id, party, choice, COUNT(*) AS n
    FROM ballot WHERE party IS NOT NULL AND choice <> 'absent'
   GROUP BY vote_id, party, choice
), top AS (
  SELECT vote_id, party, MAX(n) AS n FROM counts GROUP BY vote_id, party
), majority AS (
  SELECT c.vote_id, c.party, c.choice FROM counts c
    JOIN top t USING (vote_id, party)
   WHERE c.n = t.n
   GROUP BY c.vote_id, c.party HAVING COUNT(*) = 1
)
SELECT b.name, b.party,
       COUNT(*) AS present,
       SUM(b.choice <> m.choice) AS dissents
  FROM ballot b JOIN majority m USING (vote_id, party)
 WHERE b.choice <> 'absent'
 GROUP BY b.name, b.party
 ORDER BY dissents DESC, b.name
 LIMIT 40;
