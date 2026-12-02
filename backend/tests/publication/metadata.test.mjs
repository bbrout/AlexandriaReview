import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
    cleanPdfText,
    stripKnownHeading,
    normalizeTitle,
    normalizeParagraphs,
    buildDeweyKeywords,
    selectJournalSection,
    resolveMetadataPdf,
    preparePublicationMetadata
} from '../../lib/publication/metadata.js';

let passed = 0;

function test(name, operation) {
    operation();
    passed++;
    console.log(`PASS: ${name}`);
}

function rejects(operation, code) {
    assert.throws(
        operation,
        error => error.code === code
    );
}

const temporary = fs.mkdtempSync(
    path.join(os.tmpdir(), 'ar-metadata-test-')
);

try {

    const root = path.join(temporary, 'uploads');
    const directory = path.join(root, 'submission');

    fs.mkdirSync(directory, { recursive: true });

    const titlePath = path.join(directory, 'title.pdf');
    const abstractPath = path.join(directory, 'abstract.pdf');
    const outsidePath = path.join(temporary, 'outside.pdf');

    for (const filename of [
        titlePath,
        abstractPath,
        outsidePath
    ]) {
        fs.writeFileSync(filename, '%PDF-1.7\nTest fixture\n');
    }

    fs.writeFileSync(
        path.join(directory, 'invalid.pdf'),
        'Not a PDF'
    );

    fs.writeFileSync(
        path.join(directory, 'empty.pdf'),
        ''
    );

    fs.symlinkSync(
        outsidePath,
        path.join(directory, 'outside-link.pdf')
    );

    fs.symlinkSync(
        titlePath,
        path.join(directory, 'inside-link.pdf')
    );

    const record = {
        review_outcome: 'acceptable',
        ojs_section_default_id: 7,
        ojs_section_unacceptable_id: 12,
        title_storage_path: 'submission/title.pdf',
        abstract_storage_path: 'submission/abstract.pdf',
        class_name: 'Science',
        division_name: 'Astronomy',
        section_name: 'Galaxies'
    };

    console.log('=== TEXT NORMALIZATION ===');

    const textTests = [
        [
            'Windows line endings normalized',
            () => assert.equal(
                cleanPdfText('First\r\nSecond\rThird'),
                'First\nSecond\nThird'
            )
        ],
        [
            'PDF form feed normalized',
            () => assert.equal(
                cleanPdfText('First\fSecond'),
                'First\nSecond'
            )
        ],
        [
            'Trailing whitespace removed',
            () => assert.equal(
                cleanPdfText('First  \nSecond\t '),
                'First\nSecond'
            )
        ],
        [
            'Unicode preserved',
            () => assert.equal(
                cleanPdfText('Ð α β é'),
                'Ð α β é'
            )
        ],
        [
            'Null text normalized',
            () => assert.equal(cleanPdfText(null), '')
        ],
        [
            'Known title heading removed',
            () => assert.equal(
                stripKnownHeading(
                    'Submission Title\nArticle title',
                    'Submission Title'
                ),
                'Article title'
            )
        ],
        [
            'Heading comparison case insensitive',
            () => assert.equal(
                stripKnownHeading(
                    'ABSTRACT\nArticle abstract',
                    'Abstract'
                ),
                'Article abstract'
            )
        ],
        [
            'Unknown heading preserved',
            () => assert.equal(
                stripKnownHeading(
                    'Introduction\nArticle text',
                    'Abstract'
                ),
                'Introduction\nArticle text'
            )
        ],
        [
            'Partial heading preserved',
            () => assert.equal(
                stripKnownHeading(
                    'Abstract algebra',
                    'Abstract'
                ),
                'Abstract algebra'
            )
        ],
        [
            'Multiline title normalized',
            () => assert.equal(
                normalizeTitle('Galactic\nRotation\nCurves'),
                'Galactic Rotation Curves'
            )
        ],
        [
            'Title whitespace normalized',
            () => assert.equal(
                normalizeTitle(' Galactic   Rotation\tCurves '),
                'Galactic Rotation Curves'
            )
        ],
        [
            'Abstract paragraphs preserved',
            () => assert.equal(
                normalizeParagraphs('First\nline.\n\nSecond.'),
                'First line.\n\nSecond.'
            )
        ],
        [
            'Multiple paragraph separators normalized',
            () => assert.equal(
                normalizeParagraphs('First.\n\n\nSecond.'),
                'First.\n\nSecond.'
            )
        ],
        [
            'Empty abstract normalized',
            () => assert.equal(
                normalizeParagraphs(' \n\n '),
                ''
            )
        ]
    ];

    for (const [name, operation] of textTests) {
        test(name, operation);
    }

    console.log('\n=== DEWEY KEYWORDS ===');

    test('Classification hierarchy preserved', () => {
        assert.deepEqual(
            buildDeweyKeywords(record),
            ['Science', 'Astronomy', 'Galaxies']
        );
    });

    test('Duplicate keywords removed', () => {
        assert.deepEqual(
            buildDeweyKeywords({
                class_name: 'Science',
                division_name: 'Science',
                section_name: 'Galaxies'
            }),
            ['Science', 'Galaxies']
        );
    });

    test('Missing keywords omitted', () => {
        assert.deepEqual(
            buildDeweyKeywords({
                class_name: null,
                division_name: undefined,
                section_name: ' '
            }),
            []
        );
    });

    test('Keyword whitespace normalized', () => {
        assert.deepEqual(
            buildDeweyKeywords({
                class_name: ' Science ',
                division_name: 'Science',
                section_name: ' Galaxies '
            }),
            ['Science', 'Galaxies']
        );
    });

    test('Keyword collection immutable', () => {
        assert.ok(Object.isFrozen(
            buildDeweyKeywords(record)
        ));
    });

    console.log('\n=== JOURNAL SECTION SELECTION ===');

    test('Acceptable classification selects default section', () => {
        assert.equal(selectJournalSection(record), 7);
    });

    test('Unacceptable classification selects alternate section', () => {
        assert.equal(
            selectJournalSection({
                ...record,
                review_outcome: 'unacceptable'
            }),
            12
        );
    });

    test('Database integer string accepted', () => {
        assert.equal(
            selectJournalSection({
                ...record,
                ojs_section_default_id: '7'
            }),
            7
        );
    });

    for (const outcome of [
        null,
        undefined,
        '',
        'pending',
        'rejected',
        'ACCEPTABLE'
    ]) {
        test(`Invalid classification: ${String(outcome)}`, () => {
            rejects(
                () => selectJournalSection({
                    ...record,
                    review_outcome: outcome
                }),
                'publication_invalid_review_outcome'
            );
        });
    }

    for (const section of [
        null,
        undefined,
        '',
        0,
        -1,
        1.5,
        'abc',
        '1.5',
        ' 7 ',
        true,
        Number.MAX_SAFE_INTEGER + 1
    ]) {
        test(`Invalid section: ${String(section)}`, () => {
            rejects(
                () => selectJournalSection({
                    ...record,
                    ojs_section_default_id: section
                }),
                'publication_invalid_journal_section'
            );
        });
    }

    console.log('\n=== FILESYSTEM VALIDATION ===');

    test('Valid metadata PDF resolved', () => {
        assert.equal(
            resolveMetadataPdf(
                root,
                record.title_storage_path
            ),
            titlePath
        );
    });

    test('Internal symbolic link resolved', () => {
        assert.equal(
            resolveMetadataPdf(
                root,
                'submission/inside-link.pdf'
            ),
            titlePath
        );
    });

    const invalidPaths = [
        [
            'Missing path',
            undefined,
            'publication_invalid_metadata_path'
        ],
        [
            'Empty path',
            '',
            'publication_invalid_metadata_path'
        ],
        [
            'Absolute path',
            titlePath,
            'publication_invalid_metadata_path'
        ],
        [
            'Null byte in path',
            'submission/title.pdf\0',
            'publication_invalid_metadata_path'
        ],
        [
            'Parent directory traversal',
            '../outside.pdf',
            'publication_metadata_path_outside_root'
        ],
        [
            'External symbolic link',
            'submission/outside-link.pdf',
            'publication_metadata_path_outside_root'
        ],
        [
            'Missing file',
            'submission/missing.pdf',
            'publication_metadata_file_unavailable'
        ],
        [
            'Directory instead of file',
            'submission',
            'publication_invalid_metadata_file'
        ],
        [
            'Empty PDF',
            'submission/empty.pdf',
            'publication_invalid_metadata_file'
        ],
        [
            'Invalid PDF signature',
            'submission/invalid.pdf',
            'publication_invalid_metadata_pdf'
        ]
    ];

    for (const [name, storagePath, code] of invalidPaths) {
        test(name, () => {
            rejects(
                () => resolveMetadataPdf(root, storagePath),
                code
            );
        });
    }

    test('Relative upload root rejected', () => {
        rejects(
            () => resolveMetadataPdf(
                'uploads',
                record.title_storage_path
            ),
            'publication_invalid_metadata_path'
        );
    });

    console.log('\n=== COMPLETE METADATA PREPARATION ===');

    function extractText(filename) {
        if (filename === titlePath) {
            return 'Submission Title\nGalactic Rotation Curves';
        }

        if (filename === abstractPath) {
            return 'Abstract\nFirst paragraph.\n\nSecond paragraph.';
        }

        throw new Error('Unexpected extraction path');
    }

    function prepare(overrides = {}) {
        return preparePublicationMetadata({
            record,
            uploadRoot: root,
            extractText,
            ...overrides
        });
    }

    test('Complete metadata prepared correctly', () => {
        assert.deepEqual(prepare(), {
            title: 'Galactic Rotation Curves',
            abstract: 'First paragraph.\n\nSecond paragraph.',
            keywords: ['Science', 'Astronomy', 'Galaxies'],
            sectionId: 7,
            reviewOutcome: 'acceptable'
        });
    });

    test('Unacceptable metadata uses configured section', () => {
        const result = prepare({
            record: {
                ...record,
                review_outcome: 'unacceptable'
            }
        });

        assert.equal(result.sectionId, 12);
        assert.equal(result.reviewOutcome, 'unacceptable');
    });

    test('Prepared metadata immutable', () => {
        const result = prepare();

        assert.ok(Object.isFrozen(result));
        assert.ok(Object.isFrozen(result.keywords));
    });

    test('Missing record rejected', () => {
        rejects(
            () => prepare({ record: null }),
            'publication_invalid_metadata_input'
        );
    });

    test('Invalid extractor rejected', () => {
        rejects(
            () => prepare({ extractText: null }),
            'publication_invalid_metadata_input'
        );
    });

    test('Empty extracted title rejected', () => {
        rejects(
            () => prepare({
                extractText: filename =>
                    filename === titlePath
                        ? 'Submission Title'
                        : extractText(filename)
            }),
            'publication_empty_title'
        );
    });

    test('Empty extracted abstract rejected', () => {
        rejects(
            () => prepare({
                extractText: filename =>
                    filename === abstractPath
                        ? 'Abstract'
                        : extractText(filename)
            }),
            'publication_empty_abstract'
        );
    });

    test('Both paths validated before extraction', () => {
        let calls = 0;

        rejects(
            () => prepare({
                record: {
                    ...record,
                    abstract_storage_path: 'missing.pdf'
                },
                extractText: () => {
                    calls++;
                    return 'Unexpected extraction';
                }
            }),
            'publication_metadata_file_unavailable'
        );

        assert.equal(calls, 0);
    });

    test('Invalid classification prevents extraction', () => {
        let calls = 0;

        rejects(
            () => prepare({
                record: {
                    ...record,
                    review_outcome: null
                },
                extractText: () => {
                    calls++;
                    return 'Unexpected extraction';
                }
            }),
            'publication_invalid_review_outcome'
        );

        assert.equal(calls, 0);
    });

} finally {
    fs.rmSync(temporary, {
        recursive: true,
        force: true
    });
}

console.log(`\nALL ${passed} PUBLICATION METADATA TESTS PASSED`);
