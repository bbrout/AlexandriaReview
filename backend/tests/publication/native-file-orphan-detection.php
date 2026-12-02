<?php

require '/var/www/journal/tools/bootstrap.php';

require_once '/var/www/journal/plugins/generic/alexandriaReview/SubmissionFileReconciliationRepository.php';

use Illuminate\Support\Facades\DB;
use PKP\config\Config;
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

function expectError(callable $operation, string $expected): void
{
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

    check(
        DB::transactionLevel() === 0 &&
        !DB::connection()->getPdo()->inTransaction(),
        'Rejected inspection left no transaction'
    );
}

$identifier = 'ar-file-concurrency-test-adapter-1cf6498e8e167845';

$repo = new SubmissionFileReconciliationRepository();

$inspect = fn () => $repo->inspect(
    1, $identifier, 50, 50
);

$identity = fn () => (array) DB::table('ar_submission_identities')
    ->where('context_id', 1)
    ->where('integration_identifier', $identifier)
    ->first();

$originalIdentity = $identity();

check(
    (int) $originalIdentity['submission_id'] === 50 &&
    (int) $originalIdentity['publication_id'] === 50 &&
    (int) $originalIdentity['submission_file_id'] === 151 &&
    (int) $originalIdentity['submission_file_storage_id'] === 113,
    'Correct disposable fixture selected'
);

$baseline = $inspect();

check(
    count($baseline['referenced']) === 1 &&
    count($baseline['orphan_candidates']) === 0,
    'Clean initial reconciliation baseline'
);

$root = realpath(Config::getVar('files', 'files_dir'));

$committedRelative = $baseline['referenced'][0]['path'];
$committed = $root . '/' . $committedRelative;
$directory = dirname($committed);

check(
    $directory === $root . '/journals/1/articles/50',
    'Filesystem operations confined to disposable submission'
);

$originalHash = hash_file('sha256', $committed);
$originalSize = filesize($committed);

check(
    $originalHash === $originalIdentity['package_sha256'] &&
    $originalSize === 601,
    'Original committed package verified'
);

$created = [];

function freshPath(string $directory): string
{
    $path = $directory . '/ar-submission-' .
        bin2hex(random_bytes(16)) . '.pdf';

    if (file_exists($path) || is_link($path)) {
        throw new RuntimeException('Test path collision');
    }

    return $path;
}

