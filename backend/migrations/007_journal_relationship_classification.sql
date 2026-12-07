-- Classification-specific reviewer-journal relationships.
-- Additive preparation: retain the existing pair-wide
-- uniqueness constraint until coordinated market cutover.

ALTER TABLE reviewer_journal_blacklist
    ADD COLUMN classification_json LONGTEXT NULL
        CHECK (JSON_VALID(classification_json));

-- Recover historical classifications from the original
-- contracts, never from subsequently modified terms.

UPDATE reviewer_journal_blacklist AS b
JOIN reviewer_journal_contracts AS c
    ON c.created_from_blacklist_id = b.id
SET b.classification_json = c.categories_json
WHERE b.classification_json IS NULL
  AND c.categories_json IS NOT NULL;
