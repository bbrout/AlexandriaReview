import test from 'node:test';
import assert from 'node:assert/strict';

import {
    encodePublicationConfiguration
} from '../../lib/publication/configuration-repository.js';

import {
    normalizeMetadataSnapshot,
    encodeMetadataSnapshot,
    decodeMetadataSnapshot,
    verifyMetadataBinding,
    createMetadataRepository
} from '../../lib/publication/metadata-repository.js';

function configurationFixture() {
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

function fixture() {
    return {
        metadataVersion: 1,
        jobId: 2,
        packageSha256: 'a'.repeat(64),
        configurationSha256:
            encodePublicationConfiguration(
                configurationFixture()
            ).sha256,
        metadata: {
            title: 'Synthetic title',
            abstract: 'First paragraph.\n\nSecond paragraph.',
            keywords: ['Science', 'Astronomy'],
            sectionId: 1,
            reviewOutcome: 'acceptable'
        },
        contributors: [{
            givenName: 'Test Author',
            familyName: '',
            preferredPublicName: 'Test Author',
            email: 'author@example.org'
        }]
    };
}

function stored(input = fixture()) {
    const encoded =
        encodeMetadataSnapshot(input);

    return {
        metadata_version: 1,
        metadata_sha256: encoded.sha256,
        metadata_json: encoded.json
    };
}

function databaseFixture() {
    const configuration =
        configurationFixture();

    const encoded =
        encodePublicationConfiguration(
            configuration
        );

    const state = {
        job: {
            id: 2,
            journal_id: 7,
            integration_type: 'ojs',
            status: 'queued',
            milestone: 'package_prepared',
            package_sha256: 'a'.repeat(64),
            remote_issue_id: null
        },
        configuration: {
            configuration_version: 1,
            configuration_sha256: encoded.sha256,
            configuration_json: encoded.json
        },
        metadata: null,
        inserts: 0,
        calls: []
    };

    async function execute(sql, params) {
        assert.equal(params[0], 2);

        if (sql.includes('INSERT INTO')) {
            state.calls.push('insert');
            state.inserts++;

            state.metadata = {
                metadata_version: params[1],
                metadata_sha256: params[2],
                metadata_json: params[3]
            };

            return [{ affectedRows: 1 }];
        }

        if (sql.includes('FROM publication_jobs')) {
            assert.match(sql, /FOR UPDATE/);
            state.calls.push('job');

            return [
                state.job ? [state.job] : []
            ];
        }

        if (
            sql.includes(
                'FROM publication_job_configuration'
            )
        ) {
            assert.match(sql, /FOR UPDATE/);
            state.calls.push('configuration');

            return [
                state.configuration
                    ? [state.configuration]
                    : []
            ];
        }

        if (
            sql.includes(
                'FROM publication_job_metadata'
            )
        ) {
            state.calls.push('metadata');

            return [
                state.metadata
                    ? [state.metadata]
                    : []
            ];
        }

        throw new Error('Unexpected SQL');
    }

    const repository =
        createMetadataRepository({
            db: { execute },
            publicationRepository: {
                async withTransaction(callback) {
                    return callback({ execute });
                }
            }
        });

    return { state, repository };
}

test('Canonical metadata round trip', () => {
    assert.deepEqual(
        decodeMetadataSnapshot(stored()),
        fixture()
    );
});

test('MySQL parsed JSON round trip', () => {
    const row = stored();

    row.metadata_json =
        JSON.parse(row.metadata_json);

    assert.deepEqual(
        decodeMetadataSnapshot(row),
        fixture()
    );
});

test('Canonical hash independent of input key order', () => {
    const input = fixture();

    assert.equal(
        encodeMetadataSnapshot(input).sha256,
        encodeMetadataSnapshot(
            Object.fromEntries(
                Object.entries(input).reverse()
            )
        ).sha256
    );
});

test('Preserve paragraph boundaries', () => {
    assert.equal(
        normalizeMetadataSnapshot(
            fixture()
        ).metadata.abstract,
        fixture().metadata.abstract
    );
});

test('Snapshot deeply immutable', () => {
    const snapshot =
        normalizeMetadataSnapshot(fixture());

    for (const value of [
        snapshot,
        snapshot.metadata,
        snapshot.metadata.keywords,
        snapshot.contributors,
        snapshot.contributors[0]
    ]) {
        assert.ok(Object.isFrozen(value));
    }
});

test('Exclude unrelated fields and credentials', () => {
    const input = fixture();

    input.privateKey = 'secret';
    input.metadata.token = 'secret';
    input.contributors[0].password = 'secret';

    assert.equal(
        encodeMetadataSnapshot(input)
            .json.includes('secret'),
        false
    );
});

test('Preserve multiple explicit contributors', () => {
    const input = fixture();

    input.contributors.push({
        givenName: 'Second Author',
        familyName: '',
        preferredPublicName: 'Second Author',
        email: 'second@example.org'
    });

    assert.equal(
        normalizeMetadataSnapshot(input)
            .contributors.length,
        2
    );
});

test('Reject altered stored metadata', () => {
    const row = stored();

    const changed =
        JSON.parse(row.metadata_json);

    changed.metadata.title = 'Changed title';

    row.metadata_json =
        JSON.stringify(changed);

    assert.throws(
        () => decodeMetadataSnapshot(row),
        {
            code:
                'stored_metadata_checksum_mismatch'
        }
    );
});

for (const [name, mutate] of [
    ['version', f => f.metadataVersion = 2],
    ['job', f => f.jobId = 0],
    ['package hash', f => f.packageSha256 = 'bad'],
    ['configuration hash',
        f => f.configurationSha256 = 'bad'],
    ['empty title', f => f.metadata.title = ' '],
    ['empty abstract', f => f.metadata.abstract = ''],
    ['duplicate keywords',
        f => f.metadata.keywords = ['A', 'A']],
    ['invalid keyword',
        f => f.metadata.keywords = [null]],
    ['invalid section',
        f => f.metadata.sectionId = 0],
    ['invalid outcome',
        f => f.metadata.reviewOutcome = 'pending'],
    ['missing contributors',
        f => f.contributors = []],
    ['invalid contributor',
        f => f.contributors[0].email = 'invalid'],
    ['oversized metadata',
        f => f.metadata.abstract =
            'a'.repeat(2 * 1024 * 1024)]
]) {
    test('Reject invalid ' + name, () => {
        const input = fixture();
        mutate(input);

        assert.throws(
            () => encodeMetadataSnapshot(input)
        );
    });
}

test('Verify package and configuration binding', () => {
    const { state } = databaseFixture();

    const snapshot =
        normalizeMetadataSnapshot(fixture());

    assert.equal(
        verifyMetadataBinding({
            snapshot,
            job: state.job,
            configuration: configurationFixture()
        }),
        snapshot
    );
});

test('Read absent snapshot', async () => {
    const { repository } = databaseFixture();

    assert.equal(
        await repository.read(2),
        null
    );
});

test('Freeze metadata using consistent lock order', async () => {
    const { repository, state } =
        databaseFixture();

    const result =
        await repository.freeze(2, fixture());

    assert.equal(result.created, true);

    assert.deepEqual(state.calls, [
        'job',
        'configuration',
        'metadata',
        'insert'
    ]);

    assert.equal(state.inserts, 1);

    assert.deepEqual(
        await repository.read(2),
        fixture()
    );
});

test('Repeated identical retries insert only once', async () => {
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

test('Reject changed metadata after freezing', async () => {
    const { repository, state } =
        databaseFixture();

    await repository.freeze(2, fixture());

    const changed = fixture();

    changed.metadata.abstract =
        'Changed abstract';

    await assert.rejects(
        repository.freeze(2, changed),
        { code: 'metadata_snapshot_conflict' }
    );

    assert.equal(state.inserts, 1);

    assert.deepEqual(
        await repository.read(2),
        fixture()
    );
});

for (const [name, mutate, code] of [
    [
        'missing job',
        s => s.job = null,
        'metadata_snapshot_job_not_found'
    ],
    [
        'missing configuration',
        s => s.configuration = null,
        'metadata_snapshot_configuration_missing'
    ],
    [
        'changed package',
        s => s.job.package_sha256 = 'b'.repeat(64),
        'metadata_snapshot_job_mismatch'
    ],
    [
        'changed journal',
        s => s.job.journal_id = 8,
        'metadata_snapshot_configuration_mismatch'
    ],
    [
        'changed assigned issue',
        s => s.job.remote_issue_id = '9',
        'metadata_snapshot_configuration_mismatch'
    ],
    [
        'progressed milestone',
        s => s.job.milestone = 'submission_created',
        'metadata_snapshot_job_already_progressed'
    ]
]) {
    test('Reject ' + name, async () => {
        const { repository, state } =
            databaseFixture();

        mutate(state);

        await assert.rejects(
            repository.freeze(2, fixture()),
            { code }
        );

        assert.equal(state.inserts, 0);
    });
}

for (const status of [
    'running',
    'blocked',
    'scheduled',
    'published',
    'settled',
    'cancelled'
]) {
    test('Reject new snapshot for ' + status, async () => {
        const { repository, state } =
            databaseFixture();

        state.job.status = status;

        await assert.rejects(
            repository.freeze(2, fixture()),
            {
                code:
                    'metadata_snapshot_job_already_progressed'
            }
        );

        assert.equal(state.inserts, 0);
    });
}

test('Reject incorrect classification', async () => {
    const { repository } =
        databaseFixture();

    const input = fixture();

    input.metadata.sectionId = 3;

    await assert.rejects(
        repository.freeze(2, input),
        {
            code:
                'metadata_snapshot_classification_mismatch'
        }
    );
});

test('Reject incorrect configuration checksum', async () => {
    const { repository } =
        databaseFixture();

    await assert.rejects(
        repository.freeze(2, {
            ...fixture(),
            configurationSha256: 'b'.repeat(64)
        }),
        {
            code:
                'metadata_snapshot_configuration_mismatch'
        }
    );
});

test('Recover existing snapshot after progression', async () => {
    const { repository, state } =
        databaseFixture();

    await repository.freeze(2, fixture());

    state.job.status = 'running';
    state.job.milestone = 'issue_assigned';
    state.job.remote_issue_id = '1';

    const result =
        await repository.freeze(2, fixture());

    assert.equal(result.created, false);
    assert.equal(state.inserts, 1);
});

test('Reject stored snapshot belonging to another job', async () => {
    const { repository, state } =
        databaseFixture();

    state.metadata = stored({
        ...fixture(),
        jobId: 3
    });

    await assert.rejects(
        repository.read(2),
        { code: 'metadata_snapshot_job_mismatch' }
    );
});
