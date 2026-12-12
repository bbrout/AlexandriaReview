CREATE TABLE IF NOT EXISTS publication_notifications (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,

    publication_job_id BIGINT UNSIGNED NOT NULL,

    recipient_role ENUM(
        'author',
        'reviewer',
        'journal'
    ) NOT NULL,

    recipient_email VARCHAR(320) NOT NULL,
    subject VARCHAR(255) NOT NULL,
    body TEXT NOT NULL,

    status ENUM(
        'pending',
        'sending',
        'sent',
        'failed',
        'uncertain'
    ) NOT NULL DEFAULT 'pending',

    attempt_count INT UNSIGNED NOT NULL DEFAULT 0,

    attempt_token CHAR(36) DEFAULT NULL,
    attempt_started_at DATETIME DEFAULT NULL,

    smtp_message_id VARCHAR(255) DEFAULT NULL,
    sent_at DATETIME DEFAULT NULL,

    last_error_code VARCHAR(128) DEFAULT NULL,

    created_at DATETIME NOT NULL
        DEFAULT CURRENT_TIMESTAMP,

    updated_at DATETIME NOT NULL
        DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (id),

    UNIQUE KEY uq_publication_notification (
        publication_job_id,
        recipient_role
    ),

    KEY idx_notification_status (
        status,
        id
    ),

    CONSTRAINT fk_notification_publication_job
        FOREIGN KEY (publication_job_id)
        REFERENCES publication_jobs (id)

) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;


CREATE TABLE IF NOT EXISTS publication_notification_configuration (
    id TINYINT UNSIGNED NOT NULL,

    activation_event_id BIGINT UNSIGNED NOT NULL,

    activated_at DATETIME NOT NULL
        DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (id)

) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;
