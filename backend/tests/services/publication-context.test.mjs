import {
    encodeMetadataSnapshot
} from '../../lib/publication/metadata-repository.js';

import {
    encodePublicationConfiguration
} from '../../lib/publication/configuration-repository.js';

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    createPublicationContextLoader,
    bindConfiguration
} from '../../lib/services/publication-context.js';

import {
    createJournalContextLoader
} from '../../lib/services/journal-context.js';

const baseUrl =
    'https://journal.example.org/index.php/arj';

function fixture() {
    const calls = [];

    const configuration = {
        configurationVersion: 1,
        integrationType: 'ojs',
        journalId: 7,
        contextId: 1,
        baseUrl,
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

    const inputs = {
        jobId: 2,
        packageSha256: 'a'.repeat(64),
        contractId: 6,
        journalId: 7,
        reviewOutcome: 'acceptable',
        source: '/synthetic/final-package.pdf',
        uploadRoot: '/synthetic',
        record: {
            job_status: 'queued',
            milestone: 'package_prepared',
            remote_issue_id: null,
            review_outcome: 'acceptable'
        }
    };

    const state = {
        stored: null,
        metadataSnapshot: null,
        metadataWrites: 0
    };

    const adapter = {
        integrationType: 'ojs'
    };

    const dependencies = {
        inputLoader: {
            async load(id) {
                assert.equal(id, 2);
                calls.push('inputs');
                return inputs;
            }
        },

        journalLoader: {
            async load(options) {
                calls.push('journal');

                state.journalOptions = options;

                return {
                    journalId: 7,
                    integrationType: 'ojs',
                    baseUrl,
                    adapter,
                    configuration
                };
            }
        },

        configurationRepository: {
            async read(id) {
                assert.equal(id, 2);
                calls.push('read');
                return state.stored;
            },

            async freeze(id, value) {
                assert.equal(id, 2);
                calls.push('freeze');

                state.stored = value;

                return {
                    configuration: value
                };
            }
        },

        metadataRepository: {
            async read(id) {
                assert.equal(id, 2);
                return state.metadataSnapshot;
            },

            async freeze(id, input) {
                assert.equal(id, 2);

                state.metadataWrites++;

                state.metadataSnapshot =
                    encodeMetadataSnapshot(
                        input
                    ).snapshot;

                return {
                    created: true,
                    snapshot:
                        state.metadataSnapshot
                };
            }
        },

        prepareMetadata({ record }) {
            calls.push('metadata');

            return {
                title: 'Synthetic title',
                abstract: 'Synthetic abstract',
                keywords: ['Science'],
                reviewOutcome: record.review_outcome,
                sectionId:
                    record.review_outcome ===
                        'acceptable'
                        ? record.ojs_section_default_id
                        : record.ojs_section_unacceptable_id
            };
        },

        prepareAuthor() {
            calls.push('author');

            return {
                authorText: 'Test Author',
                correspondenceEmail:
                    'author@example.org'
            };
        },

        async buildContributors({ author }) {
            calls.push('contributors');

            return [{
                givenName: 'Test',
                familyName: 'Author',
                preferredPublicName:
                    author.authorText,
                email:
                    author.correspondenceEmail
            }];
        }
    };

    return {
        calls,
        state,
        inputs,
        adapter,
        configuration,
        dependencies
    };
}

test('Assemble complete publication context', async () => {
    const f = fixture();

    const result =
        await createPublicationContextLoader(
            f.dependencies
        ).load(2);

    assert.equal(result.jobId, 2);
    assert.equal(result.contractId, 6);
    assert.equal(result.adapter, f.adapter);
    assert.equal(result.source, f.inputs.source);
    assert.equal(result.sectionId, 1);
    assert.equal(result.genreId, 1);
    assert.equal(result.locale, 'en');
    assert.equal(result.completion.userGroupId, 14);
    assert.equal(result.completion.remoteIssueId, '1');
    assert.equal(result.completion.baseUrl, baseUrl);

    assert.deepEqual(f.calls, [
        'inputs',
        'read',
        'journal',
        'metadata',
        'author',
        'contributors',
        'freeze'
    ]);

    assert.ok(Object.isFrozen(result));
    assert.ok(Object.isFrozen(result.completion));
});

test('Unacceptable review uses correct section', async () => {
    const f = fixture();

    f.inputs.reviewOutcome = 'unacceptable';
    f.inputs.record.review_outcome = 'unacceptable';

    const result =
        await createPublicationContextLoader(
            f.dependencies
        ).load(2);

    assert.equal(result.sectionId, 3);
    assert.equal(result.metadata.sectionId, 3);
    assert.equal(f.state.stored.sectionId, 3);
});

test('Recovery uses frozen issue despite new discovery', async () => {
    const f = fixture();

    f.state.stored = {
        ...f.configuration,
        remoteIssueId: '9'
    };

    f.state.metadataSnapshot =
        encodeMetadataSnapshot({
            metadataVersion: 1,
            jobId: 2,
            packageSha256:
                f.inputs.packageSha256,
            configurationSha256:
                encodePublicationConfiguration(
                    f.state.stored
                ).sha256,
            metadata: {
                title: 'Original title',
                abstract: 'Original abstract',
                keywords: ['Science'],
                sectionId: 1,
                reviewOutcome: 'acceptable'
            },
            contributors: [{
                givenName: 'Test',
                familyName: 'Author',
                preferredPublicName: 'Test Author',
                email: 'author@example.org'
            }]
        }).snapshot;

    f.inputs.record.job_status = 'running';
    f.inputs.record.milestone = 'issue_assigned';
    f.inputs.record.remote_issue_id = '9';

    const result =
        await createPublicationContextLoader(
            f.dependencies
        ).load(2);

    assert.equal(
        result.completion.remoteIssueId,
        '9'
    );

    assert.equal(
        f.state.journalOptions
            .frozenConfiguration.remoteIssueId,
        '9'
    );
});

test('Reject progressed job missing snapshot', async () => {
    const f = fixture();

    f.inputs.record.job_status = 'running';
    f.inputs.record.milestone = 'submission_created';

    await assert.rejects(
        createPublicationContextLoader(
            f.dependencies
        ).load(2),
        { code: 'publication_context_snapshot_missing' }
    );

    assert.equal(
        f.calls.includes('journal'),
        false
    );
});

test('Reject inconsistent frozen journal', () => {
    const f = fixture();

    assert.throws(
        () => bindConfiguration(
            f.inputs,
            {
                ...f.configuration,
                journalId: 8
            }
        ),
        {
            code:
                'publication_context_configuration_mismatch'
        }
    );
});

test('Reject inconsistent frozen classification', () => {
    const f = fixture();

    assert.throws(
        () => bindConfiguration(
            f.inputs,
            {
                ...f.configuration,
                reviewOutcome: 'unacceptable',
                sectionId: 3
            }
        ),
        {
            code:
                'publication_context_configuration_mismatch'
        }
    );
});

test('Reject inconsistent assigned issue', () => {
    const f = fixture();

    f.inputs.record.remote_issue_id = '9';

    assert.throws(
        () => bindConfiguration(
            f.inputs,
            f.configuration
        ),
        {
            code:
                'publication_context_assigned_issue_mismatch'
        }
    );
});

test('Metadata failure does not freeze configuration', async () => {
    const f = fixture();

    f.dependencies.prepareMetadata = () => {
        throw new Error('metadata_failed');
    };

    await assert.rejects(
        createPublicationContextLoader(
            f.dependencies
        ).load(2),
        /metadata_failed/
    );

    assert.equal(
        f.calls.includes('freeze'),
        false
    );
});

test('Reject empty contributors', async () => {
    const f = fixture();

    f.dependencies.buildContributors =
        async () => [];

    await assert.rejects(
        createPublicationContextLoader(
            f.dependencies
        ).load(2),
        {
            code:
                'publication_context_contributors_missing'
        }
    );

    assert.equal(
        f.calls.includes('freeze'),
        false
    );
});

test('Reject inconsistent metadata classification', async () => {
    const f = fixture();

    f.dependencies.prepareMetadata = () => ({
        sectionId: 3,
        reviewOutcome: 'acceptable'
    });

    await assert.rejects(
        createPublicationContextLoader(
            f.dependencies
        ).load(2),
        {
            code:
                'publication_context_metadata_mismatch'
        }
    );
});

test('Snapshot persistence failure prevents execution context', async () => {
    const f = fixture();

    f.dependencies.configurationRepository.freeze =
        async () => {
            throw new Error('snapshot_conflict');
        };

    await assert.rejects(
        createPublicationContextLoader(
            f.dependencies
        ).load(2),
        /snapshot_conflict/
    );
});

test('Reject adapter destination mismatch', async () => {
    const f = fixture();

    f.state.stored = {
        ...f.configuration
    };

    const original =
        f.dependencies.journalLoader.load;

    f.dependencies.journalLoader.load =
        async options => ({
            ...await original(options),
            baseUrl: 'https://other.example.org'
        });

    await assert.rejects(
        createPublicationContextLoader(
            f.dependencies
        ).load(2),
        {
            code:
                'publication_context_adapter_mismatch'
        }
    );
});

function recoveryFixture() {
    const f = fixture();

    const state = {
        adapterCalls: 0,
        discoveryCalls: 0,
        native: {
            contextId: 1,
            locale: 'en',
            authorUserGroupId: 14,
            primaryGenreId: 1,
            sectionIds: [1, 2, 3],
            issues: [
                { id: 1, published: true },
                { id: 2, published: true }
            ]
        }
    };

    const journal = {
        id: 7,
        status: 'active',
        ojs_enabled: 1,
        ojs_auth_method: 'bearer',
        ojs_api_token: 'synthetic-secret',
        ojs_base_url: baseUrl,
        ojs_timeout_ms: 15000
    };

    const loader = createJournalContextLoader({
        db: {
            async execute() {
                return [[journal]];
            }
        },

        adapterFactory() {
            state.adapterCalls++;

            return {
                integrationType: 'ojs',

                async discoverNativeConfiguration() {
                    state.discoveryCalls++;
                    return state.native;
                }
            };
        },

        async discover() {
            assert.fail(
                'Recovery must not select a new configuration'
            );
        }
    });

    return {
        state,
        journal,
        loader,
        configuration: f.configuration
    };
}

test('Frozen recovery does not reselect issue', async () => {
    const f = recoveryFixture();

    const result = await f.loader.load({
        journalId: 7,
        frozenConfiguration: f.configuration
    });

    assert.equal(
        result.configuration.remoteIssueId,
        '1'
    );

    assert.equal(f.state.discoveryCalls, 1);
});

test('Reject changed destination before creating adapter', async () => {
    const f = recoveryFixture();

    f.journal.ojs_base_url =
        'https://other.example.org';

    await assert.rejects(
        f.loader.load({
            journalId: 7,
            frozenConfiguration: f.configuration
        }),
        {
            code:
                'journal_context_frozen_destination_mismatch'
        }
    );

    assert.equal(f.state.adapterCalls, 0);
    assert.equal(f.state.discoveryCalls, 0);
});

for (const [name, mutate, code] of [
    [
        'context',
        n => n.contextId = 2,
        'journal_context_frozen_context_mismatch'
    ],
    [
        'section',
        n => n.sectionIds = [2, 3],
        'journal_context_frozen_parameters_unavailable'
    ],
    [
        'author group',
        n => n.authorUserGroupId = 15,
        'journal_context_frozen_parameters_unavailable'
    ],
    [
        'genre',
        n => n.primaryGenreId = 2,
        'journal_context_frozen_parameters_unavailable'
    ],
    [
        'locale',
        n => n.locale = 'fr',
        'journal_context_frozen_parameters_unavailable'
    ],
    [
        'missing issue',
        n => n.issues = [],
        'journal_context_frozen_issue_unavailable'
    ],
    [
        'unpublished continuous issue',
        n => n.issues[0].published = false,
        'journal_context_frozen_issue_unavailable'
    ]
]) {
    test('Reject changed native ' + name, async () => {
        const f = recoveryFixture();

        mutate(f.state.native);

        await assert.rejects(
            f.loader.load({
                journalId: 7,
                frozenConfiguration: f.configuration
            }),
            { code }
        );
    });
}

test('Scheduled issue may become published during recovery', async () => {
    const f = recoveryFixture();

    const result = await f.loader.load({
        journalId: 7,
        frozenConfiguration: {
            ...f.configuration,
            publishMode: 'issue'
        }
    });

    assert.equal(
        result.configuration.remoteIssueId,
        '1'
    );
});

test('Initial context persists exact metadata', async () => {
    const f = fixture();

    const result =
        await createPublicationContextLoader(
            f.dependencies
        ).load(2);

    assert.equal(f.state.metadataWrites, 1);

    assert.deepEqual(
        result.metadata,
        f.state.metadataSnapshot.metadata
    );

    assert.deepEqual(
        result.completion.contributors,
        f.state.metadataSnapshot.contributors
    );

    assert.equal(
        f.state.metadataSnapshot.packageSha256,
        f.inputs.packageSha256
    );
});

test('Recovery never re-extracts metadata', async () => {
    const f = fixture();

    const first =
        await createPublicationContextLoader(
            f.dependencies
        ).load(2);

    f.inputs.record.job_status = 'running';
    f.inputs.record.milestone = 'metadata_uploaded';

    f.dependencies.prepareMetadata = () => {
        assert.fail('Unexpected metadata extraction');
    };

    f.dependencies.prepareAuthor = () => {
        assert.fail('Unexpected author extraction');
    };

    f.dependencies.buildContributors = () => {
        assert.fail('Unexpected contributor conversion');
    };

    f.dependencies.configurationRepository.freeze =
        async () => {
            assert.fail('Unexpected configuration write');
        };

    const recovered =
        await createPublicationContextLoader(
            f.dependencies
        ).load(2);

    assert.deepEqual(
        recovered.metadata,
        first.metadata
    );

    assert.deepEqual(
        recovered.completion.contributors,
        first.completion.contributors
    );

    assert.equal(f.state.metadataWrites, 1);
});

test('Recover interrupted configuration-only preparation', async () => {
    const f = fixture();

    f.state.stored = {
        ...f.configuration
    };

    const result =
        await createPublicationContextLoader(
            f.dependencies
        ).load(2);

    assert.equal(result.sectionId, 1);
    assert.equal(f.state.metadataWrites, 1);
});

test('Progressed job requires durable metadata', async () => {
    const f = fixture();

    f.state.stored = {
        ...f.configuration
    };

    f.inputs.record.job_status = 'running';
    f.inputs.record.milestone = 'metadata_uploaded';

    await assert.rejects(
        createPublicationContextLoader(
            f.dependencies
        ).load(2),
        {
            code:
                'publication_context_metadata_snapshot_missing'
        }
    );

    assert.equal(f.state.metadataWrites, 0);
});

test('Metadata write failure prevents execution', async () => {
    const f = fixture();

    f.dependencies.metadataRepository.freeze =
        async () => {
            throw new Error('metadata_write_failed');
        };

    await assert.rejects(
        createPublicationContextLoader(
            f.dependencies
        ).load(2),
        /metadata_write_failed/
    );
});

test('Reject metadata bound to different package', async () => {
    const f = fixture();

    const loader =
        createPublicationContextLoader(
            f.dependencies
        );

    await loader.load(2);

    f.inputs.packageSha256 = 'b'.repeat(64);

    await assert.rejects(
        loader.load(2),
        {
            code:
                'metadata_snapshot_job_mismatch'
        }
    );
});

test('Reject metadata bound to changed configuration', async () => {
    const f = fixture();

    const loader =
        createPublicationContextLoader(
            f.dependencies
        );

    await loader.load(2);

    f.state.stored = {
        ...f.state.stored,
        remoteIssueId: '9'
    };

    await assert.rejects(
        loader.load(2),
        {
            code:
                'metadata_snapshot_configuration_mismatch'
        }
    );
});

test('Unacceptable classification survives recovery', async () => {
    const f = fixture();

    f.inputs.reviewOutcome = 'unacceptable';
    f.inputs.record.review_outcome = 'unacceptable';

    const loader =
        createPublicationContextLoader(
            f.dependencies
        );

    const initial = await loader.load(2);

    f.inputs.record.job_status = 'running';
    f.inputs.record.milestone = 'metadata_uploaded';

    const recovered = await loader.load(2);

    assert.equal(initial.sectionId, 3);
    assert.equal(recovered.sectionId, 3);

    assert.deepEqual(
        recovered.metadata,
        initial.metadata
    );

    assert.equal(f.state.metadataWrites, 1);
});
