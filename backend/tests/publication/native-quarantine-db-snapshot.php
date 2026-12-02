<?php

require '/var/www/journal/tools/bootstrap.php';

use Illuminate\Support\Facades\DB;

echo json_encode([
    'files' => DB::table('files')
        ->orderBy('file_id')
        ->get(),
    'identities' => DB::table('ar_submission_identities')
        ->orderBy('identity_id')
        ->get(),
    'submission_files' => DB::table('submission_files')
        ->orderBy('submission_file_id')
        ->get(),
    'transaction_closed' =>
        DB::transactionLevel() === 0 &&
        !DB::connection()->getPdo()->inTransaction()
], JSON_UNESCAPED_SLASHES |
   JSON_THROW_ON_ERROR) . PHP_EOL;
