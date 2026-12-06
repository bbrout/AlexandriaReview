import test from 'node:test';
import assert from 'node:assert/strict';

import {
    normalizePublicationConfiguration,
    encodePublicationConfiguration,
    decodePublicationConfiguration,
    createConfigurationRepository
} from '../../lib/publication/configuration-repository.js';

function fixture() {
    return {
        configurationVersion: 1,
        integrationType: 'ojs',
        journalId: 7,
        contextId: 1,
        baseUrl:
            'https://journal.example.org/index.php/arj',
        locale: 'en',
        userGroupId: 14,
        genreId: 1,
        acceptableSectionId: 1,
        unacceptableSectionId: 3,
        reviewOutcome: 'acceptable',
        sectionId: 1,
        remoteIssueId: '1',
        publishMode: 'continuous',
        galleyLabel: 'PDF'
    };
}

function stored(input = fixture()) {
    const encoded =
        encodePublicationConfiguration(input);

    return {
        configuration_version: 1,
        configuration_sha256: encoded.sha256,
        configuration_json: encoded.json
    };
}

function databaseFixture() {
    const state = {
        job: {
            id: 2,
            journal_id: 7,
            integration_type: 'ojs',
            status: 'queued',
            milestone: 'package_prepared',
            remote_issue_id: null
        },
        row: null,
        inserts: 0,
        transactions: 0
    };

    async function execute(sql, parameters) {
        if (sql.includes('INSERT INTO')) {
            assert.equal(parameters[0], 2);

            state.inserts++;

            state.row = {
                configuration_version: parameters[1],
                configuration_sha256: parameters[2],
                configuration_json: parameters[3]
            };

            return [{ affectedRows: 1 }];
        }

        if (sql.includes('FROM publication_jobs')) {
            assert.match(sql, /FOR UPDATE/);

            return [
                state.job ? [state.job] : []
            ];
        }

        if (
            sql.includes(
                'FROM publication_job_configuration'
            )
        ) {
            return [
                state.row ? [state.row] : []
            ];
        }

        throw new Error('Unexpected SQL');
    }

    const repository =
        createConfigurationRepository({
            db: { execute },
            publicationRepository: {
                async withTransaction(callback) {
                    state.transactions++;

                    return callback({ execute });
                }
            }
        });

    return { state, repository };
}

test('Canonical configuration round trip', () => {
    assert.deepEqual(
        decodePublicationConfiguration(stored()),
        fixture()
    );
});

test('Canonical hash independent of input property order', () => {
    const input = fixture();

    const reversed = Object.fromEntries(
        Object.entries(input).reverse()
    );

    assert.equal(
        encodePublicationConfiguration(input).sha256,
        encodePublicationConfiguration(reversed).sha256
    );
});

test('Credentials excluded from persisted configuration', () => {
    const encoded =
        encodePublicationConfiguration({
            ...fixture(),
            token: 'secret-token',
            ojs_api_token: 'secret-api-token',
            privateKey: 'secret-private-key'
        });

    assert.equal(
        encoded.json.includes('secret'),
        false
    );
});

test('Unacceptable classification preserved', () => {
    const result =
        normalizePublicationConfiguration({
            ...fixture(),
            reviewOutcome: 'unacceptable',
            sectionId: 3
        });

    assert.equal(result.sectionId, 3);
});

test('Accept parsed MySQL JSON object', () => {
    const row = stored();

    row.configuration_json =
        JSON.parse(row.configuration_json);

    assert.deepEqual(
        decodePublicationConfiguration(row),
        fixture()
    );
});

test('Reject altered stored configuration', () => {
    const row = stored();

    row.configuration_json =
        JSON.stringify({
            ...fixture(),
            remoteIssueId: '9'
        });

    assert.throws(
        () => decodePublicationConfiguration(row),
        {
            code:
                'stored_configuration_checksum_mismatch'
        }
    );
});

