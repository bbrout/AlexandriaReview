<?php

require '/var/www/journal/tools/bootstrap.php';

require_once '/var/www/journal/plugins/generic/alexandriaReview/SubmissionFileReconciliationRepository.php';

use Illuminate\Support\Facades\DB;
use APP\plugins\generic\alexandriaReview\SubmissionFileReconciliationRepository;

$work = $argv[1];
$id = trim(file_get_contents($work . '/identifier'));

if ($id !== 'ar-file-concurrency-test-crash-efcee5f2bbcae7c5') {
    throw new RuntimeException('Unexpected crash fixture');
}

$repo = new SubmissionFileReconciliationRepository();

DB::statement(
    'SET SESSION innodb_lock_wait_timeout = 30'
);

file_put_contents(
    $work . '/inspector-ready',
    (string) getmypid()
);

$started = microtime(true);

$result = $repo->inspect(1, $id, 51, 51);

$result['elapsed_seconds'] = microtime(true) - $started;

$result['transaction_closed'] =
    DB::transactionLevel() === 0 &&
    !DB::connection()->getPdo()->inTransaction();

file_put_contents(
    $work . '/inspection.tmp',
    json_encode($result, JSON_THROW_ON_ERROR)
);

rename(
    $work . '/inspection.tmp',
    $work . '/inspection.json'
);
