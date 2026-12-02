<?php

require '/var/www/journal/tools/bootstrap.php';

require_once '/var/www/journal/plugins/generic/alexandriaReview/SubmissionFileQuarantineRecovery.php';

use Illuminate\Support\Facades\DB;
use APP\plugins\generic\alexandriaReview\SubmissionFileQuarantineRecovery;

$repo = new SubmissionFileQuarantineRecovery();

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

function reject(
    callable $operation,
    string $expected
): void {
    try {
        $operation();
    } catch (Throwable $e) {
        check(
            $e->getMessage() === $expected,
            "Expected rejection: $expected"
        );

        return;
    }

    throw new RuntimeException(
        'Expected rejection did not occur'
    );
}

$root = '/var/ojs_files';

$quarantine = $root . '/ar-quarantine';

$baselineFiles = DB::table('files')
    ->orderBy('file_id')
    ->get()
    ->toJson();

$baselineIdentities = DB::table(
    'ar_submission_identities'
)
    ->orderBy('identity_id')
    ->get()
    ->toJson();

$existing = [
    '579a4312b29f17b91eee67c5d22ed4eb' => 51,
    'cf5ea891a46751c9ec109f938f391db1' => 53
];

echo "=== Verify genuine completed quarantines ===\n";

foreach ($existing as $id => $sid) {
    for ($i = 1; $i <= 3; $i++) {
        $report = $repo->inspect($id);

        check(
            $report['classification'] === 'completed' &&
            $report['mode'] === 'report_only' &&
            $report['submission_id'] === $sid &&
            !$report['original_exists'] &&
            $report['quarantine_valid'] &&
            $report['completion_valid'] &&
            $report['original_reference_count'] === 0 &&
            $report['quarantine_reference_count'] === 0,
            "Genuine quarantine $sid inspection $i"
        );
    }
}

echo "\n=== Disposable interrupted-operation fixtures ===\n";

$id = bin2hex(random_bytes(16));

$operation = $quarantine . '/' . $id;

$filename =
    'ar-submission-' .
    bin2hex(random_bytes(16)) .
    '.pdf';

$relative =
    'journals/1/articles/51/' . $filename;

$original = $root . '/' . $relative;
$package = $operation . '/package.pdf';
$manifestPath = $operation . '/manifest.json';
$completedPath = $operation . '/completed.json';

$fixture = $quarantine .
    '/579a4312b29f17b91eee67c5d22ed4eb/package.pdf';

function writeRecord(string $path, array $record): void
{
    $contents = json_encode(
        $record,
        JSON_PRETTY_PRINT |
        JSON_THROW_ON_ERROR
    );

    if (
        file_put_contents($path, $contents) !==
            strlen($contents) ||
        !chmod($path, 0600)
    ) {
        throw new RuntimeException(
            'Test record write failed'
        );
    }
}

function classify(
    SubmissionFileQuarantineRecovery $repo,
    string $id,
    string $expected
): void {
    $report = $repo->inspect($id);

    check(
        $report['classification'] === $expected,
        "Classification: $expected"
    );

    check(
        $report['mode'] === 'report_only',
        "Read-only classification: $expected"
    );

    check(
        DB::transactionLevel() === 0 &&
        !DB::connection()->getPdo()->inTransaction(),
        "Transaction closed: $expected"
    );
}

if (
    file_exists($original) ||
    is_link($original) ||
    !mkdir($operation, 0700)
) {
    throw new RuntimeException(
        'Disposable fixture preflight failed'
    );
}

