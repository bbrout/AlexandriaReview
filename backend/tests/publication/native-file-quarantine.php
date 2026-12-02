<?php

require '/var/www/journal/tools/bootstrap.php';

$plugin = '/var/www/journal/plugins/generic/alexandriaReview/';

require_once $plugin . 'SubmissionFileQuarantineRepository.php';
require_once $plugin . 'SubmissionFileReconciliationRepository.php';
require_once $plugin . 'SubmissionFileIdentityRepository.php';

use Illuminate\Support\Facades\DB;
use PKP\config\Config;
use APP\plugins\generic\alexandriaReview\SubmissionFileQuarantineRepository;
use APP\plugins\generic\alexandriaReview\SubmissionFileReconciliationRepository;
use APP\plugins\generic\alexandriaReview\SubmissionFileIdentityRepository;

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

$root = realpath(
    Config::getVar('files', 'files_dir')
);

$sha256 =
    'd34533e068ec8a49204edcd906d630893b0116685bc64908045731b83e5def80';

$fixtures = [
    51 => [
        'identifier' =>
            'ar-file-concurrency-test-crash-efcee5f2bbcae7c5',
        'orphan' =>
            'ar-submission-07b9a1ba71f70a0c525c889a367869f3.pdf',
        'inode' => 334577,
        'mtime' => 1796063706,
        'native_file' => 153,
        'storage_file' => 115
    ],
    53 => [
        'identifier' =>
            'ar-file-concurrency-test-rollback-1cceade439f2c275',
        'orphan' =>
            'ar-submission-8f5d0340d5af060f3b3d6e8ba9a7a90a.pdf',
        'inode' => 334632,
        'mtime' => 1796064219,
        'native_file' => 156,
        'storage_file' => 118
    ]
];

$quarantine = new SubmissionFileQuarantineRepository();
$reconciliation = new SubmissionFileReconciliationRepository();
$identity = new SubmissionFileIdentityRepository();

$baselineFiles = DB::table('files')
    ->orderBy('file_id')
    ->get()
    ->toJson();

$baselineIdentities = DB::table('ar_submission_identities')
    ->orderBy('identity_id')
    ->get()
    ->toJson();

$operations = [];

echo "=== Preflight both genuine orphan fixtures ===\n";

foreach ($fixtures as $sid => $fixture) {
    $id = $fixture['identifier'];

    $report = $reconciliation->inspect(
        1, $id, $sid, $sid
    );

    $relative =
        "journals/1/articles/$sid/" .
        $fixture['orphan'];

    $source = $root . '/' . $relative;

    check(
        $report['identity_has_file'] &&
        count($report['referenced']) === 1 &&
        count($report['orphan_candidates']) === 1,
        "Fixture $sid reconciliation baseline"
    );

    check(
        $report['orphan_candidates'][0]['path'] ===
            $relative &&
        $report['orphan_candidates'][0]['reference_count'] === 0,
        "Fixture $sid exact orphan identified"
    );

    $stat = lstat($source);

    check(
        $stat !== false &&
        $stat['dev'] === 64769 &&
        $stat['ino'] === $fixture['inode'] &&
        $stat['mtime'] === $fixture['mtime'] &&
        $stat['size'] === 601 &&
        $stat['nlink'] === 1 &&
        !is_link($source) &&
        hash_file('sha256', $source) === $sha256,
        "Fixture $sid original physical evidence"
    );

    $committed = $identity->recover(
        1, $id, $sid, $sid
    );

    check(
        $committed !== null &&
        $committed['submission_file_id'] ===
            $fixture['native_file'] &&
        $committed['file_id'] ===
            $fixture['storage_file'] &&
        $committed['sha256'] === $sha256,
        "Fixture $sid committed attachment verified"
    );
}

