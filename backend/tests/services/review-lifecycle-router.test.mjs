import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(
    new URL(
        '../../routes/reviewerReviewRoutes.js',
        import.meta.url
    ),
    'utf8'
);

const start = source.indexOf(
    'router.post("/reviewer/reviews/:contractId/request-revision"'
);

const end = source.indexOf(
    'router.get("/reviewer/reviews/:contractId/final-review/context"',
    start
);

assert.ok(start >= 0 && end > start);

const section = source.slice(start, end);

test('Revision request uses shared lifecycle', () => {
    assert.match(
        section,
        /await reviewLifecycle\.mutate\(\{/
    );

    assert.match(
        section,
        /operation: "request_revision"/
    );
});

test('Revision event uses transaction connection', () => {
    assert.match(
        section,
        /connection\.execute\(\s*`INSERT INTO author_reviewer_contract_events/
    );
});

test('Revision counter uses transaction connection', () => {
    assert.match(
        section,
        /connection\.execute\(\s*`UPDATE author_reviewer_contracts/
    );
});

test('Independent database writes removed', () => {
    assert.doesNotMatch(section, /await q\(/);
});

test('Revision update checks current state', () => {
    assert.match(
        section,
        /AND contract_status = 'active'/
    );

    assert.match(
        section,
        /AND review_outcome IS NULL/
    );

    assert.match(
        section,
        /AND current_revision = \?/
    );
});

test('Notification follows transaction completion', () => {
    assert.ok(
        section.indexOf(
            'const { c, nextRevision } = result;'
        ) <
        section.indexOf('await sendMail(')
    );

    assert.match(
        section,
        /catch \(notificationError\)/
    );
});

test('Uncertain commit explicitly reported', () => {
    assert.match(
        section,
        /PUBLICATION_COMMIT_OUTCOME_UNKNOWN/
    );

    assert.match(
        section,
        /revision_commit_outcome_unknown/
    );
});

const authorSource = readFileSync(
    new URL(
        '../../routes/authorSubmissionsRoutes.js',
        import.meta.url
    ),
    'utf8'
);

const authorStart = authorSource.search(/router\.post\(\s*"\/revisions\/upload"/);

assert.ok(authorStart >= 0);

const authorSection = authorSource.slice(authorStart);

test('Author upload uses shared lifecycle', () => {
    assert.match(
        authorSection,
        /await reviewLifecycle\.mutate\(\{/
    );

    assert.match(
        authorSection,
        /operation: "upload_revision"/
    );
});

test('Revision files have unique names', () => {
    assert.match(
        authorSection,
        /const suffix = revisionUUID\(\)/
    );

    assert.match(
        authorSection,
        /fs\.openSync\(\s*destination,\s*"wx"/
    );
});

test('Revision storage identity enforced', () => {
    assert.match(
        authorSection,
        /actualDir !== expectedDir/
    );
});

test('Revision PDF contents checked', () => {
    assert.match(
        authorSection,
        /"%PDF-"/
    );
});

test('Revision files flushed before database update', () => {
    const flush = authorSection.indexOf(
        'fs.fsyncSync(dirFd)'
    );

    const update = authorSection.indexOf(
        'UPDATE submissions'
    );

    assert.ok(flush >= 0 && update > flush);
});

test('Revision submission update transactional', () => {
    assert.match(
        authorSection,
        /connection\.execute\(\s*`UPDATE submissions/
    );
});

test('Author revision event transactional', () => {
    assert.match(
        authorSection,
        /connection\.execute\(\s*`INSERT INTO author_reviewer_contract_events/
    );
});

test('Author revision deadline transactional', () => {
    assert.match(
        authorSection,
        /connection\.execute\(\s*`UPDATE author_reviewer_contracts/
    );
});

test('Author revision uncertain commit handled', () => {
    assert.match(
        authorSection,
        /PUBLICATION_COMMIT_OUTCOME_UNKNOWN/
    );
});

test('Author revision notification failure isolated', () => {
    assert.match(
        authorSection,
        /catch \(notificationError\)/
    );
});

test('Superseded revision cleanup follows confirmed commit', () => {
    const committed = authorSection.indexOf(
        '} = result;'
    );

    const cleanup = authorSection.indexOf(
        'await reviewLifecycle.cleanupRevision('
    );

    assert.ok(committed >= 0 && cleanup > committed);
});

test('Cleanup failure does not invalidate revision', () => {
    assert.match(
        authorSection,
        /catch \(cleanupError\)/
    );

    assert.match(
        authorSection,
        /Revision cleanup deferred/
    );
});

const finalStart = source.indexOf(
    'router.post("/reviewer/reviews/:contractId/final-review"'
);

const finalEnd = source.indexOf(
    'router.post("/reviewer/reviews/:contractId/ojs-publish"',
    finalStart
);

assert.ok(finalStart >= 0 && finalEnd > finalStart);

const finalSection = source.slice(finalStart, finalEnd);

test('Final review uses shared lifecycle', () => {
    assert.match(
        finalSection,
        /await reviewLifecycle\.mutate\(\{/
    );

    assert.match(
        finalSection,
        /operation: "final_review"/
    );
});

test('Final review uses private staging directory', () => {
    assert.match(
        finalSection,
        /"\.final-review-" \+ finalPackageUUID\(\)/
    );
});

test('Final review verifies source directory', () => {
    assert.match(
        finalSection,
        /submissionDir !== expectedDir/
    );

    assert.match(
        finalSection,
        /fs\.realpathSync\(source\) !== source/
    );
});

test('Package SHA-256 calculated from actual bytes', () => {
    assert.match(
        finalSection,
        /finalPackageHash\("sha256"\)\s*\.update\(packageBuffer\)/
    );
});

test('Package size bounded', () => {
    assert.match(
        finalSection,
        /packageStats\.size > 32 \* 1024 \* 1024/
    );
});

test('Package files flushed before final event', () => {
    const flush = finalSection.indexOf(
        'fs.fsyncSync(directoryFd)'
    );

    const event = finalSection.indexOf(
        'INSERT INTO author_reviewer_contract_events'
    );

    assert.ok(flush >= 0 && event > flush);
});

test('Final review event uses transaction connection', () => {
    assert.match(
        finalSection,
        /connection\.execute\(\s*`INSERT INTO author_reviewer_contract_events/
    );
});

test('Classification uses transaction connection', () => {
    assert.match(
        finalSection,
        /connection\.execute\(\s*`UPDATE author_reviewer_contracts/
    );
});

test('Submission state updated transactionally', () => {
    assert.match(
        finalSection,
        /connection\.execute\(\s*`UPDATE submissions/
    );
});

test('Publication job uses same transaction', () => {
    assert.match(
        finalSection,
        /repository\.createJobInTransaction\(\s*connection,/
    );
});

test('Publication identity derived from contract', () => {
    assert.ok(
        finalSection.includes(
            'ar-contract-${contractId}-submission-${submissionId}-journal-${journalId}'
        )
    );
});

test('Publication job follows final review event', () => {
    assert.ok(
        finalSection.indexOf(
            'INSERT INTO author_reviewer_contract_events'
        ) <
        finalSection.indexOf(
            'repository.createJobInTransaction('
        )
    );
});

test('Publication queue identity returned', () => {
    assert.match(
        finalSection,
        /publication_job_id: publication\.job\.id/
    );

    assert.match(
        finalSection,
        /publication_status: "queued"/
    );
});

test('Only reviewer lookup remains outside transaction', () => {
    assert.equal(
        [...finalSection.matchAll(/await q\(/g)].length,
        1
    );
});

test('Uncertain final review commit reported', () => {
    assert.match(
        finalSection,
        /PUBLICATION_COMMIT_OUTCOME_UNKNOWN/
    );
});

test('Staging cleanup preserves installed package', () => {
    assert.match(
        finalSection,
        /fs\.rmSync\(stage,/
    );

    assert.doesNotMatch(
        finalSection,
        /fs\.(?:unlinkSync|rmSync)\(installed/
    );
});
