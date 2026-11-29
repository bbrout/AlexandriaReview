-- Alexandria Review
-- Step 336H-75A
-- Persist independently verified blockchain finality evidence.

ALTER TABLE settlement_transaction_attempts

    ADD COLUMN finalized_block_number
        BIGINT UNSIGNED NULL
        AFTER receipt_block_hash,

    ADD COLUMN finalized_block_hash
        CHAR(66) NULL
        AFTER finalized_block_number,

    ADD CONSTRAINT chk_settlement_finality_pair
        CHECK (
            (
                finalized_block_number IS NULL
                AND finalized_block_hash IS NULL
            )
            OR
            (
                finalized_block_number IS NOT NULL
                AND finalized_block_hash IS NOT NULL
            )
        ),

    ADD CONSTRAINT chk_settlement_finality_order
        CHECK (
            finalized_block_number IS NULL
            OR
            (
                receipt_block_number IS NOT NULL
                AND finalized_block_number
                    >= receipt_block_number
            )
        );