try {
    echo "\n=== Unreferenced physical files ===\n";

    $orphan1 = freshPath($directory);

    check(
        copy($committed, $orphan1),
        'First disposable orphan created'
    );

    $created[] = $orphan1;

    $result = $inspect();

    check(
        count($result['referenced']) === 1,
        'Committed file remains referenced'
    );

    check(
        count($result['orphan_candidates']) === 1,
        'Exactly one orphan candidate detected'
    );

    check(
        basename($result['orphan_candidates'][0]['path']) ===
        basename($orphan1),
        'Correct orphan filename identified'
    );

    check(
        $result['orphan_candidates'][0]['reference_count'] === 0,
        'Orphan has no durable storage reference'
    );

    check(
        $result['orphan_candidates'][0]['bytes'] === 601,
        'Orphan size correctly reported'
    );

    check(
        is_file($orphan1) &&
        hash_file('sha256', $orphan1) === $originalHash,
        'Report-only inspection preserves orphan bytes'
    );

    $orphan2 = freshPath($directory);

    check(
        file_put_contents($orphan2, '%PDF-1.4') === 8,
        'Second incomplete orphan created'
    );

    $created[] = $orphan2;

    $result = $inspect();

    check(
        count($result['orphan_candidates']) === 2,
        'Both complete and incomplete orphans detected'
    );

    $sizes = array_column(
        $result['orphan_candidates'],
        'bytes'
    );

    sort($sizes);

    check(
        $sizes === [8, 601],
        'Both orphan sizes accurately reported'
    );

    echo "\n=== Filename namespace isolation ===\n";

    $unrelated = $directory .
        '/ar-reconciliation-test-' .
        bin2hex(random_bytes(16)) . '.pdf';

    check(
        !file_exists($unrelated) &&
        !is_link($unrelated),
        'Unrelated test path initially absent'
    );

    check(
        copy($committed, $unrelated),
        'Unrelated PDF created'
    );

    $created[] = $unrelated;

    $result = $inspect();

    check(
        count($result['orphan_candidates']) === 2,
        'Unrelated PDF excluded from orphan candidates'
    );

    check(
        $result['ignored'] === $baseline['ignored'] + 1,
        'Unrelated filename counted as ignored'
    );

    check(
        is_file($unrelated),
        'Unrelated PDF preserved'
    );

    echo "\n=== Repeated report-only inspections ===\n";

    $expected = $result;

    for ($i = 1; $i <= 5; $i++) {
        check(
            $inspect() === $expected,
            "Inspection $i produces identical evidence"
        );
    }

    echo "\n=== Symbolic-link rejection ===\n";

    $symbolic = freshPath($directory);

    check(
        symlink($committed, $symbolic),
        'Disposable symbolic link created'
    );

    $created[] = $symbolic;

    expectError(
        $inspect,
        'ar_reconciliation_unsafe_file'
    );

    check(
        is_link($symbolic),
        'Rejected symbolic link remains untouched'
    );

    check(
        hash_file('sha256', $committed) === $originalHash,
        'Symbolic-link target remains intact'
    );

    check(
        unlink($symbolic),
        'Disposable symbolic link removed'
    );

    echo "\n=== Hard-link rejection ===\n";

    $hard = freshPath($directory);

    check(
        link($committed, $hard),
        'Disposable hard link created'
    );

    $created[] = $hard;

    expectError(
        $inspect,
        'ar_reconciliation_unsafe_file'
    );

    check(
        is_file($hard),
        'Rejected hard link remains untouched'
    );

    check(
        unlink($hard),
        'Disposable hard link removed'
    );

    echo "\n=== Nonregular filesystem entry rejection ===\n";

    $fakeDirectory = freshPath($directory);

    check(
        mkdir($fakeDirectory, 0700),
        'Disposable directory with PDF filename created'
    );

    $created[] = $fakeDirectory;

    expectError(
        $inspect,
        'ar_reconciliation_unsafe_file'
    );

    check(
        is_dir($fakeDirectory),
        'Rejected directory remains untouched'
    );

    check(
        rmdir($fakeDirectory),
        'Disposable directory removed'
    );

    echo "\n=== Durable state preservation ===\n";

    check(
        $identity() === $originalIdentity,
        'Complete durable identity unchanged'
    );

    check(
        hash_file('sha256', $committed) === $originalHash &&
        filesize($committed) === $originalSize,
        'Committed package bytes unchanged'
    );

    check(
        $inspect() === $expected,
        'Original reconciliation evidence restored'
    );

} finally {
    foreach (array_reverse($created) as $path) {
        clearstatcache(true, $path);

        if (is_link($path) || is_file($path)) {
            if (!unlink($path)) {
                throw new RuntimeException(
                    'Disposable fixture cleanup failed'
                );
            }
        } elseif (is_dir($path)) {
            if (!rmdir($path)) {
                throw new RuntimeException(
                    'Disposable directory cleanup failed'
                );
            }
        }
    }
}

echo "\n=== Final independent verification ===\n";

check(
    $inspect() === $baseline,
    'Clean reconciliation baseline restored'
);

check(
    $identity() === $originalIdentity,
    'Durable identity remains unchanged after cleanup'
);

check(
    DB::transactionLevel() === 0 &&
    !DB::connection()->getPdo()->inTransaction(),
    'No outstanding transaction'
);

echo "\nTotal checks passed: $passed\n";
echo "NATIVE FILE ORPHAN DETECTION TESTS PASSED\n";
