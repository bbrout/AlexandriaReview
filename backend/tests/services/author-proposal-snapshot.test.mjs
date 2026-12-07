import test from 'node:test';
import assert from 'node:assert/strict';

import {
    createAuthorProposalSnapshot,
    normalizeAuthorProposalSnapshot,
    selectSnapshotJournal,
    verifySnapshotRelationship
} from '../../lib/services/author-proposal-snapshot.js';

const bid = {
    class_code: '500',
    division_code: '520',
    section_code: '523'
};

const ask = {
    turnaround_days: 14,
    max_revisions: 0
};

const astronomy = {
    relationship_id: 14,
    journal_id: 7,
    contract_status: 'active',
    agreed_percent: '10.00',
    categories_json: JSON.stringify({
        class_code: '500',
        division_code: '520',
        section_codes: []
    })
};

function snapshot() {
    return createAuthorProposalSnapshot(
        bid, ask, [astronomy]
    );
}

test('snapshot preserves negotiated review terms', () => {
    const result = snapshot();

    assert.equal(result.turnaround_days, 14);
    assert.equal(result.max_revisions, 0);
});

test('snapshot preserves exact contract identity', () => {
    const selected = selectSnapshotJournal(
        snapshot(), 7
    );

    assert.equal(selected.relationship_id, '14');
    assert.equal(selected.agreed_percent, '10.00');
});

test('snapshot survives JSON round trip', () => {
    const original = snapshot();

    assert.deepEqual(
        normalizeAuthorProposalSnapshot(
            JSON.stringify(original)
        ),
        original
    );
});

test('snapshot is immutable', () => {
    const result = snapshot();

    assert.ok(Object.isFrozen(result));
    assert.ok(Object.isFrozen(result.journals));
    assert.ok(Object.isFrozen(result.journals[0]));
    assert.ok(Object.isFrozen(result.classification));
});

test('zero commission is preserved', () => {
    const result = createAuthorProposalSnapshot(
        bid, ask, [{
            ...astronomy,
            agreed_percent: '0.00'
        }]
    );

    assert.equal(
        result.journals[0].agreed_percent,
        '0.00'
    );
});

test('unnegotiated journal rejected', () => {
    assert.throws(
        () => selectSnapshotJournal(snapshot(), 8),
        /journal_not_in_proposal_snapshot/
    );
});

test('duplicate journal relationships rejected', () => {
    assert.throws(
        () => createAuthorProposalSnapshot(
            bid, ask, [
                astronomy,
                {
                    ...astronomy,
                    relationship_id: 15
                }
            ]
        ),
        /duplicate_snapshot_relationship/
    );
});

test('empty journal snapshot rejected', () => {
    assert.throws(
        () => createAuthorProposalSnapshot(
            bid, ask, []
        ),
        /missing_snapshot_journals/
    );
});

test('invalid review terms rejected', () => {
    for (const terms of [
        { ...ask, turnaround_days: 0 },
        { ...ask, turnaround_days: null },
        { ...ask, max_revisions: -1 },
        { ...ask, max_revisions: null },
        { ...ask, max_revisions: 1.5 }
    ]) {
        assert.throws(
            () => createAuthorProposalSnapshot(
                bid, terms, [astronomy]
            ),
            /invalid_snapshot_review_terms/
        );
    }
});

test('invalid commission rejected', () => {
    for (const value of [
        null, '', '-1', '101', '10.001'
    ]) {
        assert.throws(
            () => createAuthorProposalSnapshot(
                bid, ask, [{
                    ...astronomy,
                    agreed_percent: value
                }]
            ),
            /invalid_snapshot_commission/
        );
    }
});

test('economics cannot authorize astronomy', () => {
    assert.throws(
        () => createAuthorProposalSnapshot(
            bid, ask, [{
                ...astronomy,
                categories_json: JSON.stringify({
                    class_code: '300',
                    division_code: '330',
                    section_codes: []
                })
            }]
        ),
        /snapshot_classification_not_covered/
    );
});

test('exact active relationship verified', () => {
    const result = verifySnapshotRelationship(
        snapshot(), 7, astronomy, bid
    );

    assert.equal(
        result.selected.relationship_id,
        '14'
    );
});

test('replacement contract rejected', () => {
    assert.throws(
        () => verifySnapshotRelationship(
            snapshot(), 7, {
                ...astronomy,
                relationship_id: 99
            }, bid
        ),
        /snapshot_relationship_identity_changed/
    );
});

test('terminated contract rejected', () => {
    assert.throws(
        () => verifySnapshotRelationship(
            snapshot(), 7, {
                ...astronomy,
                contract_status: 'terminated'
            }, bid
        ),
        /snapshot_relationship_not_active/
    );
});

test('changed commission rejected', () => {
    assert.throws(
        () => verifySnapshotRelationship(
            snapshot(), 7, {
                ...astronomy,
                agreed_percent: '12.00'
            }, bid
        ),
        /snapshot_commission_changed/
    );
});

test('changed manuscript classification rejected', () => {
    assert.throws(
        () => verifySnapshotRelationship(
            snapshot(), 7, astronomy, {
                ...bid,
                section_code: '521'
            }
        ),
        /proposal_manuscript_classification_changed/
    );
});

test('changed relationship classification rejected', () => {
    assert.throws(
        () => verifySnapshotRelationship(
            snapshot(), 7, {
                ...astronomy,
                categories_json: JSON.stringify({
                    class_code: '500',
                    division_code: '520',
                    section_codes: ['523']
                })
            }, bid
        ),
        /snapshot_relationship_classification_changed/
    );
});

test('missing historical snapshot fails closed', () => {
    assert.throws(
        () => normalizeAuthorProposalSnapshot(null),
        /invalid_proposal_snapshot_version/
    );
});