for (const [name, change] of [
    ['version', { configurationVersion: 2 }],
    ['integration', { integrationType: 'unknown' }],
    ['journal ID', { journalId: 0 }],
    ['context ID', { contextId: -1 }],
    ['locale', { locale: '../en' }],
    ['author group', { userGroupId: null }],
    ['genre', { genreId: 0 }],
    ['issue', { remoteIssueId: '01' }],
    ['mode', { publishMode: 'unknown' }],
    ['outcome', { reviewOutcome: 'pending' }],
    ['classification', { sectionId: 3 }],
    ['duplicate sections', {
        unacceptableSectionId: 1
    }],
    ['empty label', { galleyLabel: ' ' }],
    ['insecure URL', {
        baseUrl: 'http://journal.example.org'
    }],
    ['credential URL', {
        baseUrl: 'https://user:pass@example.org'
    }],
    ['query URL', {
        baseUrl: 'https://example.org/?token=secret'
    }]
]) {
    test('Reject invalid ' + name, () => {
        assert.throws(() =>
            normalizePublicationConfiguration({
                ...fixture(),
                ...change
            })
        );
    });
}

test('Read missing configuration', async () => {
    const { repository } = databaseFixture();

    assert.equal(
        await repository.read(2),
        null
    );
});

test('Freeze new configuration', async () => {
    const { repository, state } =
        databaseFixture();

    const result =
        await repository.freeze(2, fixture());

    assert.equal(result.created, true);
    assert.equal(state.inserts, 1);
    assert.equal(state.transactions, 1);

    assert.deepEqual(
        await repository.read(2),
        fixture()
    );
});

test('Identical retry performs no additional insert', async () => {
    const { repository, state } =
        databaseFixture();

    await repository.freeze(2, fixture());

    for (let i = 0; i < 5; i++) {
        const result =
            await repository.freeze(2, fixture());

        assert.equal(result.created, false);
    }

    assert.equal(state.inserts, 1);
});

test('Changed configuration cannot overwrite snapshot', async () => {
    const { repository, state } =
        databaseFixture();

    await repository.freeze(2, fixture());

    await assert.rejects(
        repository.freeze(2, {
            ...fixture(),
            remoteIssueId: '9'
        }),
        {
            code: 'publication_configuration_conflict'
        }
    );

    assert.equal(state.inserts, 1);

    assert.deepEqual(
        await repository.read(2),
        fixture()
    );
});

test('Reject missing job', async () => {
    const { repository, state } =
        databaseFixture();

    state.job = null;

    await assert.rejects(
        repository.freeze(2, fixture()),
        { code: 'configuration_job_not_found' }
    );

    assert.equal(state.inserts, 0);
});

test('Reject journal identity mismatch', async () => {
    const { repository, state } =
        databaseFixture();

    state.job.journal_id = 8;

    await assert.rejects(
        repository.freeze(2, fixture()),
        {
            code: 'configuration_job_identity_mismatch'
        }
    );

    assert.equal(state.inserts, 0);
});

for (const status of [
    'running',
    'published',
    'settled',
    'blocked',
    'scheduled'
]) {
    test(
        'Reject new snapshot for ' + status + ' job',
        async () => {
            const { repository, state } =
                databaseFixture();

            state.job.status = status;

            await assert.rejects(
                repository.freeze(2, fixture()),
                {
                    code:
                        'configuration_job_already_progressed'
                }
            );

            assert.equal(state.inserts, 0);
        }
    );
}

test('Reject new snapshot after remote progression', async () => {
    const { repository, state } =
        databaseFixture();

    state.job.milestone = 'submission_created';

    await assert.rejects(
        repository.freeze(2, fixture()),
        {
            code: 'configuration_job_already_progressed'
        }
    );
});

test('Recover existing snapshot after progression', async () => {
    const { repository, state } =
        databaseFixture();

    state.row = stored();
    state.job.status = 'running';
    state.job.milestone = 'issue_assigned';
    state.job.remote_issue_id = '1';

    const result =
        await repository.freeze(2, fixture());

    assert.equal(result.created, false);
    assert.equal(state.inserts, 0);
});

test('Reject assigned issue inconsistent with snapshot', async () => {
    const { repository, state } =
        databaseFixture();

    state.row = stored();
    state.job.remote_issue_id = '9';

    await assert.rejects(
        repository.freeze(2, fixture()),
        {
            code:
                'publication_configuration_issue_conflict'
        }
    );
});
