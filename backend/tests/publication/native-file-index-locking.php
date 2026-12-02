<?php

require '/var/www/journal/tools/bootstrap.php';

use Illuminate\Support\Facades\DB;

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

$primary = DB::connection();

$name = $primary->getName();

$config = app()->make('config')->get(
    'database.connections.' . $name
);

$config['timezone'] = date('P');

$secondaryName = 'ar_locking_test_secondary';

app()->make('config')->set(
    'database.connections.' . $secondaryName,
    $config
);

$secondary = DB::connection($secondaryName);

$a = $primary->getPdo();
$b = $secondary->getPdo();

$committed51 =
    'journals/1/articles/51/' .
    'ar-submission-283d474e3b13b43b6a565fb897af2841.pdf';

$committed53 =
    'journals/1/articles/53/' .
    'ar-submission-d39d1ea8e3b31b56d5f294cb4fc6472b.pdf';

$orphan51 =
    'journals/1/articles/51/' .
    'ar-submission-07b9a1ba71f70a0c525c889a367869f3.pdf';

function lockPath(PDO $pdo, string $path): array
{
    $statement = $pdo->prepare(
        'SELECT file_id
         FROM files FORCE INDEX (ar_files_path_idx)
         WHERE path = ?
         FOR UPDATE'
    );

    $statement->execute([$path]);

    return $statement->fetchAll(PDO::FETCH_ASSOC);
}

function insertPath(PDO $pdo, string $path): void
{
    $statement = $pdo->prepare(
        'INSERT INTO files (path, mimetype)
         VALUES (?, ?)'
    );

    $statement->execute([
        $path,
        'application/pdf'
    ]);
}

function expectLockTimeout(
    callable $operation,
    string $name
): void {
    $caught = null;

    $start = microtime(true);

    try {
        $operation();
    } catch (PDOException $e) {
        $caught = $e;
    }

    $elapsed = microtime(true) - $start;

    check(
        $caught !== null &&
        (int) ($caught->errorInfo[1] ?? 0) === 1205,
        $name
    );

    printf(
        "      Lock wait: %.3f seconds\n",
        $elapsed
    );
}

try {
    $aId = $a->query(
        'SELECT CONNECTION_ID()'
    )->fetchColumn();

    $bId = $b->query(
        'SELECT CONNECTION_ID()'
    )->fetchColumn();

    check(
        $aId !== $bId,
        'Independent database sessions established'
    );

    foreach ([$a, $b] as $pdo) {
        $pdo->exec(
            'SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ'
        );

        $pdo->exec(
            'SET SESSION innodb_lock_wait_timeout = 2'
        );
    }

    $baseline = DB::table('files')
        ->orderBy('file_id')
        ->get()
        ->toJson();

    echo "\n=== Existing reference locking ===\n";

    $a->beginTransaction();

    $locked = lockPath($a, $committed51);

    check(
        count($locked) === 1 &&
        (int) $locked[0]['file_id'] === 115,
        'Correct committed reference locked'
    );

    $b->beginTransaction();

    $start = microtime(true);

    $unrelated = lockPath($b, $committed53);

    $elapsed = microtime(true) - $start;

    check(
        count($unrelated) === 1 &&
        (int) $unrelated[0]['file_id'] === 118,
        'Unrelated committed reference remains accessible'
    );

    printf(
        "      Unrelated lookup: %.3f seconds\n",
        $elapsed
    );

    $b->rollBack();

    $b->beginTransaction();

    expectLockTimeout(
        fn () => lockPath($b, $committed51),
        'Competing lock on same reference correctly blocked'
    );

    $b->rollBack();

    $a->rollBack();

    echo "\n=== Missing-reference gap locking ===\n";

    $a->beginTransaction();

    check(
        count(lockPath($a, $orphan51)) === 0,
        'Missing orphan reference locked'
    );

    $b->beginTransaction();

    expectLockTimeout(
        fn () => insertPath($b, $orphan51),
        'Concurrent insertion of orphan reference blocked'
    );

    $b->rollBack();

    $b->beginTransaction();

    $unrelated = lockPath($b, $committed53);

    check(
        count($unrelated) === 1 &&
        (int) $unrelated[0]['file_id'] === 118,
        'Unrelated committed reference accessible during gap lock'
    );

    $b->rollBack();

    $a->rollBack();

    echo "\n=== Lock release verification ===\n";

    $b->beginTransaction();

    insertPath($b, $orphan51);

    check(
        count(lockPath($b, $orphan51)) === 1,
        'Reference insertion possible after gap lock released'
    );

    $b->rollBack();

    check(
        !DB::table('files')
            ->where('path', $orphan51)
            ->exists(),
        'Temporary reference insertion rolled back'
    );

    check(
        DB::table('files')
            ->orderBy('file_id')
            ->get()
            ->toJson() === $baseline,
        'All durable storage records unchanged'
    );

    check(
        !$a->inTransaction() &&
        !$b->inTransaction(),
        'Both database sessions transaction-free'
    );

} finally {
    foreach ([$a, $b] as $pdo) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
    }

    DB::purge($secondaryName);
}

check(
    DB::transactionLevel() === 0 &&
    !DB::connection()->getPdo()->inTransaction(),
    'Application transaction state clean'
);

echo "\nTotal locking checks passed: $passed\n";

echo "NATIVE FILE INDEX LOCKING PASSED\n";
