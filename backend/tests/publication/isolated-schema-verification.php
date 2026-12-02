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

$migration = new AlexandriaReviewSchemaMigration();

$migration->verifySchema();

check(true, 'Valid isolated schema accepted');

$baseline = identitySnapshot();
$storage = storageSnapshot();

function testInvalidSchema(
    AlexandriaReviewSchemaMigration $migration,
    string $change,
    string $restore,
    string $expected
): void {
    $before = schemaSnapshot();

    DB::statement($change);

    try {
        $invalid = schemaSnapshot();

        check(
            $invalid !== $before,
            'Invalid schema alteration actually applied'
        );

        expectFailure(
            fn () => $migration->verifySchema(),
            $expected
        );

        check(
            schemaSnapshot() === $invalid,
            'Verification does not modify invalid schema'
        );
    } finally {
        DB::statement($restore);
    }

    $migration->verifySchema();

    check(true, 'Restored schema accepted');
}

echo "\n=== Column type and signedness ===\n";

testInvalidSchema(
    $migration,
    'ALTER TABLE ar_submission_identities
     MODIFY package_bytes BIGINT NULL',
    'ALTER TABLE ar_submission_identities
     MODIFY package_bytes BIGINT UNSIGNED NULL',
    'AR incompatible column definition: package_bytes'
);

testInvalidSchema(
    $migration,
    'ALTER TABLE ar_submission_identities
     MODIFY submission_file_id INT NULL',
    'ALTER TABLE ar_submission_identities
     MODIFY submission_file_id BIGINT NULL',
    'AR incompatible column definition: submission_file_id'
);

echo "\n=== Nullability and defaults ===\n";

testInvalidSchema(
    $migration,
    'ALTER TABLE ar_submission_identities
     MODIFY package_bytes BIGINT UNSIGNED NOT NULL',
    'ALTER TABLE ar_submission_identities
     MODIFY package_bytes BIGINT UNSIGNED NULL',
    'AR incompatible column definition: package_bytes'
);

testInvalidSchema(
    $migration,
    'ALTER TABLE ar_submission_identities
     ALTER COLUMN package_bytes SET DEFAULT 1',
    'ALTER TABLE ar_submission_identities
     ALTER COLUMN package_bytes DROP DEFAULT',
    'AR incompatible column default: package_bytes'
);

echo "\n=== Character length and collation ===\n";

testInvalidSchema(
    $migration,
    'ALTER TABLE ar_submission_identities
     MODIFY package_sha256 CHAR(65) NULL',
    'ALTER TABLE ar_submission_identities
     MODIFY package_sha256 CHAR(64) NULL',
    'AR incompatible column definition: package_sha256'
);

testInvalidSchema(
    $migration,
    'ALTER TABLE ar_submission_identities
     MODIFY integration_identifier VARCHAR(128)
     CHARACTER SET utf8mb4
     COLLATE utf8mb4_general_ci NOT NULL',
    'ALTER TABLE ar_submission_identities
     MODIFY integration_identifier VARCHAR(128)
     CHARACTER SET utf8mb4
     COLLATE utf8mb4_bin NOT NULL',
    'AR incompatible identifier collation'
);

echo "\n=== Identity generation ===\n";

testInvalidSchema(
    $migration,
    'ALTER TABLE ar_submission_identities
     MODIFY identity_id BIGINT UNSIGNED NOT NULL',
    'ALTER TABLE ar_submission_identities
     MODIFY identity_id BIGINT UNSIGNED
     NOT NULL AUTO_INCREMENT',
    'AR identity auto-increment missing'
);

echo "\n=== Timestamp default ===\n";

testInvalidSchema(
    $migration,
    "ALTER TABLE ar_submission_identities
     MODIFY COLUMN created_at
     TIMESTAMP NOT NULL DEFAULT '2020-01-01 00:00:00'",
    'ALTER TABLE ar_submission_identities
     MODIFY COLUMN created_at
     TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP',
    'AR incompatible creation timestamp default'
);

echo "\n=== Missing and incompatible indexes ===\n";

testInvalidSchema(
    $migration,
    'ALTER TABLE files DROP INDEX ar_files_path_idx',
    'ALTER TABLE files ADD INDEX ar_files_path_idx (path)',
    'AR required index missing or incomplete: ar_files_path_idx'
);

testInvalidSchema(
    $migration,
    'ALTER TABLE files
     DROP INDEX ar_files_path_idx,
     ADD INDEX ar_files_path_idx (path(32))',
    'ALTER TABLE files
     DROP INDEX ar_files_path_idx,
     ADD INDEX ar_files_path_idx (path)',
    'AR incompatible index definition: ar_files_path_idx'
);

testInvalidSchema(
    $migration,
    'ALTER TABLE ar_submission_identities
     DROP INDEX ar_identity_storage_file_uq',
    'ALTER TABLE ar_submission_identities
     ADD UNIQUE INDEX ar_identity_storage_file_uq
     (submission_file_storage_id)',
    'AR required index missing or incomplete: ar_identity_storage_file_uq'
);

echo "\n=== Storage engine protection ===\n";

testInvalidSchema(
    $migration,
    'ALTER TABLE files ENGINE=MyISAM',
    'ALTER TABLE files ENGINE=InnoDB',
    'AR required InnoDB table unavailable: files'
);

echo "\n=== Transaction protection ===\n";

DB::beginTransaction();

try {
    expectFailure(
        fn () => $migration->verifySchema(),
        'AR schema verification requires no active transaction'
    );

    check(
        DB::transactionLevel() === 1 &&
        DB::connection()->getPdo()->inTransaction(),
        'Caller transaction remains active'
    );
} finally {
    DB::rollBack();
}

echo "\n=== Final verification ===\n";

$migration->verifySchema();

check(true, 'Final schema accepted');

check(
    identitySnapshot() === $baseline,
    'Synthetic identity evidence unchanged'
);

check(
    storageSnapshot() === $storage,
    'Synthetic storage records unchanged'
);

check(
    cleanTransaction(),
    'Final transaction state clean'
);

echo "\nTotal schema verification checks passed: $passed\n";

echo "SCHEMA VERIFICATION REGRESSION PASSED\n";
