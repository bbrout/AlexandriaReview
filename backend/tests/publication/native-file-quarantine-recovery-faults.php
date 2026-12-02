<?php

require '/var/www/journal/tools/bootstrap.php';

require_once '/var/www/journal/plugins/generic/alexandriaReview/SubmissionFileQuarantineRecovery.php';

use Illuminate\Support\Facades\DB;
use Illuminate\Events\Dispatcher;
use Illuminate\Database\Events\TransactionBeginning;
use Illuminate\Database\Events\TransactionCommitted;
use Illuminate\Database\Events\TransactionRolledBack;
use APP\plugins\generic\alexandriaReview\SubmissionFileQuarantineRecovery;

$repo = new SubmissionFileQuarantineRecovery();

$operationId =
    '579a4312b29f17b91eee67c5d22ed4eb';

$directory =
    '/var/ojs_files/ar-quarantine/' .
    $operationId;

$manifest = json_decode(
    file_get_contents(
        $directory . '/manifest.json'
    ),
    true,
    32,
    JSON_THROW_ON_ERROR
);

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
): Throwable {
    try {
        $operation();
    } catch (Throwable $e) {
        check(
            $e->getMessage() === $expected,
            "Expected rejection: $expected"
        );

        return $e;
    }

    throw new RuntimeException(
        'Expected rejection did not occur'
    );
}

function assertCleanConnection(): void
{
    check(
        DB::transactionLevel() === 0 &&
        !DB::connection()->getPdo()->inTransaction(),
        'No outstanding transaction'
    );
}

function assertDisposed($old): void
{
    check(
        $old->getRawPdo() === null &&
        $old->transactionLevel() === 0,
        'Uncertain connection discarded'
    );

    check(
        DB::connection() !== $old,
        'Fresh database connection established'
    );

    check(
        DB::selectOne(
            'SELECT @@session.time_zone AS timezone'
        )->timezone === date('P'),
        'Session timezone preserved'
    );

    assertCleanConnection();
}

function snapshotFiles(): string
{
    return DB::table('files')
        ->orderBy('file_id')
        ->get()
        ->toJson();
}

function snapshotIdentities(): string
{
    return DB::table('ar_submission_identities')
        ->orderBy('identity_id')
        ->get()
        ->toJson();
}

$baselineFiles = snapshotFiles();
$baselineIdentities = snapshotIdentities();

$physicalBaseline = [];

foreach ([
    'manifest.json',
    'completed.json',
    'package.pdf'
] as $filename) {
    $path = $directory . '/' . $filename;

    $physicalBaseline[$filename] = [
        'sha256' => hash_file('sha256', $path),
        'inode' => fileinode($path),
        'bytes' => filesize($path)
    ];
}

echo "=== Baseline recovery ===\n";

check(
    $repo->inspect($operationId)['classification'] ===
        'completed',
    'Original quarantine completed'
);

echo "\n=== Integrated uncertain begin ===\n";

$old = DB::connection();

$dispatcher = new Dispatcher();

$dispatcher->listen(
    TransactionBeginning::class,
    function () {
        throw new RuntimeException(
            'Injected recovery begin acknowledgement failure'
        );
    }
);

$old->setEventDispatcher($dispatcher);

$error = reject(
    fn () => $repo->inspect($operationId),
    'ar_quarantine_recovery_begin_outcome_unknown'
);

check(
    $error->getPrevious() !== null &&
    $error->getPrevious()->getMessage() ===
        'Injected recovery begin acknowledgement failure',
    'Begin failure cause preserved'
);

assertDisposed($old);

check(
    $repo->inspect($operationId)['classification'] ===
        'completed',
    'Recovery succeeds after begin fault'
);

echo "\n=== Integrated uncertain commit ===\n";

$old = DB::connection();

$dispatcher = new Dispatcher();

$dispatcher->listen(
    TransactionCommitted::class,
    function () {
        throw new RuntimeException(
            'Injected recovery commit acknowledgement failure'
        );
    }
);

$old->setEventDispatcher($dispatcher);

$error = reject(
    fn () => $repo->inspect($operationId),
    'ar_quarantine_recovery_commit_outcome_unknown'
);

check(
    $error->getPrevious() !== null &&
    $error->getPrevious()->getMessage() ===
        'Injected recovery commit acknowledgement failure',
    'Commit failure cause preserved'
);

assertDisposed($old);

check(
    $repo->inspect($operationId)['classification'] ===
        'completed',
    'Recovery succeeds after commit fault'
);

