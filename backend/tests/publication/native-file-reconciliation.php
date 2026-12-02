<?php

require '/var/www/journal/tools/bootstrap.php';

require_once '/var/www/journal/plugins/generic/alexandriaReview/SubmissionFileReconciliationRepository.php';

use Illuminate\Support\Facades\DB;
use APP\plugins\generic\alexandriaReview\SubmissionFileReconciliationRepository;

$passed = 0;

function check(bool $condition, string $name): void
{
    global $passed;

    if (!$condition) {
        throw new RuntimeException('FAIL: ' . $name);
    }

    $passed++;
    echo 'PASS: ' . $name . PHP_EOL;
}

function expectError(
    callable $operation,
    string $expected
): void {
    $caught = null;

    try {
        $operation();
    } catch (Throwable $e) {
        $caught = $e;
    }

    check(
        $caught !== null &&
        $caught->getMessage() === $expected,
        'Expected rejection: ' . $expected
    );
}

$repo = new SubmissionFileReconciliationRepository();

$fixtures = [
    [
        'ar-metadata-test-337C-4C',
        47,
    ],
    [
        'ar-file-concurrency-test-337C-5C',
        48,
    ],
    [
        'ar-file-concurrency-test-http-36f95daa965932aa',
        49,
    ],
    [
        'ar-file-concurrency-test-adapter-1cf6498e8e167845',
        50,
    ],
];

foreach ($fixtures as [$identifier, $sid]) {
    echo "\n=== Inspect fixture $sid ===\n";

    $result = $repo->inspect(
        1, $identifier, $sid, $sid
    );

    check(
        $result['mode'] === 'report_only',
        'Report-only operation'
    );

    check(
        $result['submission_id'] === $sid &&
        $result['publication_id'] === $sid,
        'Correct native identities'
    );

    check(
        $result['identity_has_file'] === true,
        'Committed file identity present'
    );

    check(
        $result['directory_exists'] === true,
        'Native storage directory present'
    );

    check(
        count($result['referenced']) === 1,
        'Exactly one referenced AR package'
    );

    check(
        $result['referenced'][0]['bytes'] === 601,
        'Correct physical package size'
    );

    check(
        $result['referenced'][0]['reference_count'] === 1,
        'Exactly one durable storage reference'
    );

    check(
        count($result['orphan_candidates']) === 0,
        'No orphan candidates'
    );

    check(
        DB::transactionLevel() === 0 &&
        !DB::connection()->getPdo()->inTransaction(),
        'No outstanding transaction'
    );
}

echo "\n=== Identity and transaction rejection tests ===\n";

$id = 'ar-file-concurrency-test-adapter-1cf6498e8e167845';

expectError(
    fn () => $repo->inspect(1, $id, 50, 49),
    'ar_reconciliation_identity_mismatch'
);

expectError(
    fn () => $repo->inspect(2, $id, 50, 50),
    'ar_reconciliation_identity_mismatch'
);

expectError(
    fn () => $repo->inspect(1, 'unknown-fixture', 50, 50),
    'ar_reconciliation_identity_mismatch'
);

expectError(
    fn () => $repo->inspect(0, $id, 50, 50),
    'ar_reconciliation_invalid_identity'
);

expectError(
    fn () => $repo->inspect(1, '../invalid', 50, 50),
    'ar_reconciliation_invalid_identity'
);

DB::beginTransaction();

try {
    expectError(
        fn () => $repo->inspect(1, $id, 50, 50),
        'ar_reconciliation_nested_transaction'
    );

    check(
        DB::transactionLevel() === 1,
        'Caller transaction preserved'
    );
} finally {
    DB::rollBack();
}

check(
    DB::transactionLevel() === 0 &&
    !DB::connection()->getPdo()->inTransaction(),
    'No outstanding transaction after rejection tests'
);

echo "\nTotal checks passed: $passed\n";
echo "NATIVE FILE RECONCILIATION TESTS PASSED\n";
