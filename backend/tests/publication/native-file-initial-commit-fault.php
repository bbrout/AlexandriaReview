<?php

require '/var/www/journal/tools/bootstrap.php';

$plugin = '/var/www/journal/plugins/generic/alexandriaReview/';

require_once $plugin . 'SubmissionFileIdentityRepository.php';
require_once $plugin . 'NativeSubmissionFileCreator.php';
require_once $plugin . 'SubmissionFileReconciliationRepository.php';

use APP\facades\Repo;
use Illuminate\Support\Facades\DB;
use Illuminate\Events\Dispatcher;
use Illuminate\Database\Events\TransactionCommitted;
use PKP\db\DAORegistry;
use PKP\config\Config;
use APP\plugins\generic\alexandriaReview\SubmissionFileIdentityRepository;
use APP\plugins\generic\alexandriaReview\NativeSubmissionFileCreator;
use APP\plugins\generic\alexandriaReview\SubmissionFileReconciliationRepository;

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

$work = '/tmp/ar-native-commit.XXotAy';

$id = trim(file_get_contents($work . '/identifier'));

$sid = 52;
$pid = 52;

$pdf = $work . '/package.pdf';

$sha256 = hash_file('sha256', $pdf);
$bytes = filesize($pdf);

check(
    $id === 'ar-file-concurrency-test-commit-7460ca58fbae5360',
    'Correct isolated fixture selected'
);

check(
    $sha256 ===
        'd34533e068ec8a49204edcd906d630893b0116685bc64908045731b83e5def80' &&
    $bytes === 601,
    'Correct disposable package'
);

$repo = new SubmissionFileIdentityRepository();
$creator = new NativeSubmissionFileCreator();
$reconciliation = new SubmissionFileReconciliationRepository();

$before = $reconciliation->inspect(
    1, $id, $sid, $pid
);

check(
    !$before['identity_has_file'] &&
    count($before['referenced']) === 0 &&
    count($before['orphan_candidates']) === 0,
    'Clean initial reconciliation baseline'
);

check(
    !DB::table('submission_files')
        ->where('submission_id', $sid)
        ->exists(),
    'No pre-existing native attachment'
);

$context = DAORegistry::getDAO('JournalDAO')->getById(1);
$submission = Repo::submission()->get($sid, 1);
$user = Repo::user()->get(1);

$created = 0;
$cleaned = 0;
$injected = 0;
$native = null;

$old = DB::connection();

$dispatcher = new Dispatcher();

$dispatcher->listen(
    TransactionCommitted::class,
    function () use (&$injected) {
        $injected++;

        throw new RuntimeException(
            'Injected failure after initial attachment commit'
        );
    }
);

$old->setEventDispatcher($dispatcher);

echo "\n=== Initial attachment with uncertain commit ===\n";

$caught = null;

try {
    $repo->createOrRecover(
        1,
        $id,
        $sid,
        $pid,
        $sha256,
        $bytes,

        function () use (
            $creator,
            $context,
            $submission,
            $user,
            $pdf,
            $pid,
            &$created,
            &$native
        ) {
            $created++;

            $native = $creator->create(
                $context,
                $submission,
                $user,
                $pdf,
                1,
                $pid
            );

            return $native;
        },

        function () use ($creator, &$cleaned) {
            $cleaned++;
            $creator->cleanup();
        }
    );
} catch (Throwable $e) {
    $caught = $e;
}

check(
    $caught !== null &&
    $caught->getMessage() ===
        'ar_submission_file_commit_outcome_unknown',
    'Uncertain commit correctly reported'
);

check(
    $caught->getPrevious() !== null &&
    $caught->getPrevious()->getMessage() ===
        'Injected failure after initial attachment commit',
    'Original failure cause preserved'
);

check(
    $injected === 1,
    'Post-commit fault injected exactly once'
);

check(
    $created === 1 && $native !== null,
    'Native attachment created exactly once'
);

check(
    $cleaned === 0,
    'No cleanup after uncertain commit'
);

check(
    $old->getRawPdo() === null,
    'Uncertain PDO connection discarded'
);

check(
    $old->transactionLevel() === 0,
    'Discarded transaction counter reset'
);

$fresh = DB::connection();

check(
    $fresh !== $old,
    'Fresh database connection established'
);

