import test from 'node:test';
import assert from 'node:assert/strict';

import {
    createJournalContextLoader
} from '../../lib/services/journal-context.js';

function fixture() {
    const journal = {
        id: 7,
        status: 'active',
        ojs_enabled: 1,
        ojs_base_url:
            'https://journal.example.org/index.php/arj/',
        ojs_api_token: 'synthetic-secret',
        ojs_auth_method: 'bearer',
        ojs_publish_mode: 'continuous',
        ojs_issue_default_id: null,
        ojs_section_default_id: 1,
        ojs_section_unacceptable_id: 3,
        ojs_galley_label_default: 'PDF',
        ojs_timeout_ms: 15000
    };

    const calls = [];

    const adapter = Object.freeze({
        integrationType: 'ojs'
    });

    const configuration = Object.freeze({
        contextId: 1,
        locale: 'en',
        userGroupId: 14,
        genreId: 1,
        remoteIssueId: '1'
    });

    const dependencies = {
        db: {
            async execute(sql, parameters) {
                calls.push({
                    type: 'database',
                    sql,
                    parameters
                });

                return [[journal]];
            }
        },

        adapterFactory(options) {
            calls.push({
                type: 'adapter',
                options
            });

            return adapter;
        },

        async discover(options) {
            calls.push({
                type: 'discovery',
                options
            });

            return configuration;
        }
    };

    return {
        journal,
        calls,
        adapter,
        configuration,
        dependencies
    };
}

test('Load production journal context', async () => {
    const f = fixture();

    const loader =
        createJournalContextLoader(f.dependencies);

    const result = await loader.load({
        journalId: 7
    });

    assert.equal(result.journalId, 7);
    assert.equal(result.integrationType, 'ojs');
    assert.equal(result.adapter, f.adapter);
    assert.equal(
        result.configuration,
        f.configuration
    );

    assert.equal(
        result.baseUrl,
        'https://journal.example.org/index.php/arj'
    );

    assert.deepEqual(
        f.calls[0].parameters,
        [7]
    );

    assert.match(
        f.calls[0].sql,
        /WHERE id = \?/
    );

    assert.equal(
        f.calls[1].options.token,
        'synthetic-secret'
    );

    assert.ok(Object.isFrozen(result));

    assert.equal(
        JSON.stringify(result)
            .includes('synthetic-secret'),
        false
    );
});

test('Preserve recovery context', async () => {
    const f = fixture();

    const job = {
        remote_issue_id: '9'
    };

    await createJournalContextLoader(
        f.dependencies
    ).load({
        journalId: '7',
        job,
        expectedContextId: 3
    });

    assert.equal(
        f.calls[2].options.job,
        job
    );

    assert.equal(
        f.calls[2].options.expectedContextId,
        3
    );
});

for (const value of [
    null, undefined, 0, -1, 1.5,
    '07', '7 OR 1=1', true,
    Number.MAX_SAFE_INTEGER + 1
]) {
    test(
        'Reject invalid journal ID: ' + String(value),
        async () => {
            const f = fixture();

            await assert.rejects(
                createJournalContextLoader(
                    f.dependencies
                ).load({ journalId: value }),
                { code: 'invalid_journal_id' }
            );

            assert.equal(f.calls.length, 0);
        }
    );
}

for (const [name, mutate, code] of [
    [
        'identity mismatch',
        j => j.id = 8,
        'journal_context_identity_mismatch'
    ],
    [
        'inactive journal',
        j => j.status = 'inactive',
        'journal_context_not_enabled'
    ],
    [
        'disabled integration',
        j => j.ojs_enabled = 0,
        'journal_context_not_enabled'
    ],
    [
        'unsupported authentication',
        j => j.ojs_auth_method = 'basic',
        'journal_context_authentication_unsupported'
    ],
    [
        'missing credentials',
        j => j.ojs_api_token = '',
        'journal_context_credentials_missing'
    ],
    [
        'insecure URL',
        j => j.ojs_base_url = 'http://example.org',
        'journal_context_base_url_insecure'
    ],
    [
        'URL credentials',
        j => j.ojs_base_url =
            'https://user:pass@example.org',
        'journal_context_base_url_insecure'
    ],
    [
        'URL query',
        j => j.ojs_base_url =
            'https://example.org/?token=test',
        'journal_context_base_url_insecure'
    ],
    [
        'URL fragment',
        j => j.ojs_base_url =
            'https://example.org/#journal',
        'journal_context_base_url_insecure'
    ],
    [
        'excessive timeout',
        j => j.ojs_timeout_ms = 90000,
        'journal_context_timeout_invalid'
    ],
    [
        'invalid timeout',
        j => j.ojs_timeout_ms = 'invalid',
        'journal_context_timeout_invalid'
    ]
]) {
    test('Reject ' + name, async () => {
        const f = fixture();

        mutate(f.journal);

        await assert.rejects(
            createJournalContextLoader(
                f.dependencies
            ).load({ journalId: 7 }),
            { code }
        );

        assert.equal(f.calls.length, 1);
    });
}

test('Reject missing journal', async () => {
    const f = fixture();

    f.dependencies.db.execute =
        async () => [[]];

    await assert.rejects(
        createJournalContextLoader(
            f.dependencies
        ).load({ journalId: 7 }),
        { code: 'journal_context_not_found' }
    );
});

test('Propagate discovery failure', async () => {
    const f = fixture();

    f.dependencies.discover = async () => {
        throw new Error('discovery_failed');
    };

    await assert.rejects(
        createJournalContextLoader(
            f.dependencies
        ).load({ journalId: 7 }),
        /discovery_failed/
    );
});
