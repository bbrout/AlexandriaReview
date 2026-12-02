<?php

require '/var/www/journal/tools/bootstrap.php';

$plugin = '/var/www/journal/plugins/generic/alexandriaReview';

require_once "$plugin/SubmissionFileIdentityRepository.php";
require_once "$plugin/NativeSubmissionFileCreator.php";

use APP\facades\Repo;
use Illuminate\Support\Facades\DB;
use APP\plugins\generic\alexandriaReview\SubmissionFileIdentityRepository;
use APP\plugins\generic\alexandriaReview\NativeSubmissionFileCreator;

try {
    $identifier = $argv[1] ?? '';
    $sid = (int) ($argv[2] ?? 0);
    $pid = (int) ($argv[3] ?? 0);
    $path = $argv[4] ?? '';
    $barrier = $argv[5] ?? '';

    if (
        !preg_match(
            '/^ar-file-concurrency-test-[A-Za-z0-9-]+$/D',
            $identifier
        ) ||
        $sid <= 0 || $pid <= 0 ||
        !is_readable($path) ||
        $barrier === ''
    ) {
        throw new RuntimeException('invalid_test_parameters');
    }

    $context = \PKP\db\DAORegistry::getDAO(
        'JournalDAO'
    )->getById(1);

    $submission = Repo::submission()->get($sid, 1);
    $user = Repo::user()->get(1);

    $repo = new SubmissionFileIdentityRepository();
    $creator = new NativeSubmissionFileCreator();

    $deadline = microtime(true) + 30;

    while (!is_file($barrier)) {
        if (microtime(true) > $deadline) {
            throw new RuntimeException('barrier_timeout');
        }

        clearstatcache(true, $barrier);
        usleep(10000);
    }

    $result = $repo->createOrRecover(
        1,
        $identifier,
        $sid,
        $pid,
        hash_file('sha256', $path),
        filesize($path),
        function () use (
            $creator, $context, $submission,
            $user, $path, $pid
        ) {
            return $creator->create(
                $context, $submission,
                $user, $path, 1, $pid
            );
        },
        function () use ($creator) {
            $creator->cleanup();
        }
    );

    if (
        DB::transactionLevel() !== 0 ||
        DB::connection()->getPdo()->inTransaction()
    ) {
        throw new RuntimeException('outstanding_transaction');
    }

    echo json_encode($result, JSON_THROW_ON_ERROR) . PHP_EOL;

} catch (\Throwable $e) {
    fwrite(
        STDERR,
        get_class($e) . ': ' . $e->getMessage() . PHP_EOL
    );
    exit(1);
}
