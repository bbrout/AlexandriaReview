<?php

require '/var/www/journal/tools/bootstrap.php';

$plugin = '/var/www/journal/plugins/generic/alexandriaReview/';

require_once $plugin . 'SubmissionFileQuarantineRecovery.php';
require_once $plugin . 'SubmissionFileQuarantineRepository.php';
require_once $plugin . 'SubmissionFileIdentityRepository.php';

use Illuminate\Support\Facades\DB;
use APP\plugins\generic\alexandriaReview\SubmissionFileQuarantineRecovery;
use APP\plugins\generic\alexandriaReview\SubmissionFileQuarantineRepository;
use APP\plugins\generic\alexandriaReview\SubmissionFileIdentityRepository;

$passed = 0;

function check(bool $condition, string $name): void
{
    global $passed;

    if (!$condition) {
        throw new RuntimeException('FAIL: ' . $name);
    }

    $passed++;
    echo "PASS: $name\n";
}

function snapshot(): string
{
    return DB::table('files')
        ->orderBy('file_id')
        ->get()
        ->toJson();
}

function cleanTransaction(): bool
{
    return DB::transactionLevel() === 0 &&
        !DB::connection()->getPdo()->inTransaction();
}

$recovery = new SubmissionFileQuarantineRecovery();
$quarantine = new SubmissionFileQuarantineRepository();
$identity = new SubmissionFileIdentityRepository();

$root = '/var/ojs_files';

$sid = 51;

$identifier =
    'ar-file-concurrency-test-crash-efcee5f2bbcae7c5';

$operationId = bin2hex(random_bytes(16));

$filename =
    'ar-submission-' .
    bin2hex(random_bytes(16)) .
    '.pdf';

$relative =
    "journals/1/articles/$sid/$filename";

$original = $root . '/' . $relative;

$operation =
    $root . '/ar-quarantine/' . $operationId;

$quarantineRelative =
    "ar-quarantine/$operationId/package.pdf";

$package = $root . '/' . $quarantineRelative;

$manifestPath = $operation . '/manifest.json';

$fixture = $root .
    '/ar-quarantine/' .
    '579a4312b29f17b91eee67c5d22ed4eb/package.pdf';

$baseline = snapshot();

$identityBaseline = DB::table(
    'ar_submission_identities'
)
    ->orderBy('identity_id')
    ->get()
    ->toJson();

$temporaryReferences = [];

function addReference(string $path): int
{
    global $temporaryReferences;

    if (DB::table('files')->where('path', $path)->exists()) {
        throw new RuntimeException(
            'Unexpected existing test reference'
        );
    }

    $id = (int) DB::table('files')->insertGetId([
        'path' => $path,
        'mimetype' => 'application/pdf'
    ]);

    $temporaryReferences[$id] = $path;

    return $id;
}

function removeReference(int $id): void
{
    global $temporaryReferences;

    if (!isset($temporaryReferences[$id])) {
        throw new RuntimeException(
            'Unrecognized temporary reference'
        );
    }

    $path = $temporaryReferences[$id];

    $deleted = DB::table('files')
        ->where('file_id', $id)
        ->where('path', $path)
        ->where('mimetype', 'application/pdf')
        ->delete();

    if ($deleted !== 1) {
        throw new RuntimeException(
            'Temporary reference cleanup failed'
        );
    }

    unset($temporaryReferences[$id]);
}

function classify(
    SubmissionFileQuarantineRecovery $repo,
    string $id,
    string $classification,
    int $originalCount,
    int $quarantineCount
): void {
    $report = $repo->inspect($id);

    check(
        $report['classification'] === $classification,
        "Classification: $classification"
    );

    check(
        $report['original_reference_count'] ===
            $originalCount &&
        $report['quarantine_reference_count'] ===
            $quarantineCount,
        "Correct reference counts: " .
        "$originalCount/$quarantineCount"
    );

    check(
        $report['mode'] === 'report_only',
        'Read-only recovery report'
    );

    check(
        cleanTransaction(),
        'Transaction closed'
    );
}

check(
    cleanTransaction(),
    'Clean initial transaction state'
);

check(
    !file_exists($original) &&
    !is_link($original) &&
    !file_exists($operation) &&
    !is_link($operation),
    'Unique disposable paths'
);

check(
    !DB::table('files')
        ->whereIn('path', [
            $relative,
            $quarantineRelative
        ])
        ->exists(),
    'No existing disposable storage references'
);

if (!mkdir($operation, 0700)) {
    throw new RuntimeException(
        'Operation directory creation failed'
    );
}

