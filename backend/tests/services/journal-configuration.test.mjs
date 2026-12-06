import test from 'node:test';
import assert from 'node:assert/strict';

import {
    resolveJournalConfiguration
} from '../../lib/publication/journal-configuration.js';

function fixture() {
    return {
        journal: {
            status: 'active',
            ojs_enabled: 1,
            ojs_auth_method: 'bearer',
            ojs_publish_mode: 'continuous',
            ojs_section_default_id: 1,
            ojs_section_unacceptable_id: 3,
            ojs_issue_default_id: null,
            ojs_galley_label_default: 'PDF'
        },
        discovery: {
            locale: 'en',
            authorUserGroupId: 14,
            primaryGenreId: 1,
            sectionIds: [1, 2, 3],
            issues: [
                { id: 1, published: true },
                { id: 2, published: false }
            ]
        },
        job: {}
    };
}

test('Resolve current continuous journal', () => {
    const result =
        resolveJournalConfiguration(fixture());

    assert.deepEqual(result, {
        locale: 'en',
        userGroupId: 14,
        genreId: 1,
        acceptableSectionId: 1,
        unacceptableSectionId: 3,
        remoteIssueId: '1',
        publishMode: 'continuous',
        galleyLabel: 'PDF',
        recoveringAssignedIssue: false
    });

    assert.ok(Object.isFrozen(result));
});

test('Support different journal identifiers', () => {
    const f = fixture();

    f.discovery.locale = 'fr_CA';
    f.discovery.authorUserGroupId = 37;
    f.discovery.primaryGenreId = 19;
    f.discovery.sectionIds = [15, 18];

    f.journal.ojs_section_default_id = 15;
    f.journal.ojs_section_unacceptable_id = 18;

    const result = resolveJournalConfiguration(f);

    assert.equal(result.locale, 'fr_CA');
    assert.equal(result.userGroupId, 37);
    assert.equal(result.genreId, 19);
    assert.equal(result.acceptableSectionId, 15);
    assert.equal(result.unacceptableSectionId, 18);
});

test('Configured continuous issue resolves ambiguity', () => {
    const f = fixture();

    f.discovery.issues.push({
        id: 4,
        published: true
    });

    f.journal.ojs_issue_default_id = 4;

    assert.equal(
        resolveJournalConfiguration(f).remoteIssueId,
        '4'
    );
});

test('Scheduled publication uses designated future issue', () => {
    const f = fixture();

    f.journal.ojs_publish_mode = 'issue';
    f.journal.ojs_issue_default_id = 2;

    assert.equal(
        resolveJournalConfiguration(f).remoteIssueId,
        '2'
    );
});

test('Recovery retains previously assigned issue', () => {
    const f = fixture();

    f.discovery.issues.push({
        id: 4,
        published: true
    });

    f.journal.ojs_issue_default_id = 4;
    f.job.remote_issue_id = '1';

    const result = resolveJournalConfiguration(f);

    assert.equal(result.remoteIssueId, '1');
    assert.equal(result.recoveringAssignedIssue, true);
});

test('Scheduled recovery permits issue now published', () => {
    const f = fixture();

    f.journal.ojs_publish_mode = 'issue';
    f.journal.ojs_issue_default_id = 2;
    f.job.remote_issue_id = '1';

    assert.equal(
        resolveJournalConfiguration(f).remoteIssueId,
        '1'
    );
});

for (const [name, mutate, error] of [
    [
        'inactive journal',
        f => f.journal.status = 'inactive',
        'journal_not_enabled'
    ],
    [
        'disabled integration',
        f => f.journal.ojs_enabled = 0,
        'journal_not_enabled'
    ],
    [
        'unsupported authentication',
        f => f.journal.ojs_auth_method = 'unknown',
        'journal_authentication_not_supported'
    ],
    [
        'unknown publication mode',
        f => f.journal.ojs_publish_mode = 'unknown',
        'invalid_journal_publication_mode'
    ],
    [
        'missing locale',
        f => delete f.discovery.locale,
        'invalid_journal_locale'
    ],
    [
        'invalid locale',
        f => f.discovery.locale = '../en',
        'invalid_journal_locale'
    ],
    [
        'missing author group',
        f => delete f.discovery.authorUserGroupId,
        'invalid_journal_identifier'
    ],
    [
        'invalid genre',
        f => f.discovery.primaryGenreId = 0,
        'invalid_journal_identifier'
    ],
    [
        'missing unacceptable section',
        f => f.discovery.sectionIds = [1, 2],
        'journal_classification_section_missing'
    ],
    [
        'identical classification sections',
        f => f.journal.ojs_section_unacceptable_id = 1,
        'journal_classification_sections_conflict'
    ],
    [
        'missing section inventory',
        f => delete f.discovery.sectionIds,
        'journal_section_inventory_missing'
    ],
    [
        'missing issue inventory',
        f => delete f.discovery.issues,
        'journal_issue_inventory_missing'
    ],
    [
        'ambiguous continuous issue',
        f => f.discovery.issues.push({
            id: 4, published: true
        }),
        'journal_issue_selection_ambiguous'
    ],
    [
        'no published continuous issue',
        f => f.discovery.issues = [
            { id: 2, published: false }
        ],
        'journal_issue_selection_ambiguous'
    ],
    [
        'duplicate issue identity',
        f => f.discovery.issues.push({
            id: '1', published: false
        }),
        'duplicate_journal_issue_identity'
    ],
    [
        'invalid issue status',
        f => f.discovery.issues[0].published = 'false',
        'invalid_journal_issue_state'
    ],
    [
        'missing configured issue',
        f => f.journal.ojs_issue_default_id = 99,
        'configured_journal_issue_missing'
    ],
    [
        'missing assigned issue',
        f => f.job.remote_issue_id = 99,
        'assigned_journal_issue_missing'
    ],
    [
        'unpublished continuous issue',
        f => f.journal.ojs_issue_default_id = 2,
        'continuous_journal_issue_not_published'
    ],
    [
        'scheduled issue not designated',
        f => f.journal.ojs_publish_mode = 'issue',
        'scheduled_journal_issue_required'
    ],
    [
        'scheduled issue already published',
        f => {
            f.journal.ojs_publish_mode = 'issue';
            f.journal.ojs_issue_default_id = 1;
        },
        'scheduled_journal_issue_already_published'
    ],
    [
        'empty galley label',
        f => f.journal.ojs_galley_label_default = ' ',
        'invalid_journal_galley_label'
    ]
]) {
    test('Reject ' + name, () => {
        const f = fixture();

        mutate(f);

        assert.throws(
            () => resolveJournalConfiguration(f),
            { code: error }
        );
    });
}