try {
    classify($repo, $id, 'missing_manifest');

    if (!copy($fixture, $original)) {
        throw new RuntimeException(
            'Fixture copy failed'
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
        'operation_id' => $id,
        'context_id' => 1,
        'integration_identifier' =>
            'ar-file-concurrency-test-crash-efcee5f2bbcae7c5',
        'submission_id' => 51,
        'publication_id' => 51,
        'original_path' => $relative,
        'quarantine_path' =>
            "ar-quarantine/$id/package.pdf",
        'evidence' => $evidence,
        'reference_count_at_inspection' => 0,
        'prepared_at_utc' => gmdate('c')
    ];

    $completed = [
        'operation_id' => $id,
        'completed_at_utc' => gmdate('c'),
        'evidence' => $evidence
    ];

    writeRecord($manifestPath, $manifest);

    classify($repo, $id, 'prepared_not_moved');

    check(
        is_file($original) &&
        !file_exists($package),
        'Prepared state preserved'
    );

    if (!rename($original, $package)) {
        throw new RuntimeException(
            'Fixture rename failed'
        );
    }

    classify($repo, $id, 'moved_unconfirmed');

    check(
        is_file($package) &&
        !file_exists($original),
        'Unconfirmed moved state preserved'
    );

    writeRecord($completedPath, $completed);

    classify($repo, $id, 'completed');

    if (!copy($package, $original)) {
        throw new RuntimeException(
            'Conflict fixture creation failed'
        );
    }

    classify($repo, $id, 'both_paths_present');

    check(
        is_file($original) && is_file($package),
        'Both conflicting files preserved'
    );

    unlink($original);

    $holding = $operation . '/holding.pdf';

    if (!rename($package, $holding)) {
        throw new RuntimeException(
            'Missing-file fixture preparation failed'
        );
    }

    try {
        classify($repo, $id, 'both_paths_missing');
    } finally {
        rename($holding, $package);
    }

    $originalBytes = file_get_contents($package);

    try {
        file_put_contents(
            $package,
            str_repeat('X', strlen($originalBytes))
        );

        classify($repo, $id, 'integrity_conflict');

    } finally {
        file_put_contents($package, $originalBytes);

        touch(
            $package,
            $evidence['modified_epoch']
        );
    }

    classify($repo, $id, 'completed');

    $badCompletion = $completed;
    $badCompletion['operation_id'] =
        str_repeat('0', 32);

    writeRecord(
        $completedPath,
        $badCompletion
    );

    classify($repo, $id, 'completion_conflict');

    writeRecord($completedPath, $completed);

    $badManifest = $manifest;

    $badManifest['original_path'] =
        '../../outside.pdf';

    writeRecord($manifestPath, $badManifest);

    reject(
        fn () => $repo->inspect($id),
        'ar_quarantine_recovery_invalid_original_path'
    );

    writeRecord($manifestPath, $manifest);

    file_put_contents(
        $manifestPath,
        '{"incomplete":'
    );

    reject(
        fn () => $repo->inspect($id),
        'ar_quarantine_recovery_invalid_record_json'
    );

    writeRecord($manifestPath, $manifest);

    chmod($manifestPath, 0644);

    reject(
        fn () => $repo->inspect($id),
        'ar_quarantine_recovery_unsafe_record'
    );

    chmod($manifestPath, 0600);

    classify($repo, $id, 'completed');

    reject(
        fn () => $repo->inspect('../outside'),
        'ar_quarantine_recovery_invalid_operation_identifier'
    );

    DB::beginTransaction();

    try {
        reject(
            fn () => $repo->inspect($id),
            'ar_quarantine_recovery_nested_transaction'
        );

        check(
            DB::transactionLevel() === 1,
            'Caller transaction preserved'
        );
    } finally {
        DB::rollBack();
    }

} finally {
    // Remove only files created by this test.
    foreach ([
        $original,
        $package,
        $manifestPath,
        $completedPath,
        $operation . '/holding.pdf'
    ] as $path) {
        if (is_file($path) || is_link($path)) {
            unlink($path);
        }
    }

    rmdir($operation);
}

echo "\n=== Final durable invariants ===\n";

check(
    DB::table('files')
        ->orderBy('file_id')
        ->get()
        ->toJson() === $baselineFiles,
    'Native storage records unchanged'
);

check(
    DB::table('ar_submission_identities')
        ->orderBy('identity_id')
        ->get()
        ->toJson() === $baselineIdentities,
    'AR submission identities unchanged'
);

foreach ($existing as $id => $sid) {
    classify($repo, $id, 'completed');
}

check(
    DB::transactionLevel() === 0 &&
    !DB::connection()->getPdo()->inTransaction(),
    'Final transaction state clean'
);

echo "\nTotal recovery checks passed: $passed\n";

echo "QUARANTINE RECOVERY REGRESSION PASSED\n";
