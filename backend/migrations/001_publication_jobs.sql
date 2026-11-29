
CREATE TABLE IF NOT EXISTS publication_jobs (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    contract_id BIGINT UNSIGNED NOT NULL,
    journal_id INT UNSIGNED NOT NULL,
    ar_submission_id BIGINT UNSIGNED NOT NULL,

    integration_type VARCHAR(32) NOT NULL,
    integration_identifier VARCHAR(128) NOT NULL,

    package_sha256 CHAR(64) NOT NULL,
    package_bytes BIGINT UNSIGNED NOT NULL,

    remote_submission_id VARCHAR(128) DEFAULT NULL,
    remote_publication_id VARCHAR(128) DEFAULT NULL,
    remote_submission_file_id VARCHAR(128) DEFAULT NULL,
    remote_galley_id VARCHAR(128) DEFAULT NULL,
    remote_galley_file_id VARCHAR(128) DEFAULT NULL,
    remote_issue_id VARCHAR(128) DEFAULT NULL,

    milestone VARCHAR(64) NOT NULL DEFAULT 'package_prepared',

    status ENUM(
        'queued',
        'running',
        'retry_pending',
        'blocked',
        'scheduled',
        'published',
        'settled',
        'cancelled'
    ) NOT NULL DEFAULT 'queued',

    attempt_count INT UNSIGNED NOT NULL DEFAULT 0,
    lock_token VARCHAR(64) DEFAULT NULL,
    lock_expires_at DATETIME DEFAULT NULL,
    next_attempt_at DATETIME DEFAULT NULL,

    last_error_code VARCHAR(128) DEFAULT NULL,
    last_error_message TEXT DEFAULT NULL,

    remote_publication_url VARCHAR(2048) DEFAULT NULL,
    remote_published_at DATETIME DEFAULT NULL,
    publication_verified_at DATETIME DEFAULT NULL,
    settlement_completed_at DATETIME DEFAULT NULL,

    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (id),

    UNIQUE KEY uq_publication_contract (contract_id),
    UNIQUE KEY uq_publication_identifier (integration_identifier),

    KEY idx_publication_status_retry (status, next_attempt_at),
    KEY idx_publication_journal (journal_id),
    KEY idx_publication_lock (lock_expires_at),

    CONSTRAINT fk_publication_job_contract
        FOREIGN KEY (contract_id)
        REFERENCES author_reviewer_contracts (id),

    CONSTRAINT fk_publication_job_journal
        FOREIGN KEY (journal_id)
        REFERENCES journals (id)

) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;


CREATE TABLE IF NOT EXISTS publication_job_events (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    publication_job_id BIGINT UNSIGNED NOT NULL,

    event_type VARCHAR(64) NOT NULL,
    milestone VARCHAR(64) DEFAULT NULL,
    attempt_number INT UNSIGNED DEFAULT NULL,

    event_data JSON DEFAULT NULL,

    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (id),

    KEY idx_publication_event_history (
        publication_job_id,
        id
    ),

    CONSTRAINT fk_publication_event_job
        FOREIGN KEY (publication_job_id)
        REFERENCES publication_jobs (id)

) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;