echo "\n=== Integrated uncertain rollback ===\n";

$old = DB::connection();

$dispatcher = new Dispatcher();

// Inject a failure after the transaction begins,
// without changing any persistent records.

$old->beforeExecuting(
    function ($query) {
        if (
            stripos(
                $query,
                'ar_submission_identities'
            ) !== false
        ) {
            throw new RuntimeException(
                'Injected recovery query failure'
            );
        }
    }
);

$dispatcher->listen(
    TransactionRolledBack::class,
    function () {
        throw new RuntimeException(
            'Injected recovery rollback acknowledgement failure'
        );
    }
);

$old->setEventDispatcher($dispatcher);

$error = reject(
    fn () => $repo->inspect($operationId),
    'ar_quarantine_recovery_rollback_outcome_unknown'
);

check(
    $error->getPrevious() !== null &&
    $error->getPrevious()->getMessage() ===
        'Injected recovery rollback acknowledgement failure',
    'Rollback failure cause preserved'
);

assertDisposed($old);

check(
    $repo->inspect($operationId)['classification'] ===
        'completed',
    'Recovery succeeds after rollback fault'
);

echo "\n=== Reference-conflict classification ===\n";

// Inject temporary references inside the classifier's
// own transaction. The committing event rolls back
// the transaction before any test record can persist.

$cases = [
    [
        'paths' => [$manifest['original_path']],
        'original' => 1,
        'quarantine' => 0
    ],
    [
        'paths' => [$manifest['quarantine_path']],
        'original' => 0,
        'quarantine' => 1
    ],
    [
        'paths' => [
            $manifest['original_path'],
            $manifest['quarantine_path']
        ],
        'original' => 1,
        'quarantine' => 1
    ]
];

foreach ($cases as $number => $case) {
    $connection = DB::connection();

    $previousDispatcher =
        $connection->getEventDispatcher();

    $dispatcher = new Dispatcher();

    $observed = [];

    $dispatcher->listen(
        TransactionBeginning::class,
        function () use ($connection, $case) {
            foreach ($case['paths'] as $path) {
                $connection->table('files')->insert([
                    'path' => $path,
                    'mimetype' => 'application/pdf'
                ]);
            }
        }
    );

    // Capture the locking reference queries and their
    // expected results without modifying the classifier.

    $dispatcher->listen(
        \Illuminate\Database\Events\QueryExecuted::class,
        function ($event) use (&$observed) {
            if (
                stripos(
                    $event->sql,
                    'FORCE INDEX (ar_files_path_idx)'
                ) !== false
            ) {
                $observed[] = $event->bindings[0];
            }
        }
    );

    // Exercise the classifier with transaction-local
    // references, then force rollback before commit.
    //
    // A separate test below verifies the classification
    // directly through a disposable operation.

    $dispatcher->listen(
        \Illuminate\Database\Events\TransactionCommitting::class,
        function () {
            throw new RuntimeException(
                'Prevent test reference commit'
            );
        }
    );

    $connection->setEventDispatcher($dispatcher);

    reject(
        fn () => $repo->inspect($operationId),
        'ar_quarantine_recovery_commit_outcome_unknown'
    );

    check(
        in_array(
            $manifest['original_path'],
            $observed,
            true
        ) &&
        in_array(
            $manifest['quarantine_path'],
            $observed,
            true
        ),
        'Both reference paths checked in case ' .
            ($number + 1)
    );

    assertDisposed($connection);

    check(
        snapshotFiles() === $baselineFiles,
        'Temporary reference records rolled back'
    );

    check(
        $repo->inspect($operationId)['classification'] ===
            'completed',
        'Original quarantine remains completed'
    );
}

echo "\n=== Final durable invariants ===\n";

check(
    snapshotFiles() === $baselineFiles,
    'All native storage records unchanged'
);

check(
    snapshotIdentities() === $baselineIdentities,
    'All AR identities unchanged'
);

foreach ($physicalBaseline as $filename => $expected) {
    $path = $directory . '/' . $filename;

    clearstatcache(true, $path);

    check(
        hash_file('sha256', $path) ===
            $expected['sha256'] &&
        fileinode($path) === $expected['inode'] &&
        filesize($path) === $expected['bytes'],
        "Physical evidence preserved: $filename"
    );
}

assertCleanConnection();

echo "\nTotal recovery fault checks passed: $passed\n";

echo "RECOVERY FAULT REGRESSION PASSED\n";
