import test from 'node:test';
import assert from 'node:assert/strict';

import {
    readWorkerConfiguration
} from '../../lib/services/worker-configuration.js';

import {
    createWorkerFinancial
} from '../../lib/services/worker-financial.js';

const enabled = {
    AR_WORKER_PUBLICATION_ENABLED: 'true',
    AR_WORKER_SETTLEMENT_ENABLED: 'true',
    CHAIN_ID: '11155111'
};

for (const mode of ['inspect', 'once', 'run']) {
    test(mode + ' defaults to disabled', () => {
        const config = readWorkerConfiguration(
            ['--' + mode], {}
        );

        assert.equal(config.mode, mode);
        assert.equal(config.enablePublication, false);
        assert.equal(config.enableSettlement, false);
        assert.equal(config.intervalSeconds, 30);
        assert.equal(config.batchSize, 20);
    });
}

test('Inspection overrides both enable flags', () => {
    const config = readWorkerConfiguration(
        ['--inspect'], enabled
    );

    assert.equal(config.enablePublication, false);
    assert.equal(config.enableSettlement, false);
});

for (const mode of ['--once', '--run']) {
    test(mode + ' supports explicit execution', () => {
        const config = readWorkerConfiguration(
            [mode], enabled
        );

        assert.equal(config.enablePublication, true);
        assert.equal(config.enableSettlement, true);
    });
}

test('Publication can operate independently', () => {
    const config = readWorkerConfiguration(
        ['--once'],
        {
            AR_WORKER_PUBLICATION_ENABLED: 'true'
        }
    );

    assert.equal(config.enablePublication, true);
    assert.equal(config.enableSettlement, false);
});

test('Settlement can operate independently', () => {
    const config = readWorkerConfiguration(
        ['--once'],
        {
            AR_WORKER_SETTLEMENT_ENABLED: 'true',
            CHAIN_ID: '11155111'
        }
    );

    assert.equal(config.enablePublication, false);
    assert.equal(config.enableSettlement, true);
});

for (const args of [
    [],
    ['--unknown'],
    ['--run', '--inspect']
]) {
    test('Invalid arguments rejected: ' + args, () => {
        assert.throws(
            () => readWorkerConfiguration(args, {}),
            /invalid_worker_mode/
        );
    });
}

for (const value of ['yes', '1', 'TRUE', '']) {
    test('Invalid enable flag: ' + value, () => {
        assert.throws(
            () => readWorkerConfiguration(
                ['--run'],
                {
                    AR_WORKER_SETTLEMENT_ENABLED: value
                }
            ),
            /invalid_AR_WORKER_SETTLEMENT_ENABLED/
        );
    });
}

for (const chain of ['1', '137', '', undefined]) {
    test('Wrong settlement chain: ' + chain, () => {
        assert.throws(
            () => readWorkerConfiguration(
                ['--once'],
                {
                    ...enabled,
                    CHAIN_ID: chain
                }
            ),
            /worker_requires_sepolia/
        );
    });
}

for (const value of ['0', '4', '3601', '1.5']) {
    test('Invalid polling interval: ' + value, () => {
        assert.throws(
            () => readWorkerConfiguration(
                ['--run'],
                {
                    AR_WORKER_INTERVAL_SECONDS: value
                }
            ),
            /invalid_AR_WORKER_INTERVAL_SECONDS/
        );
    });
}

test('Disabled financial service needs no secrets', () => {
    assert.equal(
        createWorkerFinancial({
            enabled: false,
            env: {}
        }),
        null
    );
});

test('Financial service rejects ambiguous enable flag', () => {
    assert.throws(
        () => createWorkerFinancial({
            enabled: 'true',
            env: {}
        }),
        /invalid_financial_enable_flag/
    );
});

test('Financial service rejects mainnet', () => {
    assert.throws(
        () => createWorkerFinancial({
            enabled: true,
            env: { CHAIN_ID: '1' }
        }),
        /worker_requires_sepolia/
    );
});

test('Financial service requires escrow enabled', () => {
    assert.throws(
        () => createWorkerFinancial({
            enabled: true,
            env: { CHAIN_ID: '11155111' }
        }),
        /worker_escrow_not_enabled/
    );
});

test('Financial service rejects insecure RPC', () => {
    assert.throws(
        () => createWorkerFinancial({
            enabled: true,
            env: {
                CHAIN_ID: '11155111',
                ESCROW_ENABLED: 'true',
                RPC_URL: 'http://localhost:8545'
            }
        }),
        /invalid_worker_rpc_url/
    );
});

test('Financial service rejects unexpected escrow', () => {
    assert.throws(
        () => createWorkerFinancial({
            enabled: true,
            env: {
                CHAIN_ID: '11155111',
                ESCROW_ENABLED: 'true',
                RPC_URL: 'https://example.invalid',
                ESCROW_CONTRACT_ADDRESS:
                    '0x0000000000000000000000000000000000000001'
            }
        }),
        /unexpected_worker_escrow_address/
    );
});

for (const value of ['1', 'true']) {
    test('Supported escrow enable value: ' + value, () => {
        assert.throws(
            () => createWorkerFinancial({
                enabled: true,
                env: {
                    CHAIN_ID: '11155111',
                    ESCROW_ENABLED: value,
                    RPC_URL: 'http://localhost:8545'
                }
            }),
            /invalid_worker_rpc_url/
        );
    });
}

for (const value of [
    '0', 'false', '', 'yes', 'TRUE', undefined
]) {
    test('Disabled or ambiguous escrow value: ' + value, () => {
        assert.throws(
            () => createWorkerFinancial({
                enabled: true,
                env: {
                    CHAIN_ID: '11155111',
                    ESCROW_ENABLED: value
                }
            }),
            /worker_escrow_not_enabled/
        );
    });
}
