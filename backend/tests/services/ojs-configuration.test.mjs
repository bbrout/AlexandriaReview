import test from 'node:test';
import assert from 'node:assert/strict';

import {
    validateNativeConfiguration,
    discoverJournalConfiguration
} from '../../lib/publication/ojs-configuration.js';

import {
    createOjsAdapter
} from '../../lib/publication/adapters/ojs.js';

function fixture() {
    return {
        configurationVersion: 1,
        contextId: 1,
        ready: true,
        errors: [],
        locale: 'en',
        authorUserGroupId: 14,
        primaryGenreId: 1,
        sectionIds: [1, 2, 3],
        issues: [
            { id: 1, published: true }
        ]
    };
}

function journal() {
    return {
        status: 'active',
        ojs_enabled: 1,
        ojs_auth_method: 'bearer',
        ojs_publish_mode: 'continuous',
        ojs_section_default_id: 1,
        ojs_section_unacceptable_id: 3,
        ojs_issue_default_id: null
    };
}

function capabilityResponse() {
    return {
        integration: 'alexandriaReview',
        protocol_version: 1,
        publication_configuration: fixture(),
        capabilities: {
            handshake: true,
            galley_schema_extension: true,
            galley_creation: true,
            galley_attachment: true,
            galley_checksum: true,
            idempotent_galley_creation: true,
            idempotent_galley_attachment: true,
            idempotent_submission_creation: true,
            submission_file_attachment: true,
            submission_file_checksum: true,
            idempotent_submission_file_attachment: true,
            automated_publication: false
        }
    };
}

function adapterFixture({
    response = capabilityResponse(),
    status = 200
} = {}) {
    const calls = [];

    const adapter = createOjsAdapter({
        baseUrl:
            'https://journal.example.org/index.php/arj',
        token: 'synthetic-test-token',
        timeoutMs: 5000,

        async fetchImpl(url, options) {
            calls.push({
                url: String(url),
                method: options.method ?? 'GET'
            });

            return new Response(
                JSON.stringify(response),
                {
                    status,
                    headers: {
                        'Content-Type': 'application/json'
                    }
                }
            );
        }
    });

    return { adapter, calls };
}

test('Accept complete native configuration', () => {
    assert.deepEqual(
        validateNativeConfiguration(fixture()),
        fixture()
    );
});

test('Native configuration is immutable', () => {
    const result =
        validateNativeConfiguration(fixture());

    assert.ok(Object.isFrozen(result));
    assert.ok(Object.isFrozen(result.errors));
    assert.ok(Object.isFrozen(result.sectionIds));
    assert.ok(Object.isFrozen(result.issues));
    assert.ok(Object.isFrozen(result.issues[0]));
});

test('Ignore unrelated response fields', () => {
    const result = validateNativeConfiguration({
        ...fixture(),
        untrusted: 'ignored'
    });

    assert.equal(
        Object.hasOwn(result, 'untrusted'),
        false
    );
});

for (const [name, mutate, code] of [
    [
        'unsupported version',
        f => f.configurationVersion = 2,
        'native_configuration_version_unsupported'
    ],
    [
        'invalid context',
        f => f.contextId = 0,
        'native_configuration_context_invalid'
    ],
    [
        'unresolved configuration',
        f => f.ready = false,
        'native_configuration_not_ready'
    ],
    [
        'contradictory readiness',
        f => f.errors = ['ambiguous'],
        'native_configuration_not_ready'
    ],
    [
        'missing author group',
        f => f.authorUserGroupId = null,
        'native_configuration_identifier_invalid'
    ],
    [
        'missing genre',
        f => f.primaryGenreId = null,
        'native_configuration_identifier_invalid'
    ],
    [
        'string identifier',
        f => f.primaryGenreId = '1',
        'native_configuration_identifier_invalid'
    ],
    [
        'invalid locale',
        f => f.locale = '../en',
        'native_configuration_locale_invalid'
    ],
    [
        'empty sections',
        f => f.sectionIds = [],
        'native_configuration_sections_invalid'
    ],
    [
        'duplicate sections',
        f => f.sectionIds = [1, 1, 3],
        'native_configuration_duplicate_sections'
    ],
    [
        'invalid issue state',
        f => f.issues[0].published = 'true',
        'native_configuration_issue_invalid'
    ],
    [
        'duplicate issues',
        f => f.issues.push({
            id: 1, published: false
        }),
        'native_configuration_duplicate_issues'
    ],
    [
        'missing issues',
        f => delete f.issues,
        'native_configuration_issues_invalid'
    ]
]) {
    test('Reject ' + name, () => {
        const f = fixture();
        mutate(f);

        assert.throws(
            () => validateNativeConfiguration(f),
            { code }
        );
    });
}

test('Adapter retrieves native configuration', async () => {
    const { adapter, calls } = adapterFixture();

    assert.deepEqual(
        await adapter.discoverNativeConfiguration(),
        fixture()
    );

    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, 'GET');

    assert.equal(
        calls[0].url,
        'https://journal.example.org/index.php/arj/' +
        'api/v1/submissions/ar-capabilities'
    );
});

test('Resolve configuration through actual adapter', async () => {
    const { adapter } = adapterFixture();

    const result =
        await discoverJournalConfiguration({
            adapter,
            journal: journal(),
            expectedContextId: 1
        });

    assert.equal(result.contextId, 1);
    assert.equal(result.userGroupId, 14);
    assert.equal(result.genreId, 1);
    assert.equal(result.locale, 'en');
    assert.equal(result.remoteIssueId, '1');
    assert.equal(result.acceptableSectionId, 1);
    assert.equal(result.unacceptableSectionId, 3);
});

test('Reject incorrect remote journal context', async () => {
    const { adapter } = adapterFixture();

    await assert.rejects(
        discoverJournalConfiguration({
            adapter,
            journal: journal(),
            expectedContextId: 2
        }),
        {
            code: 'native_configuration_context_mismatch'
        }
    );
});

test('Reject missing native discovery extension', async () => {
    const response = capabilityResponse();

    delete response.publication_configuration;

    const { adapter } = adapterFixture({ response });

    await assert.rejects(
        adapter.discoverNativeConfiguration(),
        {
            code: 'native_configuration_missing'
        }
    );
});

test('Reject incomplete publication capabilities', async () => {
    const response = capabilityResponse();

    response.capabilities.submission_file_checksum =
        false;

    const { adapter } = adapterFixture({ response });

    await assert.rejects(
        adapter.discoverNativeConfiguration(),
        {
            code:
                'journal_publication_capabilities_incomplete'
        }
    );
});

test('Reject unsuccessful authenticated discovery', async () => {
    const { adapter } = adapterFixture({
        status: 403
    });

    await assert.rejects(
        adapter.discoverNativeConfiguration()
    );
});

test('Preserve previously assigned issue through adapter', async () => {
    const response = capabilityResponse();

    response.publication_configuration.issues.push({
        id: 2,
        published: true
    });

    const { adapter } = adapterFixture({ response });

    const result =
        await discoverJournalConfiguration({
            adapter,
            journal: {
                ...journal(),
                ojs_issue_default_id: 2
            },
            job: {
                remote_issue_id: '1'
            }
        });

    assert.equal(result.remoteIssueId, '1');
    assert.equal(result.recoveringAssignedIssue, true);
});
