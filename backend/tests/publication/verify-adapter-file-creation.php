<?php

require '/var/www/journal/tools/bootstrap.php';

require_once '/var/www/journal/plugins/generic/alexandriaReview/SubmissionFileIdentityRepository.php';

use Illuminate\Support\Facades\DB;
use PKP\config\Config;
use APP\plugins\generic\alexandriaReview\SubmissionFileIdentityRepository;

$count = 0;

function check($condition, $message) {
    global $count;

    if (!$condition) {
        throw new RuntimeException("FAIL: $message");
    }

    $count++;
    echo "PASS: $message\n";
}

$id = 'ar-file-concurrency-test-adapter-1cf6498e8e167845';
$sha = 'd34533e068ec8a49204edcd906d630893b0116685bc64908045731b83e5def80';

$row = DB::table('ar_submission_identities')
    ->where('context_id', 1)
    ->where('integration_identifier', $id)
    ->first();

check($row !== null, 'Durable identity exists');

check(
    (int)$row->submission_id === 50 &&
    (int)$row->publication_id === 50,
    'Correct submission and publication'
);

check(
    (int)$row->submission_file_id === 151 &&
    (int)$row->submission_file_storage_id === 113,
    'Correct committed file identities'
);

check(
    $row->package_sha256 === $sha &&
    (int)$row->package_bytes === 601,
    'Correct committed package evidence'
);

check(
    DB::table('submission_files')
        ->where('submission_id', 50)->count() === 1,
    'Exactly one native submission file'
);

$file = DB::table('files')
    ->where('file_id', 113)->first();

check($file !== null, 'Storage record exists');

check(
    DB::table('files')
        ->where('path', $file->path)->count() === 1,
    'Exactly one matching storage record'
);

$root = rtrim(Config::getVar('files', 'files_dir'), '/');
$path = $root . '/' . $file->path;

check(is_file($path), 'Physical package exists');
check(filesize($path) === 601, 'Physical size verified');
check(hash_file('sha256', $path) === $sha,
    'Physical checksum verified');

$physical = glob(dirname($path) . '/ar-submission-*.pdf');

check(
    is_array($physical) && count($physical) === 1,
    'No duplicate or orphaned AR PDFs in fixture directory'
);

$repo = new SubmissionFileIdentityRepository();

for ($i = 0; $i < 5; $i++) {
    $result = $repo->recover(1, $id, 50, 50);

    check(
        $result !== null &&
        $result['submission_file_id'] === 151 &&
        $result['file_id'] === 113 &&
        $result['sha256'] === $sha &&
        $result['bytes'] === 601 &&
        $result['created'] === false,
        'Independent recovery ' . ($i + 1)
    );
}

check(
    DB::transactionLevel() === 0 &&
    !DB::connection()->getPdo()->inTransaction(),
    'No outstanding transaction'
);

echo "\nTotal checks passed: $count\n";
echo "337C-5E-1 PASSED\n";