foreach ($fixtures as $sid => $fixture) {
    echo "\n=== Quarantine fixture $sid ===\n";

    $id = $fixture['identifier'];

    $relative =
        "journals/1/articles/$sid/" .
        $fixture['orphan'];

    $source = $root . '/' . $relative;

    $expected = [
        'device' => 64769,
        'inode' => $fixture['inode'],
        'bytes' => 601,
        'modified_epoch' => $fixture['mtime'],
        'sha256' => $sha256
    ];

    // Explicit test-only grace-period override.
    $result = $quarantine->quarantine(
        1,
        $id,
        $sid,
        $sid,
        $fixture['orphan'],
        $expected,
        0
    );

    check(
        $result['mode'] === 'quarantined',
        "Fixture $sid quarantine succeeded"
    );

    $operationId = $result['operation_id'];

    check(
        preg_match(
            '/^[a-f0-9]{32}$/D',
            $operationId
        ) === 1,
        "Fixture $sid unique operation identifier"
    );

    $directory =
        $root . '/ar-quarantine/' . $operationId;

    $destination = $directory . '/package.pdf';

    clearstatcache(true, $source);

    check(
        !file_exists($source) &&
        !is_link($source),
        "Fixture $sid original orphan path removed"
    );

    check(
        is_file($destination) &&
        !is_link($destination) &&
        filesize($destination) === 601 &&
        hash_file('sha256', $destination) === $sha256,
        "Fixture $sid quarantined PDF intact"
    );

    $stat = lstat($destination);

    check(
        $stat['dev'] === $expected['device'] &&
        $stat['ino'] === $expected['inode'] &&
        $stat['nlink'] === 1,
        "Fixture $sid original physical inode preserved"
    );

    $manifest = json_decode(
        file_get_contents(
            $directory . '/manifest.json'
        ),
        true,
        512,
        JSON_THROW_ON_ERROR
    );

    $completed = json_decode(
        file_get_contents(
            $directory . '/completed.json'
        ),
        true,
        512,
        JSON_THROW_ON_ERROR
    );

    check(
        $manifest['operation_id'] === $operationId &&
        $manifest['integration_identifier'] === $id &&
        $manifest['context_id'] === 1 &&
        $manifest['submission_id'] === $sid &&
        $manifest['publication_id'] === $sid,
        "Fixture $sid manifest identity correct"
    );

    check(
        $manifest['original_path'] === $relative &&
        $manifest['quarantine_path'] ===
            "ar-quarantine/$operationId/package.pdf",
        "Fixture $sid manifest paths correct"
    );

    check(
        $manifest['evidence'] === $expected &&
        $manifest['reference_count_at_inspection'] === 0,
        "Fixture $sid manifest evidence correct"
    );

    check(
        $completed['operation_id'] === $operationId &&
        $completed['evidence'] === $expected,
        "Fixture $sid completion evidence correct"
    );

    check(
        (fileperms($directory) & 0777) === 0700 &&
        (fileperms(
            $directory . '/manifest.json'
        ) & 0777) === 0600 &&
        (fileperms(
            $directory . '/completed.json'
        ) & 0777) === 0600,
        "Fixture $sid protected quarantine permissions"
    );

    $report = $reconciliation->inspect(
        1, $id, $sid, $sid
    );

    check(
        $report['identity_has_file'] &&
        count($report['referenced']) === 1 &&
        count($report['orphan_candidates']) === 0,
        "Fixture $sid clean reconciliation after quarantine"
    );

    for ($i = 1; $i <= 3; $i++) {
        $recovered = $identity->recover(
            1, $id, $sid, $sid
        );

        check(
            $recovered !== null &&
            $recovered['submission_file_id'] ===
                $fixture['native_file'] &&
            $recovered['file_id'] ===
                $fixture['storage_file'] &&
            $recovered['sha256'] === $sha256 &&
            $recovered['bytes'] === 601,
            "Fixture $sid committed attachment recovery $i"
        );
    }

    $caught = null;

    try {
        $quarantine->quarantine(
            1,
            $id,
            $sid,
            $sid,
            $fixture['orphan'],
            $expected,
            0
        );
    } catch (Throwable $e) {
        $caught = $e;
    }

    check(
        $caught !== null &&
        $caught->getMessage() ===
            'ar_quarantine_unsafe_physical_file',
        "Fixture $sid repeated quarantine safely rejected"
    );

    check(
        DB::transactionLevel() === 0 &&
        !DB::connection()->getPdo()->inTransaction(),
        "Fixture $sid no outstanding transaction"
    );

    $operations[] = $result;
}

echo "\n=== Verify durable database invariants ===\n";

check(
    DB::table('files')
        ->orderBy('file_id')
        ->get()
        ->toJson() === $baselineFiles,
    'All native storage records unchanged'
);

check(
    DB::table('ar_submission_identities')
        ->orderBy('identity_id')
        ->get()
        ->toJson() === $baselineIdentities,
    'All AR submission identities unchanged'
);

check(
    $operations[0]['operation_id'] !==
        $operations[1]['operation_id'],
    'Distinct quarantine operation identifiers'
);

echo "\n=== Quarantine operation evidence ===\n";

echo json_encode(
    $operations,
    JSON_PRETTY_PRINT |
    JSON_UNESCAPED_SLASHES |
    JSON_THROW_ON_ERROR
) . PHP_EOL;

echo "\nTotal quarantine checks passed: $passed\n";

echo "NATIVE FILE QUARANTINE PASSED\n";
