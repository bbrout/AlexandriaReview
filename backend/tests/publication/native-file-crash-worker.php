<?php

require '/var/www/journal/tools/bootstrap.php';

$plugin = '/var/www/journal/plugins/generic/alexandriaReview/';

require_once $plugin . 'SubmissionFileIdentityRepository.php';
require_once $plugin . 'NativeSubmissionFileCreator.php';

use APP\facades\Repo;
use Illuminate\Support\Facades\DB;
use PKP\db\DAORegistry;
use APP\plugins\generic\alexandriaReview\SubmissionFileIdentityRepository;
use APP\plugins\generic\alexandriaReview\NativeSubmissionFileCreator;

$work = $argv[1];
$id = trim(file_get_contents($work . '/identifier'));

if ($id !== 'ar-file-concurrency-test-crash-efcee5f2bbcae7c5') {
    throw new RuntimeException('Unexpected crash fixture');
}

$sid = 51;
$pid = 51;
$pdf = '/tmp/ar-test-337C-5C/package.pdf';

$context = DAORegistry::getDAO('JournalDAO')->getById(1);
$submission = Repo::submission()->get($sid, 1);
$user = Repo::user()->get(1);

$repo = new SubmissionFileIdentityRepository();
$creator = new NativeSubmissionFileCreator();

$repo->createOrRecover(
    1,
    $id,
    $sid,
    $pid,
    hash_file('sha256', $pdf),
    filesize($pdf),

    function () use (
        $creator,
        $context,
        $submission,
        $user,
        $pdf,
        $pid,
        $work
    ) {
        $result = $creator->create(
            $context,
            $submission,
            $user,
            $pdf,
            1,
            $pid
        );

        if (DB::transactionLevel() !== 1 ||
            !DB::connection()->getPdo()->inTransaction()) {
            throw new RuntimeException(
                'Writer transaction is not active'
            );
        }

        $evidence = [
            'process_id' => getmypid(),
            'connection_id' => DB::selectOne(
                'SELECT CONNECTION_ID() AS id'
            )->id,
            'storage_path' => $creator->getStoragePath(),
            'native_file' => $result,
        ];

        file_put_contents(
            $work . '/writer-ready.tmp',
            json_encode($evidence, JSON_THROW_ON_ERROR)
        );

        rename(
            $work . '/writer-ready.tmp',
            $work . '/writer-ready.json'
        );

        // Remain inside the actual attachment transaction.
        // Normal timeout permits rollback and cleanup if the
        // supervising test fails to terminate this worker.
        $deadline = microtime(true) + 90;

        while (microtime(true) < $deadline) {
            usleep(100000);
        }

        throw new RuntimeException(
            'Crash-test supervisor timeout'
        );
    },

    function () use ($creator, $work) {
        file_put_contents(
            $work . '/cleanup-invoked',
            'yes'
        );

        $creator->cleanup();
    }
);

throw new RuntimeException(
    'Crash worker unexpectedly completed'
);
