CREATE TABLE publication_job_metadata (
    publication_job_id BIGINT UNSIGNED NOT NULL,
    metadata_version SMALLINT UNSIGNED NOT NULL,
    metadata_sha256 CHAR(64)
        CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    metadata_json JSON NOT NULL,
    created_at DATETIME(6) NOT NULL
        DEFAULT CURRENT_TIMESTAMP(6),

    PRIMARY KEY (publication_job_id),

    CONSTRAINT fk_publication_metadata_configuration
        FOREIGN KEY (publication_job_id)
        REFERENCES publication_job_configuration (
            publication_job_id
        )
        ON DELETE RESTRICT
        ON UPDATE RESTRICT

) ENGINE=InnoDB;
