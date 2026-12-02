import assert from 'node:assert/strict';

import {
    createOjsAdapter
} from '../../lib/publication/adapters/ojs.js';

const sha256 = 'a'.repeat(64);

const input = {
    integrationIdentifier: 'ar-promotion-test',
    remoteSubmissionId: '47',
    remotePublicationId: '47',
    originalSubmissionFileId: '148',
    remoteSubmissionFileId: '148',
    remoteStorageFileId: '110',
    sha256,
    bytes: 601
};

let passed = 0;

function pass(message) {
    passed++;
    console.log('PASS:', message);
}

function fixture(options = {}) {
    let stage = options.stage ?? 1;
    let copies = 0;

    const files = [
        {
            id: 148,
            fileId: 110,
            submissionId: 47,
            fileStage: 2
        }
    ];

    if (options.copyediting) {
        files.push({
            id: 157,
            fileId: 110,
            submissionId: 47,
            fileStage: 6
        });
    }

    if (options.production) {
        files.push({
            id: 158,
            fileId: 110,
            submissionId: 47,
            fileStage: 11
        });
    }

    if (options.duplicate) {
        files.push({
            id: 160,
            fileId: 110,
            submissionId: 47,
            fileStage: 6
        });
    }

    function response(data, status = 200) {
        return new Response(JSON.stringify(data), {
            status,
            headers: {
                'Content-Type': 'application/json'
            }
        });
    }

    const adapter = createOjsAdapter({
        baseUrl: 'https://journal.example.org/index.php/arj/',
        token: 'synthetic-token',

        fetchImpl: async (url, request) => {
            const u = new URL(url);
            const p = u.pathname;

            if (p.endsWith('/capabilities')) {
                return response({
                    protocol_version: 1,
                    capabilities: {
                        galley_creation: true,
                        galley_attachment: true,
                        galley_checksum: true,
                        idempotent_galley_creation: true,
                        idempotent_galley_attachment: true,
                        submission_creation: true,
                        idempotent_submission_creation: true,
                        submission_file_attachment: true,
                        submission_file_checksum: true,
                        idempotent_submission_file_attachment: true,
                        automated_publication: false
                    }
                });
            }

            if (p.endsWith('/ar-submission-file/checksum')) {
                return response({
                    submission_id: 47,
                    publication_id: 47,
                    ar_identifier: input.integrationIdentifier,
                    submission_file_id: 148,
                    file_id: 110,
                    sha256: options.badHash
                        ? 'b'.repeat(64)
                        : sha256,
                    bytes: 601,
                    created: false
                });
            }

            if (p.endsWith('/submissions/47')) {
                return response({
                    id: 47,
                    currentPublicationId: 47,
                    stageId: stage,
                    status: options.status ?? 1,
                    submissionProgress: '',
                    dateSubmitted: '2026-12-01 12:00:00'
                });
            }

            if (p.endsWith('/files')) {
                const target = Number(
                    u.searchParams.get('fileStages')
                );

                return response(
                    files.filter(f => f.fileStage === target)
                );
            }

            if (p.endsWith('/copy')) {
                copies++;

                const target = Number(
                    request.body.get('toFileStage')
                );

                const file = {
                    id: target === 6 ? 157 : 158,
                    fileId: 110,
                    submissionId: 47,
                    fileStage: target
                };

                if (!options.missingReadback) {
                    files.push(file);
                }

                if (options.lostResponse) {
                    throw new Error('Synthetic lost response');
                }

                return response(file);
            }

            throw new Error('Unexpected fixture endpoint: ' + p);
        }
    });

    return {
        adapter,
        copies: () => copies
    };
}

{
    const f = fixture();

    const result =
        await f.adapter.promoteToCopyediting(input);

    assert.equal(result.remoteSubmissionFileId, '157');
    assert.equal(result.remoteStorageFileId, '110');
    assert.equal(result.fileStage, 6);
    assert.equal(result.verified, true);
    assert.equal(result.recovered, false);
    assert.equal(f.copies(), 1);

    pass('Copyediting promotion independently verified');

    const replay =
        await f.adapter.promoteToCopyediting(input);

    assert.equal(replay.recovered, true);
    assert.equal(replay.remoteSubmissionFileId, '157');
    assert.equal(f.copies(), 1);

    pass('Copyediting replay creates no duplicate');
}

{
    const f = fixture({
        stage: 4,
        copyediting: true
    });

    const productionInput = {
        ...input,
        remoteSubmissionFileId: '157'
    };

    const result =
        await f.adapter.promoteToProduction(productionInput);

    assert.equal(result.remoteSubmissionFileId, '158');
    assert.equal(result.fileStage, 11);
    assert.equal(result.verified, true);

    pass('Production promotion independently verified');

    const replay =
        await f.adapter.promoteToProduction(productionInput);

    assert.equal(replay.recovered, true);
    assert.equal(f.copies(), 1);

    pass('Production replay creates no duplicate');
}

{
    const f = fixture({
        stage: 5,
        copyediting: true,
        production: true
    });

    assert.equal(
        (await f.adapter.promoteToCopyediting(input)).recovered,
        true
    );

    assert.equal(
        (await f.adapter.promoteToProduction({
            ...input,
            remoteSubmissionFileId: '157'
        })).recovered,
        true
    );

    assert.equal(f.copies(), 0);

    pass('Both promotions recovered after editorial advancement');
}

for (const [options, description] of [
    [{ badHash: true }, 'Incorrect original checksum rejected'],
    [{ status: 3 }, 'Published submission mutation prevented'],
    [{ stage: 3 }, 'Unexpected workflow stage rejected'],
    [{ stage: 4 }, 'Missing earlier promotion not recreated'],
    [
        { copyediting: true, duplicate: true },
        'Duplicate promoted files rejected'
    ]
]) {
    const f = fixture(options);

    await assert.rejects(
        () => f.adapter.promoteToCopyediting(input)
    );

    assert.equal(f.copies(), 0);

    pass(description);
}

{
    const f = fixture({ missingReadback: true });

    await assert.rejects(
        () => f.adapter.promoteToCopyediting(input),
        error => error.outcomeUnknown === true
    );

    pass('Missing independent readback preserves uncertainty');
}

{
    const f = fixture({ lostResponse: true });

    await assert.rejects(
        () => f.adapter.promoteToCopyediting(input),
        error => error.outcomeUnknown === true
    );

    const replay =
        await f.adapter.promoteToCopyediting(input);

    assert.equal(replay.recovered, true);
    assert.equal(f.copies(), 1);

    pass('Lost mutation response recovered without duplication');
}

{
    const f = fixture();

    await assert.rejects(
        () => f.adapter.promoteToCopyediting({
            ...input,
            remoteStorageFileId: '../110'
        })
    );

    assert.equal(f.copies(), 0);

    pass('Unsafe storage identifier rejected');
}

console.log(
    'ALL ' + passed + ' FILE PROMOTION TESTS PASSED'
);