try {
    if (!copy($fixture, $original)) {
        throw new RuntimeException(
            'Disposable PDF creation failed'
        );
    }

    clearstatcache(true, $original);

    $stat = lstat($original);

    $evidence = [
        'device' => $stat['dev'],
        'inode' => $stat['ino'],
        'bytes' => $stat['size'],
        'modified_epoch' => $stat['mtime'],
        'sha256' => hash_file('sha256', $original)
    ];

    $manifest = [
        'version' => 1,
        'operation_id' => $operationId,
        'context_id' => 1,
        'integration_identifier' => $identifier,
        'submission_id' => $sid,
        'publication_id' => $sid,
        'original_path' => $relative,
        'quarantine_path' => $quarantineRelative,
        'evidence' => $evidence,
        'reference_count_at_inspection' => 0,
        'prepared_at_utc' => gmdate('c')
    ];

    $json = json_encode(
        $manifest,
        JSON_PRETTY_PRINT |
        JSON_THROW_ON_ERROR
    );

    if (
        file_put_contents($manifestPath, $json) !==
            strlen($json) ||
        !chmod($manifestPath, 0600)
    ) {
        throw new RuntimeException(
            'Manifest creation failed'
        );
    }

    echo "\n=== Disposable baseline ===\n";

    classify(
        $recovery,
        $operationId,
        'prepared_not_moved',
        0,
        0
    );

    echo "\n=== Original-path reference conflict ===\n";

    $originalReference = addReference($relative);

    classify(
        $recovery,
        $operationId,
        'reference_conflict',
        1,
        0
    );

    $caught = null;

    try {
        $quarantine->quarantine(
            1,
            $identifier,
            $sid,
            $sid,
            $filename,
            $evidence,
            0
        );
    } catch (Throwable $e) {
        $caught = $e;
    }

    check(
        $caught !== null &&
        $caught->getMessage() ===
            'ar_quarantine_referenced_file',
        'Quarantine refuses referenced physical file'
    );

    check(
        is_file($original) &&
        hash_file('sha256', $original) ===
            $evidence['sha256'],
        'Referenced PDF preserved'
    );

    check(
        cleanTransaction(),
        'Rejected quarantine transaction closed'
    );

    removeReference($originalReference);

    classify(
        $recovery,
        $operationId,
        'prepared_not_moved',
        0,
        0
    );

    echo "\n=== Quarantine-path reference conflict ===\n";

    if (!rename($original, $package)) {
        throw new RuntimeException(
            'Disposable package rename failed'
        );
    }

    classify(
        $recovery,
        $operationId,
        'moved_unconfirmed',
        0,
        0
    );

    $quarantineReference =
        addReference($quarantineRelative);

    classify(
        $recovery,
        $operationId,
        'reference_conflict',
        0,
        1
    );

    echo "\n=== Simultaneous reference conflicts ===\n";

    $originalReference = addReference($relative);

    classify(
        $recovery,
        $operationId,
        'reference_conflict',
        1,
        1
    );

    check(
        is_file($package) &&
        hash_file('sha256', $package) ===
            $evidence['sha256'],
        'Quarantined package preserved during conflicts'
    );

    removeReference($originalReference);

    classify(
        $recovery,
        $operationId,
        'reference_conflict',
        0,
        1
    );

    removeReference($quarantineReference);

    classify(
        $recovery,
        $operationId,
        'moved_unconfirmed',
        0,
        0
    );

    echo "\n=== Committed attachment protection ===\n";

    $committed = $identity->recover(
        1, $identifier, $sid, $sid
    );

    check(
        $committed !== null &&
        $committed['submission_file_id'] === 153 &&
        $committed['file_id'] === 115 &&
        $committed['bytes'] === 601 &&
        $committed['sha256'] ===
            $evidence['sha256'],
        'Original committed attachment intact'
    );

} finally {
    // Remove only records created by this test.
    foreach (
        array_keys($temporaryReferences) as $id
    ) {
        removeReference($id);
    }

    if (
        DB::table('files')
            ->whereIn('path', [
                $relative,
                $quarantineRelative
            ])
            ->exists()
    ) {
        throw new RuntimeException(
            'Unexpected reference: preserve test files'
        );
    }

    // Remove only the disposable test files.
    foreach ([
        $original,
        $package,
        $manifestPath
    ] as $path) {
        if (is_file($path) || is_link($path)) {
            if (!unlink($path)) {
                throw new RuntimeException(
                    'Disposable file cleanup failed'
                );
            }
        }
    }

    if (!rmdir($operation)) {
        throw new RuntimeException(
            'Disposable directory cleanup failed'
        );
    }
}

echo "\n=== Final durable invariants ===\n";

check(
    snapshot() === $baseline,
    'All native storage records unchanged'
);

check(
    DB::table('ar_submission_identities')
        ->orderBy('identity_id')
        ->get()
        ->toJson() === $identityBaseline,
    'All AR submission identities unchanged'
);

check(
    count($temporaryReferences) === 0,
    'All temporary references removed'
);

foreach ([
    '579a4312b29f17b91eee67c5d22ed4eb',
    'cf5ea891a46751c9ec109f938f391db1'
] as $genuineOperation) {
    classify(
        $recovery,
        $genuineOperation,
        'completed',
        0,
        0
    );
}

check(
    cleanTransaction(),
    'Final transaction state clean'
);

echo "\nTotal reference-conflict checks passed: $passed\n";

echo "QUARANTINE REFERENCE-CONFLICT REGRESSION PASSED\n";
