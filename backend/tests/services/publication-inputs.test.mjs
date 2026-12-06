import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import {
    mkdtemp,
    mkdir,
    writeFile,
    rm,
    symlink,
    link
} from 'node:fs/promises';

import { tmpdir } from 'node:os';
import path from 'node:path';

import {
    validatePublicationInputs,
    verifyPublicationSource,
    createPublicationInputLoader
} from '../../lib/services/publication-inputs.js';

const pdf = Buffer.from(
    '%PDF-1.4\nSynthetic test package\n%%EOF\n'
);

const sha256 = createHash('sha256')
    .update(pdf)
    .digest('hex');

function fixture() {
    return {
        job_id: '2',
        contract_id: '6',
        author_id: '14',
        reviewer_id: '16',
        submission_id: '10',
        selected_journal_id: '7',
        job_submission_id: '10',
        job_journal_id: '7',
        integration_type: 'ojs',
        integration_identifier:
            'ar-contract-6-submission-10-journal-7',
        job_status: 'queued',
        milestone: 'package_prepared',
        remote_issue_id: null,
        contract_status: 'active',
        escrow_locked: 1,
        settlement_status: 'not_started',
        review_outcome: 'acceptable',
        submission_status: 'reviewed',
        email_verified: 1,
        author_email: 'author@example.org',
        title_storage_path: 'title.pdf',
        abstract_storage_path: 'abstract.pdf',
        names_storage_path: 'names.pdf',
        package_sha256: sha256,
        package_bytes: pdf.length
    };
}

test('Validate trusted publication inputs', () => {
    const result =
        validatePublicationInputs(fixture(), 2);

    assert.equal(result.jobId, 2);
    assert.equal(result.contractId, 6);
    assert.equal(result.authorId, 14);
    assert.equal(result.reviewerId, 16);
    assert.equal(result.submissionId, 10);
    assert.equal(result.journalId, 7);
    assert.equal(result.packageSha256, sha256);
    assert.ok(Object.isFrozen(result));
});

test('Unacceptable review remains eligible', () => {
    const result =
        validatePublicationInputs({
            ...fixture(),
            review_outcome: 'unacceptable'
        }, 2);

    assert.equal(
        result.reviewOutcome,
        'unacceptable'
    );
});

for (const [field, value] of [
    ['job_id', 3],
    ['contract_id', 0],
    ['author_id', '../14'],
    ['reviewer_id', null],
    ['job_submission_id', 11],
    ['job_journal_id', 8],
    ['integration_type', 'unknown'],
    ['integration_identifier', 'incorrect'],
    ['job_status', 'settled'],
    ['job_status', 'blocked'],
    ['contract_status', 'fulfilled'],
    ['escrow_locked', 0],
    ['settlement_status', 'complete'],
    ['review_outcome', null],
    ['submission_status', 'published'],
    ['email_verified', 0],
    ['author_email', ''],
    ['title_storage_path', null],
    ['abstract_storage_path', ''],
    ['names_storage_path', null],
    ['package_sha256', 'incorrect'],
    ['package_bytes', 0],
    ['package_bytes', 32 * 1024 * 1024 + 1]
]) {
    test(
        'Reject invalid ' + field + ': ' + value,
        () => {
            assert.throws(() =>
                validatePublicationInputs({
                    ...fixture(),
                    [field]: value
                }, 2)
            );
        }
    );
}

for (const status of [
    'queued',
    'retry_pending',
    'running',
    'scheduled'
]) {
    test('Permit recoverable state ' + status, () => {
        assert.equal(
            validatePublicationInputs({
                ...fixture(),
                job_status: status
            }, 2).jobId,
            2
        );
    });
}

async function filesystemFixture(t) {
    const root = await mkdtemp(
        path.join(tmpdir(), 'ar-publication-input-')
    );

    t.after(() =>
        rm(root, {
            recursive: true,
            force: true
        })
    );

    const directory = path.join(
        root,
        'authors/14/submissions/10'
    );

    await mkdir(directory, { recursive: true });

    const source = path.join(
        directory,
        'final-package.pdf'
    );

    await writeFile(source, pdf);

    return {
        root,
        directory,
        source,
        inputs:
            validatePublicationInputs(fixture(), 2)
    };
}

