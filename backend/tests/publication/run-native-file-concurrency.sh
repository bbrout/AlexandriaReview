#!/usr/bin/env bash
set -euo pipefail

cd /root/alexandria-review/backend

ID=ar-file-concurrency-test-337C-5C
SID=48
PID=48
PDF=/tmp/ar-test-337C-5C/package.pdf
RUN=$(mktemp -d /tmp/ar-concurrency.XXXXXX)

echo "Test output directory: $RUN"

php <<'PHP'
<?php
require '/var/www/journal/tools/bootstrap.php';

use Illuminate\Support\Facades\DB;

$row = DB::table('ar_submission_identities')
    ->where('context_id', 1)
    ->where('integration_identifier',
        'ar-file-concurrency-test-337C-5C')
    ->first();

if (
    !$row ||
    (int)$row->submission_id !== 48 ||
    (int)$row->publication_id !== 48 ||
    $row->submission_file_id !== null ||
    $row->submission_file_storage_id !== null ||
    $row->package_sha256 !== null ||
    $row->package_bytes !== null ||
    DB::table('submission_files')
        ->where('submission_id', 48)->exists()
) {
    fwrite(STDERR, "FAIL: Fixture is not empty\n");
    exit(1);
}

echo "PASS: Empty disposable fixture verified\n";
PHP

pids=()

for i in 1 2 3 4 5; do
    php tests/publication/native-file-worker.php \
        "$ID" "$SID" "$PID" "$PDF" "$RUN/start" \
        > "$RUN/worker-$i.json" \
        2> "$RUN/worker-$i.err" &
    pids+=("$!")
done

sleep 3
touch "$RUN/start"

failed=0

for p in "${pids[@]}"; do
    wait "$p" || failed=1
done

if [ "$failed" -ne 0 ]; then
    echo "FAIL: Worker execution"
    cat "$RUN"/*.err
    exit 1
fi

echo "PASS: All five workers completed"

python3 - "$RUN" <<'PY'
import json
import pathlib
import sys

root = pathlib.Path(sys.argv[1])
rows = [
    json.loads((root / f"worker-{i}.json").read_text())
    for i in range(1, 6)
]

def check(condition, message):
    if not condition:
        raise RuntimeError("FAIL: " + message)
    print("PASS: " + message)

check(len(rows) == 5, "Five valid responses")
check(sum(r["created"] is True for r in rows) == 1,
      "Exactly one new attachment")
check(sum(r["created"] is False for r in rows) == 4,
      "Exactly four recovered attachments")

for key in ["submission_file_id", "file_id",
            "sha256", "bytes", "ar_identifier",
            "submission_id", "publication_id"]:
    check(len({r[key] for r in rows}) == 1,
          f"Identical {key} across all workers")

check(rows[0]["bytes"] == 601, "Correct package size")
check(rows[0]["sha256"] ==
      "d34533e068ec8a49204edcd906d630893b0116685bc64908045731b83e5def80",
      "Correct package checksum")

print(json.dumps(rows[0], indent=2))
print("337C-5C-3H-7K PASSED")
PY
