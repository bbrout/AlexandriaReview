import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
    prepareAuthorMetadata
} from '../../lib/publication/metadata.js';

const root = fs.mkdtempSync(
    path.join(os.tmpdir(), 'ar-author-metadata-')
);

let passed = 0;

function check(condition, description) {
    assert.ok(condition, description);
    passed++;
    console.log('PASS:', description);
}

try {
    fs.writeFileSync(
        path.join(root, 'names.pdf'),
        '%PDF-1.4\nSynthetic fixture'
    );

    const record = {
        names_storage_path: 'names.pdf',
        author_email: 'correspondence@example.org'
    };

    const authorText = [
        'Jane Example',
        'University A',
        '',
        'John Example',
        'University B'
    ].join('\n');

    const input = {
        record,
        uploadRoot: root,
        extractText: () =>
            'Author Names and Affiliations\n' +
            authorText
    };

    const result = prepareAuthorMetadata(input);

    check(
        result.authorText === authorText,
        'Complete author information preserved'
    );

    check(
        result.authorText.indexOf('Jane Example') <
        result.authorText.indexOf('John Example'),
        'Original author order preserved'
    );

    check(
        result.authorText.includes('University A') &&
        result.authorText.includes('University B'),
        'Original affiliations preserved'
    );

    check(
        result.correspondenceEmail ===
            record.author_email,
        'Registered author email used'
    );

    const supplied = prepareAuthorMetadata({
        ...input,
        record: {
            ...record,
            submission_email: 'submitted@example.org'
        }
    });

    check(
        supplied.correspondenceEmail ===
            record.author_email,
        'AR registered author email remains authoritative'
    );

    check(
        Object.isFrozen(result),
        'Metadata result immutable'
    );

    assert.throws(
        () => prepareAuthorMetadata({
            ...input,
            extractText: () =>
                'Author Names and Affiliations'
        }),
        /publication_empty_author_information/
    );

    check(true, 'Empty author information rejected');

    for (const email of [
        '',
        'invalid',
        'a@',
        'a@example.org\nb@example.org'
    ]) {
        assert.throws(
            () => prepareAuthorMetadata({
                ...input,
                record: {
                    ...record,
                    author_email: email
                }
            }),
            /publication_invalid_author_email/
        );

        check(true, 'Invalid correspondence email rejected');
    }

    assert.throws(
        () => prepareAuthorMetadata({
            ...input,
            record: {
                ...record,
                names_storage_path: '../names.pdf'
            }
        }),
        /publication_metadata_path_outside_root/
    );

    check(true, 'External metadata path rejected');

    assert.throws(
        () => prepareAuthorMetadata({
            ...input,
            record: {
                ...record,
                names_storage_path: 'missing.pdf'
            }
        }),
        /publication_metadata_file_unavailable/
    );

    check(true, 'Missing author document rejected');

    console.log(
        'ALL ' + passed +
        ' AUTHOR METADATA TESTS PASSED'
    );

} finally {
    fs.rmSync(root, {
        recursive: true,
        force: true
    });
}
