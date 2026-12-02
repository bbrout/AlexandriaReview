<?php

require '/var/www/journal/tools/bootstrap.php';

require_once '/var/www/journal/plugins/generic/alexandriaReview/SubmissionFileIdentityRepository.php';

use Illuminate\Support\Facades\DB;
use APP\plugins\generic\alexandriaReview\SubmissionFileIdentityRepository;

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

$identifier =
    'ar-file-concurrency-test-adapter-1cf6498e8e167845';

$sha256 =
    'd34533e068ec8a49204edcd906d630893b0116685bc64908045731b83e5def80';

$repo = new SubmissionFileIdentityRepository();

function identity(): array
{
    global $identifier;

    $row = DB::table('ar_submission_identities')
        ->where('context_id', 1)
        ->where('integration_identifier', $identifier)
        ->first();

    if (!$row) {
        throw new RuntimeException('Fixture missing');
    }

    return (array) $row;
}

$original = identity();

check(
    (int) $original['submission_file_id'] === 151 &&
    (int) $original['submission_file_storage_id'] === 113,
    'Correct disposable fixture selected'
);

$creationCalls = 0;
$cleanupCalls = 0;

$create = function () use (&$creationCalls) {
    $creationCalls++;

    throw new RuntimeException(
        'Unexpected native file creation'
    );
};

$cleanup = function () use (&$cleanupCalls) {
    $cleanupCalls++;
};

$operation = function () use (
    $repo,
    $identifier,
    $sha256,
    $create,
    $cleanup
) {
    return $repo->createOrRecover(
        1,
        $identifier,
        50,
        50,
        $sha256,
        601,
        $create,
        $cleanup
    );
};

function expectFailure(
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
        'Expected failure: ' . $expected
    );

    check(
        $caught->getPrevious() !== null,
        'Original failure cause preserved'
    );
}

function verifyDiscard($old): void
{
    check(
        $old->getRawPdo() === null,
        'Old PDO connection disconnected'
    );

    check(
        $old->transactionLevel() === 0,
        'Old transaction counter reset'
    );

    $fresh = DB::connection();

    check(
        $fresh !== $old,
        'Fresh connection object acquired'
    );

    check(
        !$fresh->getPdo()->inTransaction(),
        'Fresh connection has no active transaction'
    );

    check(
        $fresh->transactionLevel() === 0,
        'Fresh transaction counter is zero'
    );
}

echo "\n=== BEGIN FAILURE ===\n";

$old = DB::connection();

$old->beforeStartingTransaction(
    static function () {
        throw new RuntimeException(
            'Injected begin failure'
        );
    }
);

expectFailure(
    $operation,
    'ar_submission_file_begin_outcome_unknown'
);

verifyDiscard($old);

check($creationCalls === 0, 'No creation after begin failure');
check($cleanupCalls === 0, 'No cleanup after begin failure');
$observed = identity();

if ($observed !== $original) {
    echo "\\n=== IDENTITY COMPARISON DIAGNOSTICS ===\\n";

    foreach (array_unique(array_merge(
        array_keys($original),
        array_keys($observed)
    )) as $key) {
        $before = $original[$key] ?? null;
        $after = $observed[$key] ?? null;

        if ($before !== $after) {
            echo 'Field: ' . $key . PHP_EOL;
            echo 'Before: ' . var_export($before, true) .
                ' [' . get_debug_type($before) . ']' . PHP_EOL;
            echo 'After:  ' . var_export($after, true) .
                ' [' . get_debug_type($after) . ']' . PHP_EOL;
        }
    }

    echo 'Original field order: ' .
        implode(', ', array_keys($original)) . PHP_EOL;

    echo 'Observed field order: ' .
        implode(', ', array_keys($observed)) . PHP_EOL;
}

check($observed === $original, 'Durable identity unchanged');

echo "\n=== COMMIT RESPONSE FAILURE ===\n";

$old = DB::connection();

$dispatcher = new \Illuminate\Events\Dispatcher();

$old->setEventDispatcher($dispatcher);

$dispatcher->listen(
    \Illuminate\Database\Events\TransactionCommitted::class,
    static function () {
        throw new RuntimeException(
            'Injected failure after database commit'
        );
    }
);

expectFailure(
    $operation,
    'ar_submission_file_commit_outcome_unknown'
);

verifyDiscard($old);

check($creationCalls === 0, 'No duplicate creation');
check($cleanupCalls === 0, 'No cleanup after uncertain commit');
check(identity() === $original, 'Committed identity preserved');

echo "\n=== ROLLBACK RESPONSE FAILURE ===\n";

$old = DB::connection();

$dispatcher = new \Illuminate\Events\Dispatcher();

$old->setEventDispatcher($dispatcher);

$dispatcher->listen(
    \Illuminate\Database\Events\TransactionRolledBack::class,
    static function () {
        throw new RuntimeException(
            'Injected failure after database rollback'
        );
    }
);

$conflictingOperation = function () use (
    $repo,
    $identifier,
    $create,
    $cleanup
) {
    return $repo->createOrRecover(
        1,
        $identifier,
        50,
        50,
        str_repeat('0', 64),
        601,
        $create,
        $cleanup
    );
};

expectFailure(
    $conflictingOperation,
    'ar_submission_file_rollback_outcome_unknown'
);

verifyDiscard($old);

check($creationCalls === 0, 'No conflicting creation');
check($cleanupCalls === 0, 'No cleanup after uncertain rollback');
check(identity() === $original, 'Original identity preserved');

echo "\n=== CONFIRMED ROLLBACK ===\n";

$caught = null;

try {
    $conflictingOperation();
} catch (Throwable $e) {
    $caught = $e;
}

check(
    $caught instanceof DomainException &&
    $caught->getMessage() ===
        'ar_submission_file_package_conflict',
    'Original domain error propagated'
);

check(
    $cleanupCalls === 1,
    'Cleanup invoked only after confirmed rollback'
);

check(
    DB::transactionLevel() === 0 &&
    !DB::connection()->getPdo()->inTransaction(),
    'Confirmed rollback left no transaction'
);

echo "\n=== FINAL RECOVERY ===\n";

$result = $operation();

check($result['created'] === false, 'Existing file recovered');

check(
    $result['submission_file_id'] === 151 &&
    $result['file_id'] === 113,
    'Original native file identities preserved'
);

check(
    $result['sha256'] === $sha256 &&
    $result['bytes'] === 601,
    'Original physical package verified'
);

check(identity() === $original, 'Durable identity unchanged');
check($creationCalls === 0, 'No native creation throughout tests');
check($cleanupCalls === 1, 'No additional cleanup invoked');

check(
    DB::transactionLevel() === 0 &&
    !DB::connection()->getPdo()->inTransaction(),
    'No outstanding transaction'
);

echo "\nTotal checks passed: " . $passed . PHP_EOL;
echo "NATIVE FILE TRANSACTION FAULT TESTS PASSED\n";
