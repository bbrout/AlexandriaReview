<?php

require '/var/www/journal/lib/pkp/lib/vendor/autoload.php';

require_once '/var/www/journal/plugins/generic/alexandriaReview/AlexandriaReviewSchemaMigration.php';

use Illuminate\Database\Capsule\Manager;
use Illuminate\Support\Facades\Facade;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use APP\plugins\generic\alexandriaReview\AlexandriaReviewSchemaMigration;

$database = $argv[1] ?? '';

if (!preg_match(
    '/^ar_migration_test_[a-f0-9]{16}$/D',
    $database
)) {
    throw new RuntimeException(
        'Unsafe isolated database name'
    );
}

$capsule = new Manager();

$capsule->addConnection([
    'driver' => 'mysql',
    'host' => 'localhost',
    'database' => $database,
    'username' => 'root',
    'password' => '',
    'unix_socket' => '/run/mysqld/mysqld.sock',
    'charset' => 'utf8mb3',
    'collation' => 'utf8mb3_general_ci',
    'prefix' => '',
    'strict' => true
]);

$capsule->setAsGlobal();

$container = $capsule->getContainer();

$container->instance(
    'db',
    $capsule->getDatabaseManager()
);

$container->bind(
    'db.schema',
    fn ($app) =>
        $app['db']->connection()->getSchemaBuilder()
);

Facade::setFacadeApplication($container);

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

function expectFailure(
    callable $operation,
    string $expected
): void {
    try {
        $operation();
    } catch (Throwable $e) {
        if (!str_contains(
            $e->getMessage(),
            $expected
        )) {
            throw $e;
        }

        check(
            true,
            'Expected rejection: ' . $expected
        );

        return;
    }

    throw new RuntimeException(
        'Expected failure did not occur: ' .
        $expected
    );
}

function cleanTransaction(): bool
{
    return DB::transactionLevel() === 0 &&
        !DB::connection()->getPdo()->inTransaction();
}

function storageSnapshot(): string
{
    return DB::table('files')
        ->orderBy('file_id')
        ->get()
        ->toJson();
}

function identitySnapshot(): string
{
    return DB::table('ar_submission_identities')
        ->orderBy('identity_id')
        ->get()
        ->toJson();
}

function schemaSnapshot(): string
{
    return json_encode([
        DB::selectOne('SHOW CREATE TABLE files'),
        DB::selectOne(
            'SHOW CREATE TABLE ar_submission_identities'
        )
    ], JSON_THROW_ON_ERROR);
}

function verifyStorageIndex(): void
{
    $rows = DB::select(
        'SHOW INDEX FROM files'
    );

    $index = array_values(array_filter(
        $rows,
        fn ($row) =>
            $row->Key_name === 'ar_files_path_idx'
    ));

    check(
        count($index) === 1,
        'Exactly one storage path index column'
    );

    check(
        $index[0]->Column_name === 'path',
        'Storage index covers path'
    );

    check(
        (int) $index[0]->Non_unique === 1,
        'Storage index is nonunique'
    );

    check(
        $index[0]->Sub_part === null,
        'Storage index covers full path'
    );

    check(
        strtoupper($index[0]->Index_type) === 'BTREE',
        'Storage index uses BTREE'
    );
}

function verifyAttachmentColumns(): void
{
    foreach ([
        'submission_file_id',
        'submission_file_storage_id',
        'package_sha256',
        'package_bytes'
    ] as $column) {
        check(
            Schema::hasColumn(
                'ar_submission_identities',
                $column
            ),
            'Attachment column exists: ' . $column
        );
    }
}

function removeAttachmentColumns(): void
{
    DB::statement(
        'ALTER TABLE ar_submission_identities
         DROP INDEX ar_identity_submission_file_uq,
         DROP INDEX ar_identity_storage_file_uq,
         DROP COLUMN submission_file_id,
         DROP COLUMN submission_file_storage_id,
         DROP COLUMN package_sha256,
         DROP COLUMN package_bytes'
    );
}

check(
    DB::selectOne(
        'SELECT DATABASE() AS name'
    )->name === $database,
    'Connected exclusively to isolated database'
);

check(
    cleanTransaction(),
    'Initial transaction state clean'
);