test('Verify exact original package', async t => {
    const f = await filesystemFixture(t);

    assert.equal(
        await verifyPublicationSource({
            uploadRoot: f.root,
            inputs: f.inputs
        }),
        f.source
    );
});

test('Reject changed package size', async t => {
    const f = await filesystemFixture(t);

    await writeFile(
        f.source,
        Buffer.concat([pdf, Buffer.from('x')])
    );

    await assert.rejects(
        verifyPublicationSource({
            uploadRoot: f.root,
            inputs: f.inputs
        }),
        { code: 'publication_source_size_mismatch' }
    );
});

test('Reject same-length altered package', async t => {
    const f = await filesystemFixture(t);

    const changed = Buffer.from(pdf);
    changed[10] ^= 1;

    await writeFile(f.source, changed);

    await assert.rejects(
        verifyPublicationSource({
            uploadRoot: f.root,
            inputs: f.inputs
        }),
        {
            code:
                'publication_source_checksum_mismatch'
        }
    );
});

test('Reject non-PDF content', async t => {
    const f = await filesystemFixture(t);

    const changed = Buffer.from(pdf);
    changed.write('OTHER', 0);

    await writeFile(f.source, changed);

    await assert.rejects(
        verifyPublicationSource({
            uploadRoot: f.root,
            inputs: {
                ...f.inputs,
                packageSha256:
                    createHash('sha256')
                        .update(changed)
                        .digest('hex')
            }
        }),
        { code: 'publication_source_not_pdf' }
    );
});

test('Reject symbolic link', async t => {
    const f = await filesystemFixture(t);

    const alternate = path.join(
        f.root,
        'alternate.pdf'
    );

    await writeFile(alternate, pdf);
    await rm(f.source);
    await symlink(alternate, f.source);

    await assert.rejects(
        verifyPublicationSource({
            uploadRoot: f.root,
            inputs: f.inputs
        }),
        { code: 'publication_source_path_invalid' }
    );
});

test('Reject multiply linked package', async t => {
    const f = await filesystemFixture(t);

    await link(
        f.source,
        path.join(f.root, 'duplicate.pdf')
    );

    await assert.rejects(
        verifyPublicationSource({
            uploadRoot: f.root,
            inputs: f.inputs
        }),
        { code: 'publication_source_not_regular' }
    );
});

test('Reject missing package', async t => {
    const f = await filesystemFixture(t);

    await rm(f.source);

    await assert.rejects(
        verifyPublicationSource({
            uploadRoot: f.root,
            inputs: f.inputs
        })
    );
});

test('Load inputs through parameterized SQL', async () => {
    let verified = false;

    const loader =
        createPublicationInputLoader({
            db: {
                async execute(sql, params) {
                    assert.deepEqual(params, [2]);
                    assert.match(sql, /WHERE p.id = \?/);

                    return [[fixture()]];
                }
            },

            async verifySource({ inputs }) {
                verified = true;
                assert.equal(inputs.contractId, 6);

                return '/synthetic/final-package.pdf';
            }
        });

    const result = await loader.load(2);

    assert.equal(verified, true);
    assert.equal(result.jobId, 2);
    assert.equal(
        result.source,
        '/synthetic/final-package.pdf'
    );

    assert.ok(Object.isFrozen(result));
    assert.ok(Object.isFrozen(result.record));
});

test('Reject missing or duplicate records', async () => {
    for (const rows of [
        [],
        [fixture(), fixture()]
    ]) {
        const loader =
            createPublicationInputLoader({
                db: {
                    async execute() {
                        return [rows];
                    }
                },

                async verifySource() {
                    assert.fail(
                        'Unexpected source verification'
                    );
                }
            });

        await assert.rejects(
            loader.load(2),
            {
                code:
                    'publication_input_record_not_unique'
            }
        );
    }
});

test('Reject invalid contract before file access', async () => {
    const loader =
        createPublicationInputLoader({
            db: {
                async execute() {
                    return [[{
                        ...fixture(),
                        escrow_locked: 0
                    }]];
                }
            },

            async verifySource() {
                assert.fail(
                    'Unexpected source verification'
                );
            }
        });

    await assert.rejects(
        loader.load(2),
        {
            code:
                'publication_input_contract_state_invalid'
        }
    );
});
