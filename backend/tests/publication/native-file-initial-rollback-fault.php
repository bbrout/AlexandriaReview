<?php

require '/var/www/journal/tools/bootstrap.php';

$plugin = '/var/www/journal/plugins/generic/alexandriaReview/';

require_once $plugin . 'SubmissionFileIdentityRepository.php';
require_once $plugin . 'NativeSubmissionFileCreator.php';
require_once $plugin . 'SubmissionFileReconciliationRepository.php';

use APP\facades\Repo;
use Illuminate\Support\Facades\DB;
use Illuminate\Events\Dispatcher;
use Illuminate\Database\Events\TransactionRolledBack;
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

$work = $argv[1];

$fixture = json_decode(
    file_get_contents($work . '/fixture.json'),
    true,
    512,
    JSON_THROW_ON_ERROR
);

$id = $fixture['identifier'];
$sid = (int) $fixture['submission_id'];
$pid = (int) $fixture['publication_id'];

$pdf = $work . '/package.pdf';
$sha256 = hash_file('sha256', $pdf);
$bytes = filesize($pdf);

check(
    preg_match(
        '/^ar-file-concurrency-test-rollback-[a-f0-9]{16}$/D',
        $id
    ) === 1 &&
    $sid > 52 &&
    $pid > 0,
    'Correct disposable fixture selected'
);

check(
    $bytes === 601 &&
    $sha256 ===
        'd34533e068ec8a49204edcd906d630893b0116685bc64908045731b83e5def80',
    'Correct disposable PDF'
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

$original = (array) DB::table('ar_submission_identities')
    ->where('context_id', 1)
    ->where('integration_identifier', $id)
    ->first();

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
    TransactionRolledBack::class,
    function () use (&$injected) {
        $injected++;

        throw new RuntimeException(
            'Injected failure after initial attachment rollback'
        );
    }
);

$old->setEventDispatcher($dispatcher);

echo "\n=== Inject uncertain rollback ===\n";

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

            throw new RuntimeException(
                'Injected failure after native file creation'
            );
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
        'ar_submission_file_rollback_outcome_unknown',
    'Uncertain rollback correctly reported'
);

check(
    $caught->getPrevious() !== null &&
    $caught->getPrevious()->getMessage() ===
        'Injected failure after initial attachment rollback',
    'Rollback failure cause preserved'
);

check(
    $created === 1 && $native !== null,
    'Native file created before rollback'
);

check(
    $injected === 1,
    'Rollback acknowledgement fault injected once'
);

check(
    $cleaned === 0,
    'No physical cleanup after uncertain rollback'
);

check(
    $old->getRawPdo() === null &&
    $old->transactionLevel() === 0,
    'Uncertain database connection discarded'
);

$fresh = DB::connection();

check(
    $fresh !== $old &&
    $fresh->transactionLevel() === 0 &&
    !$fresh->getPdo()->inTransaction(),
    'Fresh database connection established'
);

check(
    DB::selectOne(
        'SELECT @@session.time_zone AS timezone'
    )->timezone === date('P'),
    'OJS session timezone preserved'
);

echo "\n=== Independently establish rollback outcome ===\n";

check(
    (array) DB::table('ar_submission_identities')
        ->where('context_id', 1)
        ->where('integration_identifier', $id)
        ->first() === $original,
    'Original durable identity unchanged'
);

check(
    !DB::table('submission_files')
        ->where('submission_id', $sid)
        ->exists(),
    'Native attachment insertion rolled back'
);

check(
    !DB::table('files')
        ->where('file_id', $native['file_id'])
        ->exists(),
    'Native storage insertion rolled back'
);

$relative = $creator->getStoragePath();

$root = realpath(
    Config::getVar('files', 'files_dir')
);

$physical = $root . '/' . $relative;

check(
    dirname($relative) ===
        "journals/1/articles/$sid",
    'Abandoned file confined to disposable submission'
);

