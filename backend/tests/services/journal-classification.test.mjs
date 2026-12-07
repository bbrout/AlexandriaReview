import test from 'node:test';
import assert from 'node:assert/strict';

import {
    normalizeClassification,
    classificationKey,
    classificationsOverlap,
    classificationCovers,
    negotiateClassification,
    selectJournalRelationship
} from '../../lib/services/journal-classification.js';

const astronomy = (...sections) => ({
    class_code: '500',
    division_code: '520',
    section_codes: sections
});

const economics = (...sections) => ({
    class_code: '300',
    division_code: '330',
    section_codes: sections
});

const relationship = (id, categories, status = 'active') => ({
    id,
    contract_status: status,
    categories_json: JSON.stringify(categories)
});

test('canonical section ordering', () => {
    assert.deepEqual(
        normalizeClassification(astronomy('523', '521', '523')),
        astronomy('521', '523')
    );
});

test('equivalent classifications have identical keys', () => {
    assert.equal(
        classificationKey(astronomy('523', '521')),
        classificationKey(astronomy('521', '523'))
    );
});

test('classification snapshot is immutable', () => {
    const c = normalizeClassification(astronomy('523'));
    assert.ok(Object.isFrozen(c));
    assert.ok(Object.isFrozen(c.section_codes));
});

test('different classes do not overlap', () => {
    assert.equal(
        classificationsOverlap(astronomy(), economics()),
        false
    );
});

test('different divisions do not overlap', () => {
    assert.equal(
        classificationsOverlap(astronomy(), {
            class_code: '500',
            division_code: '530',
            section_codes: []
        }),
        false
    );
});

test('disjoint sections do not overlap', () => {
    assert.equal(
        classificationsOverlap(
            astronomy('521'),
            astronomy('523')
        ),
        false
    );
});

test('identical sections overlap', () => {
    assert.ok(
        classificationsOverlap(
            astronomy('523'),
            astronomy('523')
        )
    );
});

test('partially overlapping sections detected', () => {
    assert.ok(
        classificationsOverlap(
            astronomy('521', '523'),
            astronomy('522', '523')
        )
    );
});

test('whole division overlaps restricted sections', () => {
    assert.ok(
        classificationsOverlap(
            astronomy(),
            astronomy('523')
        )
    );
});

test('overlap is symmetric', () => {
    assert.ok(
        classificationsOverlap(
            astronomy('523'),
            astronomy()
        )
    );
});

test('whole division covers manuscript section', () => {
    assert.ok(
        classificationCovers(
            astronomy(),
            astronomy('523')
        )
    );
});

test('restricted contract covers exact section', () => {
    assert.ok(
        classificationCovers(
            astronomy('521', '523'),
            astronomy('523')
        )
    );
});

test('restricted contract excludes other section', () => {
    assert.equal(
        classificationCovers(
            astronomy('521'),
            astronomy('523')
        ),
        false
    );
});

test('restricted contract cannot cover whole division', () => {
    assert.equal(
        classificationCovers(
            astronomy('523'),
            astronomy()
        ),
        false
    );
});

test('economics cannot cover astronomy', () => {
    assert.equal(
        classificationCovers(
            economics(),
            astronomy('523')
        ),
        false
    );
});

test('unrestricted ARJ inherits reviewer classification', () => {
    assert.deepEqual(
        negotiateClassification({
            class_code: '500',
            division_code: '520',
            section_code1: '523'
        }, {
            class_code: '',
            division_code: ''
        }),
        astronomy('523')
    );
});

test('negotiation uses section intersection', () => {
    assert.deepEqual(
        negotiateClassification({
            class_code: '500',
            division_code: '520',
            section_code1: '521',
            section_code2: '523'
        }, {
            class_code: '500',
            division_code: '520',
            section_code1: '523'
        }),
        astronomy('523')
    );
});

test('incompatible negotiation rejected', () => {
    assert.throws(() =>
        negotiateClassification(
            astronomy(),
            economics()
        )
    );
});

test('select exact astronomy relationship', () => {
    const selected = selectJournalRelationship([
        relationship(13, economics()),
        relationship(14, astronomy())
    ], astronomy('523'));

    assert.equal(selected.id, 14);
});

test('select exact economics relationship', () => {
    const selected = selectJournalRelationship([
        relationship(13, economics()),
        relationship(14, astronomy())
    ], economics('331'));

    assert.equal(selected.id, 13);
});

test('select between disjoint sections', () => {
    const selected = selectJournalRelationship([
        relationship(14, astronomy('521')),
        relationship(15, astronomy('523'))
    ], astronomy('523'));

    assert.equal(selected.id, 15);
});

test('terminated relationship excluded', () => {
    assert.throws(() =>
        selectJournalRelationship([
            relationship(12, astronomy(), 'terminated'),
            relationship(13, economics())
        ], astronomy('523')),
        /journal_classification_not_covered/
    );
});

test('ambiguous commission relationship rejected', () => {
    assert.throws(() =>
        selectJournalRelationship([
            relationship(14, astronomy()),
            relationship(15, astronomy('523'))
        ], astronomy('523')),
        /journal_classification_ambiguous/
    );
});

test('malformed stored classification rejected', () => {
    assert.throws(() =>
        normalizeClassification('{invalid')
    );
});

test('missing section array rejected', () => {
    assert.throws(() =>
        normalizeClassification({
            class_code: '500',
            division_code: '520'
        })
    );
});

test('missing division rejected', () => {
    assert.throws(() =>
        normalizeClassification({
            class_code: '500',
            division_code: null,
            section_codes: []
        })
    );
});

test('invalid section code rejected', () => {
    assert.throws(() =>
        normalizeClassification(astronomy(null))
    );
});
