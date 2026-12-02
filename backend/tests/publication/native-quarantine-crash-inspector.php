<?php

require '/var/www/journal/tools/bootstrap.php';

$plugin = '/var/www/journal/plugins/generic/alexandriaReview/';

require_once $plugin .
    'SubmissionFileQuarantineRecovery.php';

require_once $plugin .
    'SubmissionFileIdentityRepository.php';

use Illuminate\Support\Facades\DB;
use APP\plugins\generic\alexandriaReview\SubmissionFileQuarantineRecovery;
use APP\plugins\generic\alexandriaReview\SubmissionFileIdentityRepository;

$operationId = $argv[1];

$recovery = new SubmissionFileQuarantineRecovery();
$identity = new SubmissionFileIdentityRepository();

DB::statement(
    'SET SESSION innodb_lock_wait_timeout = 15'
);

$report = $recovery->inspect($operationId);

$attachment = $identity->recover(
    1,
    'ar-file-concurrency-test-crash-efcee5f2bbcae7c5',
    51,
    51
);

$result = [
    'report' => $report,
    'committed_attachment' => $attachment,
    'transaction_closed' =>
        DB::transactionLevel() === 0 &&
        !DB::connection()->getPdo()->inTransaction()
];

echo json_encode(
    $result,
    JSON_UNESCAPED_SLASHES |
    JSON_THROW_ON_ERROR
) . PHP_EOL;
