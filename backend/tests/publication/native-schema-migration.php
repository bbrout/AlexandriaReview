<?php

require '/var/www/journal/tools/bootstrap.php';

require_once '/var/www/journal/plugins/generic/alexandriaReview/AlexandriaReviewSchemaMigration.php';

use Illuminate\Support\Facades\DB;
use APP\plugins\generic\alexandriaReview\AlexandriaReviewSchemaMigration;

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

function snapshot(): array
{
    return [
        'files' => DB::table('files')
            ->orderBy('file_id')
            ->get()
            ->toJson(),

        'identities' => DB::table(
            'ar_submission_identities'
        )
            ->orderBy('identity_id')
            ->get()
            ->toJson(),

        'submission_files' => DB::table(
            'submission_files'
        )
            ->orderBy('submission_file_id')
            ->get()
            ->toJson(),

        'storage_schema' => DB::selectOne(
            'SHOW CREATE TABLE files'
        ),

        'identity_schema' => DB::selectOne(
            'SHOW CREATE TABLE ar_submission_identities'
        )
    ];
}

function cleanTransaction(): bool
{
    return DB::transactionLevel() === 0 &&
        !DB::connection()->getPdo()->inTransaction();
}

function expectFailure(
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
        'Expected failure did not occur'
    );
}

$migration = new AlexandriaReviewSchemaMigration();

$baseline = json_encode(
    snapshot(),
    JSON_THROW_ON_ERROR
);

$timeout = (int) DB::selectOne(
    'SELECT @@session.lock_wait_timeout AS value'
)->value;

check(
    cleanTransaction(),
    'Initial transaction state clean'
);

echo "\n=== Repeated persistent migration ===\n";

for ($i = 1; $i <= 5; $i++) {
    $migration->up();

    check(
        json_encode(
            snapshot(),
            JSON_THROW_ON_ERROR
        ) === $baseline,
        "Migration replay $i preserves records and schema"
    );

    check(
        cleanTransaction(),
        "Migration replay $i leaves no transaction"
    );

    check(
        (int) DB::selectOne(
            'SELECT @@session.lock_wait_timeout AS value'
        )->value === $timeout,
        "Migration replay $i preserves lock timeout"
    );
}

echo "\n=== Verify storage index definition ===\n";

$verify = new ReflectionMethod(
    $migration,
    'verifyIndexDefinition'
);

$rows = DB::select('SHOW INDEX FROM files');

$name = 'ar_files_path_idx';

$index = array_values(array_filter(
    $rows,
    fn ($row) => $row->Key_name === $name
));

check(
    count($index) === 1,
    'Exactly one storage path index column'
);

$verify->invoke(
    $migration,
    $rows,
    $name,
    ['path'],
    false
);

check(
    true,
    'Actual storage path index accepted'
);

expectFailure(
    fn () => $verify->invoke(
        $migration,
        [],
        $name,
        ['path'],
        false
    ),
    'AR required index missing or incomplete: ' .
        $name
);

$mutations = [
    'Column_name' => 'file_id',
    'Non_unique' => 0,
    'Sub_part' => 32,
    'Seq_in_index' => 2,
    'Index_type' => 'HASH'
];

foreach ($mutations as $field => $value) {
    $modified = clone $index[0];

    $modified->$field = $value;

    expectFailure(
        fn () => $verify->invoke(
            $migration,
            [$modified],
            $name,
            ['path'],
            false
        ),
        'AR incompatible index definition: ' .
            $name
    );
}

echo "\n=== Verify composite identity index ===\n";

$identityRows = DB::select(
    'SHOW INDEX FROM ar_submission_identities'
);

$identityName =
    'ar_identity_context_identifier_uq';

$composite = array_values(array_filter(
    $identityRows,
    fn ($row) => $row->Key_name === $identityName
));

check(
    count($composite) === 2,
    'Composite identity index contains two columns'
);

$verify->invoke(
    $migration,
    array_reverse($composite),
    $identityName,
    ['context_id', 'integration_identifier'],
    true
);

check(
    true,
    'Composite index accepted independently of result ordering'
);

expectFailure(
    fn () => $verify->invoke(
        $migration,
        $composite,
        $identityName,
        ['integration_identifier', 'context_id'],
        true
    ),
    'AR incompatible index definition: ' .
        $identityName
);

expectFailure(
    fn () => $verify->invoke(
        $migration,
        [$composite[0]],
        $identityName,
        ['context_id', 'integration_identifier'],
        true
    ),
    'AR required index missing or incomplete: ' .
        $identityName
);

echo "\n=== Verify transaction protection ===\n";

DB::beginTransaction();

try {
    expectFailure(
        fn () => $migration->up(),
        'AR schema migration requires no active transaction'
    );

    check(
        DB::transactionLevel() === 1 &&
        DB::connection()->getPdo()->inTransaction(),
        'Caller transaction preserved'
    );

} finally {
    DB::rollBack();
}

expectFailure(
    fn () => $migration->down(),
    'AR identity records must not be automatically removed'
);

echo "\n=== Final schema and data invariants ===\n";

check(
    json_encode(
        snapshot(),
        JSON_THROW_ON_ERROR
    ) === $baseline,
    'All original records and schema unchanged'
);

check(
    cleanTransaction(),
    'Final transaction state clean'
);

echo "\nTotal migration checks passed: $passed\n";

echo "SCHEMA MIGRATION REGRESSION PASSED\n";