check(
    $fresh->transactionLevel() === 0 &&
    !$fresh->getPdo()->inTransaction(),
    'Fresh connection has no outstanding transaction'
);

check(
    DB::selectOne(
        'SELECT @@session.time_zone AS timezone'
    )->timezone === date('P'),
    'OJS session timezone preserved'
);

echo "\n=== Independent durable state verification ===\n";

$row = DB::table('ar_submission_identities')
    ->where('context_id', 1)
    ->where('integration_identifier', $id)
    ->first();

check(
    $row !== null &&
    (int) $row->submission_id === $sid &&
    (int) $row->publication_id === $pid,
    'Original native submission identity preserved'
);

check(
    (int) $row->submission_file_id ===
        $native['submission_file_id'] &&
    (int) $row->submission_file_storage_id ===
        $native['file_id'],
    'Native file identities durably committed'
);

check(
    $row->package_sha256 === $sha256 &&
    (int) $row->package_bytes === $bytes,
    'Package evidence durably committed'
);

check(
    DB::table('submission_files')
        ->where('submission_id', $sid)
        ->count() === 1,
    'Exactly one committed native attachment'
);

$relative = $creator->getStoragePath();

$physical = realpath(
    Config::getVar('files', 'files_dir')
) . '/' . $relative;

check(
    dirname($relative) ===
        'journals/1/articles/52',
    'Physical file confined to disposable submission'
);

check(
    is_file($physical) &&
    !is_link($physical),
    'Committed physical package preserved'
);

check(
    hash_file('sha256', $physical) === $sha256 &&
    filesize($physical) === $bytes,
    'Committed physical package integrity verified'
);

check(
    DB::table('files')
        ->where('path', $relative)
        ->count() === 1,
    'Exactly one durable storage reference'
);

$original = (array) $row;

echo "\n=== Exact retries following uncertain commit ===\n";

for ($i = 1; $i <= 5; $i++) {
    $result = $repo->createOrRecover(
        1,
        $id,
        $sid,
        $pid,
        $sha256,
        $bytes,

        function () use (&$created) {
            $created++;

            throw new RuntimeException(
                'Unexpected duplicate creation'
            );
        },

        function () use (&$cleaned) {
            $cleaned++;

            throw new RuntimeException(
                'Unexpected cleanup'
            );
        }
    );

    check(
        $result['created'] === false &&
        $result['submission_file_id'] ===
            $native['submission_file_id'] &&
        $result['file_id'] ===
            $native['file_id'] &&
        $result['sha256'] === $sha256 &&
        $result['bytes'] === $bytes,
        "Exact retry $i recovered committed attachment"
    );
}

check(
    $created === 1,
    'No duplicate native creation'
);

check(
    $cleaned === 0,
    'No erroneous cleanup during recovery'
);

check(
    (array) DB::table('ar_submission_identities')
        ->where('context_id', 1)
        ->where('integration_identifier', $id)
        ->first() === $original,
    'Complete durable identity unchanged'
);

$report = $reconciliation->inspect(
    1, $id, $sid, $pid
);

check(
    $report['identity_has_file'] === true &&
    count($report['referenced']) === 1 &&
    count($report['orphan_candidates']) === 0,
    'Reconciliation confirms one committed file and no orphans'
);

check(
    DB::transactionLevel() === 0 &&
    !DB::connection()->getPdo()->inTransaction(),
    'No outstanding transaction'
);

$evidence = [
    'integration_identifier' => $id,
    'submission_id' => $sid,
    'publication_id' => $pid,
    'submission_file_id' =>
        $native['submission_file_id'],
    'file_id' => $native['file_id'],
    'storage_path' => $relative,
    'sha256' => $sha256,
    'bytes' => $bytes,
];

file_put_contents(
    $work . '/committed-evidence.json',
    json_encode(
        $evidence,
        JSON_PRETTY_PRINT |
        JSON_UNESCAPED_SLASHES |
        JSON_THROW_ON_ERROR
    )
);

echo "\n=== Durable uncertain-commit evidence ===\n";

echo json_encode(
    $evidence,
    JSON_PRETTY_PRINT |
    JSON_UNESCAPED_SLASHES |
    JSON_THROW_ON_ERROR
) . PHP_EOL;

echo "\nTotal checks passed: $passed\n";

echo "INITIAL ATTACHMENT UNCERTAIN COMMIT PASSED\n";