check(
    is_file($physical) &&
    !is_link($physical) &&
    hash_file('sha256', $physical) === $sha256 &&
    filesize($physical) === $bytes,
    'Abandoned physical package preserved intact'
);

check(
    !DB::table('files')
        ->where('path', $relative)
        ->exists(),
    'No durable reference to abandoned package'
);

check(
    $repo->recover(
        1, $id, $sid, $pid
    ) === null,
    'No committed attachment recoverable'
);

$report = $reconciliation->inspect(
    1, $id, $sid, $pid
);

check(
    !$report['identity_has_file'] &&
    count($report['referenced']) === 0 &&
    count($report['orphan_candidates']) === 1,
    'Reconciliation identifies one orphan'
);

check(
    $report['orphan_candidates'][0]['path'] ===
        $relative &&
    $report['orphan_candidates'][0]['reference_count'] === 0,
    'Correct abandoned physical file identified'
);

echo "\n=== Retry original attachment ===\n";

$retryCreator = new NativeSubmissionFileCreator();

$result = $repo->createOrRecover(
    1,
    $id,
    $sid,
    $pid,
    $sha256,
    $bytes,

    function () use (
        $retryCreator,
        $context,
        $submission,
        $user,
        $pdf,
        $pid,
        &$created
    ) {
        $created++;

        return $retryCreator->create(
            $context,
            $submission,
            $user,
            $pdf,
            1,
            $pid
        );
    },

    function () use ($retryCreator, &$cleaned) {
        $cleaned++;
        $retryCreator->cleanup();
    }
);

check(
    $result['created'] === true,
    'Retry successfully creates attachment'
);

check(
    $result['submission_file_id'] !==
        $native['submission_file_id'] &&
    $result['file_id'] !== $native['file_id'],
    'Rolled-back native identities not reused'
);

check(
    $created === 2 && $cleaned === 0,
    'Expected creation and cleanup counts'
);

check(
    DB::table('submission_files')
        ->where('submission_id', $sid)
        ->count() === 1,
    'Exactly one durable native attachment'
);

check(
    $retryCreator->getStoragePath() !== $relative,
    'Retry uses distinct physical storage path'
);

for ($i = 1; $i <= 5; $i++) {
    $recovered = $repo->recover(
        1, $id, $sid, $pid
    );

    check(
        $recovered !== null &&
        $recovered['submission_file_id'] ===
            $result['submission_file_id'] &&
        $recovered['file_id'] ===
            $result['file_id'] &&
        $recovered['sha256'] === $sha256 &&
        $recovered['bytes'] === $bytes,
        "Independent attachment recovery $i"
    );
}

$final = $reconciliation->inspect(
    1, $id, $sid, $pid
);

check(
    $final['identity_has_file'] &&
    count($final['referenced']) === 1 &&
    count($final['orphan_candidates']) === 1,
    'Exactly one committed file and one orphan'
);

check(
    $final['orphan_candidates'][0]['path'] ===
        $relative &&
    hash_file('sha256', $physical) === $sha256,
    'Original abandoned package remains intact'
);

check(
    DB::transactionLevel() === 0 &&
    !DB::connection()->getPdo()->inTransaction(),
    'No outstanding transaction'
);

$evidence = [
    'fixture' => $fixture,
    'rolled_back_native' => $native,
    'recovered_attachment' => $result,
    'reconciliation' => $final
];

file_put_contents(
    $work . '/rollback-evidence.json',
    json_encode(
        $evidence,
        JSON_PRETTY_PRINT |
        JSON_UNESCAPED_SLASHES |
        JSON_THROW_ON_ERROR
    )
);

echo "\n=== Durable rollback recovery evidence ===\n";

echo json_encode(
    $evidence,
    JSON_PRETTY_PRINT |
    JSON_UNESCAPED_SLASHES |
    JSON_THROW_ON_ERROR
) . PHP_EOL;

echo "\nTotal checks passed: $passed\n";
