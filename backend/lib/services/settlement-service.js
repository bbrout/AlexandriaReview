import {
    createSettlementRepository
} from '../settlement/repository.js';

import {
    createPublicationRepository
} from '../publication/repository.js';

import {
    executeSettlementStep
} from '../settlement/executor.js';

function normalizeContractId(value) {
    if (
        typeof value !== 'string' &&
        typeof value !== 'number'
    ) {
        throw new Error('invalid_contract_id');
    }

    const id = String(value);

    if (!/^[1-9]\d*$/.test(id)) {
        throw new Error('invalid_contract_id');
    }

    const numericId = Number(id);

    if (!Number.isSafeInteger(numericId)) {
        throw new Error('invalid_contract_id');
    }

    return id;
}

export function createSettlementService({
    db,
    financial = null,
    settlementRepository = createSettlementRepository(db),
    publicationRepository = createPublicationRepository(db),
    executeStep = executeSettlementStep
}) {
    async function advance(contractId) {
        const id = normalizeContractId(contractId);

        const state =
            await settlementRepository.withTransaction(
                conn =>
                    settlementRepository.getObligationByContract(
                        conn, id
                    )
            );

        if (!state?.obligation) {
            throw new Error('settlement_obligation_missing');
        }

        if (String(state.obligation.contract_id) !== id) {
            throw new Error('settlement_contract_mismatch');
        }

        if (state.obligation.status === 'settled') {
            const completion =
                await publicationRepository.recordSettlementCompletion(
                    Number(id)
                );

            if (completion?.completed !== true) {
                throw new Error(
                    'publication_settlement_completion_failed'
                );
            }

            return {
                action: 'settled',
                contractId: id,
                recovered: true
            };
        }

        const result = await executeStep({
            repository: settlementRepository,
            contractId: id,
            financial
        });

        if (!result || typeof result.action !== 'string') {
            throw new Error('invalid_settlement_result');
        }

        if (result.action === 'settled') {
            const completion =
                await publicationRepository.recordSettlementCompletion(
                    Number(id)
                );

            if (completion?.completed !== true) {
                throw new Error(
                    'publication_settlement_completion_failed'
                );
            }
        }

        return result;
    }

    return Object.freeze({ advance });
}