check(
    !Schema::hasTable('ar_submission_identities'),
    'Fresh installation precondition'
);

check(
    DB::table('files')->count() === 3,
    'Exactly three synthetic storage records'
);

$storage = storageSnapshot();

$timeout = (int) DB::selectOne(
    'SELECT @@session.lock_wait_timeout AS value'
)->value;

$migration = new AlexandriaReviewSchemaMigration();

echo "\n=== Fresh installation ===\n";

$migration->up();

check(
    Schema::hasTable('ar_submission_identities'),
    'Fresh identity table created'
);

verifyAttachmentColumns();

verifyStorageIndex();

check(
    storageSnapshot() === $storage,
    'Fresh installation preserves storage records'
);

check(
    DB::table('ar_submission_identities')->count() === 0,
    'Fresh identity table is empty'
);

check(
    cleanTransaction(),
    'Fresh installation leaves no transaction'
);

check(
    (int) DB::selectOne(
        'SELECT @@session.lock_wait_timeout AS value'
    )->value === $timeout,
    'Fresh installation restores lock timeout'
);

echo "\n=== Populate synthetic identity records ===\n";

$identityId = DB::table(
    'ar_submission_identities'
)->insertGetId([
    'context_id' => 1,
    'integration_identifier' => 'synthetic-legacy-1',
    'request_sha256' => str_repeat('a', 64),
    'submission_id' => 1001,
    'publication_id' => 2001
]);

check(
    (int) $identityId > 0,
    'Synthetic legacy identity created'
);

$legacyFields = [
    'identity_id',
    'context_id',
    'integration_identifier',
    'request_sha256',
    'submission_id',
    'publication_id',
    'created_at'
];

$legacy = DB::table(
    'ar_submission_identities'
)->get($legacyFields)->toJson();

echo "\n=== Simulate original legacy schema ===\n";

removeAttachmentColumns();

DB::statement(
    'ALTER TABLE files
     DROP INDEX ar_files_path_idx'
);

check(
    !Schema::hasColumn(
        'ar_submission_identities',
        'submission_file_id'
    ),
    'Legacy attachment columns absent'
);

check(
    DB::table('ar_submission_identities')
        ->get($legacyFields)
        ->toJson() === $legacy,
    'Legacy identity preserved before upgrade'
);

echo "\n=== Upgrade original legacy schema ===\n";

$migration->up();

verifyAttachmentColumns();

verifyStorageIndex();

check(
    DB::table('ar_submission_identities')
        ->get($legacyFields)
        ->toJson() === $legacy,
    'Legacy upgrade preserves original identity'
);

$row = DB::table('ar_submission_identities')
    ->where('identity_id', $identityId)
    ->first();

foreach ([
    'submission_file_id',
    'submission_file_storage_id',
    'package_sha256',
    'package_bytes'
] as $column) {
    check(
        $row->$column === null,
        'Legacy identity has null new field: ' . $column
    );
}

check(
    storageSnapshot() === $storage,
    'Legacy upgrade preserves native storage records'
);

echo "\n=== Populate attachment evidence ===\n";

DB::table('ar_submission_identities')
    ->where('identity_id', $identityId)
    ->update([
        'submission_file_id' => 3001,
        'submission_file_storage_id' => 1,
        'package_sha256' => str_repeat('b', 64),
        'package_bytes' => 601
    ]);

$identities = identitySnapshot();

$schema = schemaSnapshot();

echo "\n=== Five migration replays ===\n";

for ($i = 1; $i <= 5; $i++) {
    $migration->up();

    check(
        identitySnapshot() === $identities,
        "Replay $i preserves attachment evidence"
    );

    check(
        storageSnapshot() === $storage,
        "Replay $i preserves storage records"
    );

    check(
        schemaSnapshot() === $schema,
        "Replay $i preserves table definitions"
    );

    check(
        cleanTransaction(),
        "Replay $i leaves no transaction"
    );
}

echo "\n=== Missing storage index with existing identities ===\n";

DB::statement(
    'ALTER TABLE files
     DROP INDEX ar_files_path_idx'
);

$migration->up();

verifyStorageIndex();

check(
    identitySnapshot() === $identities,
    'Missing-index repair preserves identity evidence'
);

check(
    storageSnapshot() === $storage,
    'Missing-index repair preserves storage records'
);

