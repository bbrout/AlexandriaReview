import test from 'node:test';
import assert from 'node:assert/strict';

import {
    createSettlementService
} from '../../lib/services/settlement-service.js';

function fixture(options = {}) {
    const calls = [];

    const state = {
        obligation: {
            contract_id: '123',
            status: 'ready'
        }
    };

    const repository = {
        async withTransaction(fn) {
            return fn({});
        },

        async getObligationByContract(conn, id) {
            calls.push(['lookup', id]);

            return Object.hasOwn(options, 'state')
                ? options.state
                : state;
        }
    };

    const publicationRepository = {
        async recordSettlementCompletion(id) {
            calls.push(['completion', id]);

            if (options.completionError) {
                throw new Error('simulated_database_failure');
            }

            return options.completionResult ?? {
                completed: true
            };
        }
    };

    const financial = Object.freeze({
        synthetic: true
    });

    const service = createSettlementService({
        db: null,
        financial,
        settlementRepository: repository,
        publicationRepository,

        async executeStep(input) {
            calls.push(['execute', input.contractId]);

            assert.equal(input.repository, repository);
            assert.equal(input.financial, financial);

            if (options.executionError) {
                throw new Error('simulated_execution_failure');
            }

            return options.result ?? {
                action: 'progress'
            };
        }
    });

    return { service, calls };
}

test('Production service preserves contract identity', async () => {
    const { service, calls } = fixture();

    assert.deepEqual(
        await service.advance(123),
        { action: 'progress' }
    );

    assert.deepEqual(calls, [
        ['lookup', '123'],
        ['execute', '123']
    ]);
});

for (const id of [
    null, undefined, {}, [], true, 0, -1,
    '0', '001', '1.2', '1e3', '123 OR 1=1',
    '9007199254740992', ' 123'
]) {
    test(`Reject invalid identifier: ${JSON.stringify(id)}`, async () => {
        const { service, calls } = fixture();

        await assert.rejects(
            service.advance(id),
            /invalid_contract_id/
        );

        assert.equal(calls.length, 0);
    });
}

test('Missing obligation prevents execution', async () => {
    const { service, calls } = fixture({
        state: { obligation: null }
    });

    await assert.rejects(
        service.advance('123'),
        /settlement_obligation_missing/
    );

    assert.deepEqual(calls, [
        ['lookup', '123']
    ]);
});

test('Mismatched obligation prevents execution', async () => {
    const { service, calls } = fixture({
        state: {
            obligation: {
                contract_id: '124',
                status: 'ready'
            }
        }
    });

    await assert.rejects(
        service.advance('123'),
        /settlement_contract_mismatch/
    );

    assert.equal(calls.length, 1);
});

for (const action of [
    'progress', 'wait', 'retry', 'blocked'
]) {
    test(`Preserve engine result: ${action}`, async () => {
        const result = {
            action,
            reason: 'synthetic_test'
        };

        const { service, calls } = fixture({ result });

        assert.deepEqual(
            await service.advance('123'),
            result
        );

        assert.equal(calls.length, 2);
    });
}

test('Completed settlement advances publication lifecycle', async () => {
    const { service, calls } = fixture({
        result: { action: 'settled' }
    });

    await service.advance('123');

    assert.deepEqual(calls, [
        ['lookup', '123'],
        ['execute', '123'],
        ['completion', 123]
    ]);
});

test('Settled obligation recovers without payment execution', async () => {
    const { service, calls } = fixture({
        state: {
            obligation: {
                contract_id: '123',
                status: 'settled'
            }
        }
    });

    const result = await service.advance('123');

    assert.equal(result.action, 'settled');
    assert.equal(result.recovered, true);

    assert.deepEqual(calls, [
        ['lookup', '123'],
        ['completion', 123]
    ]);
});

test('Engine failure cannot advance publication', async () => {
    const { service, calls } = fixture({
        executionError: true
    });

    await assert.rejects(
        service.advance('123'),
        /simulated_execution_failure/
    );

    assert.equal(calls.length, 2);
});

test('Incomplete publication completion is not success', async () => {
    const { service } = fixture({
        result: { action: 'settled' },
        completionResult: { completed: false }
    });

    await assert.rejects(
        service.advance('123'),
        /publication_settlement_completion_failed/
    );
});

test('Database failure remains recoverable', async () => {
    const { service, calls } = fixture({
        result: { action: 'settled' },
        completionError: true
    });

    await assert.rejects(
        service.advance('123'),
        /simulated_database_failure/
    );

    assert.equal(calls.length, 3);
});

test('Invalid engine result is rejected', async () => {
    const { service } = fixture({
        result: {}
    });

    await assert.rejects(
        service.advance('123'),
        /invalid_settlement_result/
    );
});
