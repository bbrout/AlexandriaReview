<?php

require '/var/www/journal/tools/bootstrap.php';

require_once $argv[1] .
    '/InstrumentedQuarantineRepository.php';

use Illuminate\Support\Facades\DB;
use APP\plugins\generic\alexandriaReview\InstrumentedQuarantineRepository;

$stage = $argv[1];
$checkpoint = $argv[2];

if (!in_array(
    $checkpoint,
    ['prepared', 'moved', 'completed'],
    true
)) {
    throw new RuntimeException('Invalid checkpoint');
}

$workspace = $stage . '/work/' . $checkpoint;

putenv('AR_CRASH_CHECKPOINT=' . $checkpoint);
putenv('AR_CRASH_WORKSPACE=' . $workspace);

$root = '/var/ojs_files';

$identifier =
    'ar-file-concurrency-test-crash-efcee5f2bbcae7c5';

$filename =
    'ar-submission-' .
    bin2hex(random_bytes(16)) .
    '.pdf';

$relative =
    'journals/1/articles/51/' . $filename;

$source = $root . '/' . $relative;

$fixture = $root .
    '/ar-quarantine/' .
    '579a4312b29f17b91eee67c5d22ed4eb/package.pdf';

if (
    file_exists($source) ||
    is_link($source) ||
    DB::table('files')
        ->where('path', $relative)
        ->exists()
) {
    throw new RuntimeException(
        'Disposable source collision'
    );
}

if (!copy($fixture, $source)) {
    throw new RuntimeException(
        'Disposable source creation failed'
    );
}

clearstatcache(true, $source);

$stat = lstat($source);

$evidence = [
    'device' => $stat['dev'],
    'inode' => $stat['ino'],
    'bytes' => $stat['size'],
    'modified_epoch' => $stat['mtime'],
    'sha256' => hash_file('sha256', $source)
];

$initial = [
    'checkpoint' => $checkpoint,
    'source' => $source,
    'relative_path' => $relative,
    'evidence' => $evidence,
    'pid' => getmypid()
];

file_put_contents(
    $workspace . '/initial.json',
    json_encode(
        $initial,
        JSON_PRETTY_PRINT |
        JSON_UNESCAPED_SLASHES |
        JSON_THROW_ON_ERROR
    )
);

$repository = new InstrumentedQuarantineRepository();

$repository->quarantine(
    1,
    $identifier,
    51,
    51,
    $filename,
    $evidence,
    0
);

throw new RuntimeException(
    'Worker unexpectedly returned from quarantine'
);
