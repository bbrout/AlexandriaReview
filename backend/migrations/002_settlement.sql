CREATE TABLE settlement_obligations (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    contract_id BIGINT UNSIGNED NOT NULL,
    reviewer_journal_contract_id BIGINT UNSIGNED NOT NULL,

    author_id INT UNSIGNED NOT NULL,
    reviewer_id BIGINT UNSIGNED NOT NULL,
    journal_id INT UNSIGNED NOT NULL,

    chain_id BIGINT UNSIGNED NOT NULL,
    escrow_address CHAR(42) NOT NULL,
    author_wallet CHAR(42) NOT NULL,

    contract_wei DECIMAL(36,0) NOT NULL,
    ar_fee_wei DECIMAL(36,0) NOT NULL,
    journal_basis_points SMALLINT UNSIGNED NOT NULL,
    reviewer_wei DECIMAL(36,0) NOT NULL,
    journal_wei DECIMAL(36,0) NOT NULL,

    terms_source ENUM(
        'contract_activation',
        'verified_legacy_contract'
    ) NOT NULL,

    status ENUM(
        'awaiting_publication',
        'ready',
        'settling',
        'blocked',
        'settled',
        'cancelled'
    ) NOT NULL DEFAULT 'awaiting_publication',

    last_error_code VARCHAR(128) DEFAULT NULL,
    last_error_message TEXT DEFAULT NULL,

    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,
    settled_at DATETIME DEFAULT NULL,

    PRIMARY KEY (id),
    UNIQUE KEY uq_so_contract (contract_id),
    KEY idx_so_status (status),

    CONSTRAINT fk_so_contract
        FOREIGN KEY (contract_id)
        REFERENCES author_reviewer_contracts(id),

    CONSTRAINT fk_so_rj_contract
        FOREIGN KEY (reviewer_journal_contract_id)
        REFERENCES reviewer_journal_contracts(id),

    CONSTRAINT fk_so_author
        FOREIGN KEY (author_id) REFERENCES authors(id),

    CONSTRAINT fk_so_reviewer
        FOREIGN KEY (reviewer_id) REFERENCES reviewers(id),

    CONSTRAINT fk_so_journal
        FOREIGN KEY (journal_id) REFERENCES journals(id),

    CONSTRAINT chk_so_amounts CHECK (
        contract_wei > 0
        AND ar_fee_wei >= 0
        AND reviewer_wei >= 0
        AND journal_wei >= 0
        AND journal_basis_points <= 10000
        AND reviewer_wei + journal_wei + ar_fee_wei
            = contract_wei
    )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;


CREATE TABLE settlement_payments (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    obligation_id BIGINT UNSIGNED NOT NULL,

    recipient_role ENUM(
        'reviewer',
        'journal',
        'ar'
    ) NOT NULL,

    recipient_wallet CHAR(42) NOT NULL,
    amount_wei DECIMAL(36,0) NOT NULL,
    payment_reason VARCHAR(128) NOT NULL,

    status ENUM(
        'pending',
        'executing',
        'blocked',
        'paid',
        'not_required'
    ) NOT NULL DEFAULT 'pending',

    ledger_transaction_id BIGINT UNSIGNED DEFAULT NULL,

    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,
    paid_at DATETIME DEFAULT NULL,

    PRIMARY KEY (id),

    UNIQUE KEY uq_sp_role (
        obligation_id,
        recipient_role
    ),

    UNIQUE KEY uq_sp_ledger (
        ledger_transaction_id
    ),

    KEY idx_sp_status (status),

    CONSTRAINT fk_sp_obligation
        FOREIGN KEY (obligation_id)
        REFERENCES settlement_obligations(id),

    CONSTRAINT fk_sp_ledger
        FOREIGN KEY (ledger_transaction_id)
        REFERENCES author_escrow_transactions(id),

    CONSTRAINT chk_sp_amount CHECK (
        amount_wei >= 0
        AND (
            (amount_wei = 0 AND status = 'not_required')
            OR
            (amount_wei > 0 AND status <> 'not_required')
        )
    ),

    CONSTRAINT chk_sp_paid CHECK (
        (status = 'paid'
         AND ledger_transaction_id IS NOT NULL
         AND paid_at IS NOT NULL)
        OR
        (status <> 'paid'
         AND ledger_transaction_id IS NULL
         AND paid_at IS NULL)
    )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;


CREATE TABLE settlement_transaction_attempts (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    payment_id BIGINT UNSIGNED NOT NULL,
    attempt_number INT UNSIGNED NOT NULL,

    chain_id BIGINT UNSIGNED NOT NULL,
    signer_address CHAR(42) NOT NULL,
    nonce BIGINT UNSIGNED NOT NULL,

    tx_hash CHAR(66) NOT NULL,
    signed_transaction MEDIUMTEXT NOT NULL,

    gas_limit BIGINT UNSIGNED NOT NULL,
    max_fee_per_gas_wei DECIMAL(36,0) NOT NULL,
    max_priority_fee_per_gas_wei DECIMAL(36,0) NOT NULL,

    status ENUM(
        'signed',
        'broadcast',
        'confirmed',
        'finalized',
        'reverted',
        'superseded',
        'blocked'
    ) NOT NULL DEFAULT 'signed',

    receipt_block_number BIGINT UNSIGNED DEFAULT NULL,
    receipt_block_hash CHAR(66) DEFAULT NULL,
    receipt_log_index INT UNSIGNED DEFAULT NULL,
    gas_used BIGINT UNSIGNED DEFAULT NULL,
    effective_gas_price_wei DECIMAL(36,0) DEFAULT NULL,

    last_error_code VARCHAR(128) DEFAULT NULL,
    last_error_message TEXT DEFAULT NULL,

    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    broadcast_at DATETIME DEFAULT NULL,
    confirmed_at DATETIME DEFAULT NULL,
    finalized_at DATETIME DEFAULT NULL,

    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (id),

    UNIQUE KEY uq_sta_hash (chain_id, tx_hash),

    UNIQUE KEY uq_sta_attempt (
        payment_id,
        attempt_number
    ),

    KEY idx_sta_nonce (
        chain_id,
        signer_address,
        nonce
    ),

    KEY idx_sta_status (status),

    CONSTRAINT fk_sta_payment
        FOREIGN KEY (payment_id)
        REFERENCES settlement_payments(id),

    CONSTRAINT chk_sta_gas CHECK (
        gas_limit > 0
        AND max_fee_per_gas_wei >= 0
        AND max_priority_fee_per_gas_wei >= 0
        AND max_fee_per_gas_wei >=
            max_priority_fee_per_gas_wei
    )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;


CREATE TABLE settlement_signers (
    chain_id BIGINT UNSIGNED NOT NULL,
    signer_address CHAR(42) NOT NULL,

    active_payment_id BIGINT UNSIGNED DEFAULT NULL,
    reserved_nonce BIGINT UNSIGNED DEFAULT NULL,

    lock_token VARCHAR(64) DEFAULT NULL,
    lock_expires_at DATETIME DEFAULT NULL,

    blocked TINYINT UNSIGNED NOT NULL DEFAULT 0,
    blocked_reason TEXT DEFAULT NULL,

    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (chain_id, signer_address),

    UNIQUE KEY uq_ss_payment (active_payment_id),

    CONSTRAINT fk_ss_payment
        FOREIGN KEY (active_payment_id)
        REFERENCES settlement_payments(id),

    CONSTRAINT chk_ss_reservation CHECK (
        (active_payment_id IS NULL
         AND reserved_nonce IS NULL)
        OR
        (active_payment_id IS NOT NULL
         AND reserved_nonce IS NOT NULL)
    ),

    CONSTRAINT chk_ss_blocked CHECK (
        blocked IN (0, 1)
    )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;
