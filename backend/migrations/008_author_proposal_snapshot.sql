-- Preserve historical proposals without inventing evidence.
-- New market proposals must persist a validated snapshot.

ALTER TABLE author_reviewer_blacklist
    ADD COLUMN proposal_snapshot_json LONGTEXT NULL,
    ADD CONSTRAINT chk_arb_proposal_snapshot_json
        CHECK (
            proposal_snapshot_json IS NULL
            OR JSON_VALID(proposal_snapshot_json)
        );
