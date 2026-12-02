CREATE TABLE IF NOT EXISTS publication_security_clearances (
    publication_job_id BIGINT UNSIGNED NOT NULL,

    original_sha256 CHAR(64)
        CHARACTER SET ascii COLLATE ascii_bin NOT NULL,

    original_bytes BIGINT UNSIGNED NOT NULL,

    candidate_sha256 CHAR(64)
        CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL,

    candidate_bytes BIGINT UNSIGNED DEFAULT NULL,

    candidate_storage_path VARCHAR(512) DEFAULT NULL,

    policy_version VARCHAR(64) NOT NULL,

    pipeline_version VARCHAR(64) NOT NULL,

    status ENUM(
        'clean_cleared',
        'reviewer_approval_required',
        'corrected_cleared',
        'administrative_review_required',
        'blocked'
    ) NOT NULL,

    antivirus_status VARCHAR(32) NOT NULL,

    evidence_json JSON NOT NULL,

    approved_by_reviewer_id BIGINT UNSIGNED DEFAULT NULL,

    approved_at DATETIME DEFAULT NULL,

    created_at DATETIME NOT NULL
        DEFAULT CURRENT_TIMESTAMP,

    updated_at DATETIME NOT NULL
        DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (publication_job_id),

    KEY idx_publication_security_status (status),

    CONSTRAINT fk_publication_security_job
        FOREIGN KEY (publication_job_id)
        REFERENCES publication_jobs (id)

) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;