echo "\n=== Incompatible storage index ===\n";

DB::statement(
    'ALTER TABLE files
     DROP INDEX ar_files_path_idx,
     ADD INDEX ar_files_path_idx (path(32))'
);

$invalidSchema = schemaSnapshot();

expectFailure(
    fn () => $migration->up(),
    'AR incompatible index definition: ar_files_path_idx'
);

check(
    schemaSnapshot() === $invalidSchema,
    'Incompatible index not silently modified'
);

check(
    identitySnapshot() === $identities,
    'Rejected migration preserves identity evidence'
);

DB::statement(
    'ALTER TABLE files
     DROP INDEX ar_files_path_idx'
);

$migration->up();

verifyStorageIndex();

echo "\n=== Missing identity uniqueness constraint ===\n";

DB::statement(
    'ALTER TABLE ar_submission_identities
     DROP INDEX ar_identity_submission_file_uq'
);

expectFailure(
    fn () => $migration->up(),
    'AR required index missing or incomplete: ar_identity_submission_file_uq'
);

check(
    identitySnapshot() === $identities,
    'Missing identity index rejection preserves records'
);

DB::statement(
    'ALTER TABLE ar_submission_identities
     ADD UNIQUE INDEX ar_identity_submission_file_uq
     (submission_file_id)'
);

$migration->up();

echo "\n=== Verify actual uniqueness enforcement ===\n";

$duplicate = [
    'context_id' => 1,
    'integration_identifier' => 'synthetic-duplicate',
    'request_sha256' => str_repeat('c', 64),
    'submission_id' => 1002,
    'publication_id' => 2002,
    'submission_file_id' => 3002,
    'submission_file_storage_id' => 2
];

foreach ([
    'integration_identifier' => 'synthetic-legacy-1',
    'submission_id' => 1001,
    'publication_id' => 2001,
    'submission_file_id' => 3001,
    'submission_file_storage_id' => 1
] as $column => $value) {
    $candidate = $duplicate;

    $candidate[$column] = $value;

    expectFailure(
        fn () => DB::table(
            'ar_submission_identities'
        )->insert($candidate),
        'Duplicate entry'
    );

    check(
        identitySnapshot() === $identities,
        'Duplicate rejected without changing records: ' .
            $column
    );
}

echo "\n=== Partial attachment schema ===\n";

DB::statement(
    'ALTER TABLE ar_submission_identities
     DROP COLUMN package_bytes'
);

$partialSchema = schemaSnapshot();

expectFailure(
    fn () => $migration->up(),
    'AR submission file identity schema incomplete'
);

check(
    schemaSnapshot() === $partialSchema,
    'Partial schema not silently modified'
);

DB::statement(
    'ALTER TABLE ar_submission_identities
     ADD COLUMN package_bytes
     BIGINT UNSIGNED NULL'
);

DB::table('ar_submission_identities')
    ->where('identity_id', $identityId)
    ->update(['package_bytes' => 601]);

$migration->up();

check(
    identitySnapshot() === $identities,
    'Restored isolated schema preserves evidence'
);

echo "\n=== Active transaction protection ===\n";

DB::beginTransaction();

try {
    expectFailure(
        fn () => $migration->up(),
        'AR schema migration requires no active transaction'
    );

    check(
        DB::transactionLevel() === 1 &&
        DB::connection()->getPdo()->inTransaction(),
        'Caller transaction remains active'
    );
} finally {
    DB::rollBack();
}

expectFailure(
    fn () => $migration->down(),
    'AR identity records must not be automatically removed'
);

echo "\n=== Final isolated database invariants ===\n";

$migration->up();

verifyAttachmentColumns();

verifyStorageIndex();

check(
    storageSnapshot() === $storage,
    'All synthetic storage records unchanged'
);

check(
    identitySnapshot() === $identities,
    'All synthetic identity evidence unchanged'
);

check(
    (int) DB::selectOne(
        'SELECT @@session.lock_wait_timeout AS value'
    )->value === $timeout,
    'Original session lock timeout preserved'
);

check(
    cleanTransaction(),
    'Final transaction state clean'
);

echo "\nTotal isolated migration checks passed: $passed\n";

echo "ISOLATED SCHEMA MIGRATION REGRESSION PASSED\n";
