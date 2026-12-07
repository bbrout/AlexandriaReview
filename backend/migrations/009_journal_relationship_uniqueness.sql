
-- Permit multiple disjoint classifications per reviewer/journal.
-- Classification overlap remains enforced transactionally.
-- Preserve all historical relationship identities.

ALTER TABLE reviewer_journal_blacklist

    ADD COLUMN current_classification_hash BINARY(32)
        GENERATED ALWAYS AS (
            CASE
                WHEN released_at IS NULL
                 AND status IN (
                     'pending',
                     'R_accepted',
                     'J_accepted',
                     'active'
                 )
                THEN UNHEX(SHA2(classification_json, 256))
                ELSE NULL
            END
        ) STORED,

    ADD COLUMN current_pair_blacklist TINYINT
        GENERATED ALWAYS AS (
            CASE
                WHEN released_at IS NULL
                 AND status = 'blacklisted'
                THEN 1
                ELSE NULL
            END
        ) STORED,

    ADD CONSTRAINT chk_rjb_current_classification
        CHECK (
            released_at IS NOT NULL
            OR status = 'blacklisted'
            OR classification_json IS NOT NULL
        ),

    ADD UNIQUE KEY uq_rjb_current_classification (
        reviewer_id,
        journal_id,
        current_classification_hash
    ),

    ADD UNIQUE KEY uq_rjb_current_pair_blacklist (
        reviewer_id,
        journal_id,
        current_pair_blacklist
    ),

    DROP INDEX uq_reviewer_journal_current;

