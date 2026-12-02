import hashlib
import json
import os
import pwd
import re
import signal
import subprocess
import sys
import time
from pathlib import Path

stage = Path(sys.argv[1])

root = Path("/var/ojs_files")
quarantine = root / "ar-quarantine"

account = pwd.getpwnam("www-data")

expected_hash = (
    "d34533e068ec8a49204edcd906d630893"
    "b0116685bc64908045731b83e5def80"
)

genuine = {
    "579a4312b29f17b91eee67c5d22ed4eb",
    "cf5ea891a46751c9ec109f938f391db1"
}

cases = {
    "prepared": "prepared_not_moved",
    "moved": "moved_unconfirmed",
    "completed": "completed"
}

passed = 0
results = []

def check(condition, message):
    global passed

    if not condition:
        raise RuntimeError("FAIL: " + message)

    passed += 1
    print("PASS:", message, flush=True)

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def load(path):
    return json.loads(path.read_text())

def run_php(script, *args):
    result = subprocess.run(
        [
            "php",
            str(stage / script),
            *map(str, args)
        ],
        cwd="/var/www/journal",
        user=account.pw_uid,
        group=account.pw_gid,
        extra_groups=[],
        capture_output=True,
        text=True,
        timeout=40,
        check=True
    )

    if result.stderr:
        print(result.stderr, file=sys.stderr)

    return json.loads(result.stdout)

baseline = load(stage / "database-before.json")

check(
    baseline["transaction_closed"],
    "Baseline database transaction closed"
)

check(
    {p.name for p in quarantine.iterdir()} == genuine,
    "Only genuine quarantine operations initially present"
)

for checkpoint, classification in cases.items():

    print(
        f"\n=== Actual SIGKILL at {checkpoint} ===",
        flush=True
    )

    workspace = stage / "work" / checkpoint

    ready_path = workspace / "ready.json"

    with (
        (workspace / "worker.stdout").open("w") as stdout,
        (workspace / "worker.stderr").open("w") as stderr
    ):
        worker = subprocess.Popen(
            [
                "php",
                str(
                    stage /
                    "native-quarantine-crash-worker.php"
                ),
                str(stage),
                checkpoint
            ],
            cwd="/var/www/journal",
            user=account.pw_uid,
            group=account.pw_gid,
            extra_groups=[],
            stdout=stdout,
            stderr=stderr
        )

        try:
            deadline = time.monotonic() + 30

            while not ready_path.exists():
                if worker.poll() is not None:
                    raise RuntimeError(
                        "Worker exited before checkpoint: "
                        + (workspace / "worker.stderr")
                            .read_text()
                    )

                if time.monotonic() >= deadline:
                    raise RuntimeError(
                        "Checkpoint readiness timeout"
                    )

                time.sleep(0.05)

            ready = load(ready_path)

            initial = load(workspace / "initial.json")

            check(
                ready["checkpoint"] == checkpoint,
                "Correct interruption checkpoint reached"
            )

            check(
                ready["pid"] ==
                initial["pid"] ==
                worker.pid,
                "Exact PHP worker process identified"
            )

            check(
                ready["transaction_level"] == 1 and
                ready["pdo_in_transaction"] is True,
                "Database transaction active at interruption"
            )

            operation = Path(ready["operation"])
            source = Path(ready["source"])
            destination = Path(ready["destination"])

            check(
                operation.parent == quarantine and
                re.fullmatch(
                    r"[a-f0-9]{32}",
                    operation.name
                ) is not None and
                operation.name not in genuine,
                "Isolated disposable quarantine operation"
            )

            check(
                str(source) == initial["source"] and
                source.parent ==
                    root / "journals/1/articles/51" and
                destination == operation / "package.pdf",
                "Exact disposable physical paths"
            )

            manifest = load(
                operation / "manifest.json"
            )

            check(
                manifest["operation_id"] ==
                    operation.name and
                manifest["evidence"] ==
                    initial["evidence"],
                "Durable manifest present before termination"
            )

            if checkpoint == "prepared":
                check(
                    source.is_file() and
                    not destination.exists(),
                    "Prepared physical state correct"
                )
            else:
                check(
                    not source.exists() and
                    destination.is_file(),
                    "Moved physical state correct"
                )

            check(
                (operation / "completed.json").exists()
                    == (checkpoint == "completed"),
                "Expected completion-marker state"
            )

            os.kill(worker.pid, signal.SIGKILL)

            returncode = worker.wait(timeout=10)

            check(
                returncode == -signal.SIGKILL,
                "PHP worker actually terminated by SIGKILL"
            )

        finally:
            if worker.poll() is None:
                worker.kill()
                worker.wait(timeout=10)

    print(
        "Terminated database connection:",
        ready["connection_id"],
        flush=True
    )

    inspection = run_php(
        "native-quarantine-crash-inspector.php",
        operation.name
    )

    (workspace / "inspection.json").write_text(
        json.dumps(inspection, indent=2) + "\n"
    )

    report = inspection["report"]

    check(
        report["classification"] == classification,
        "Independent classification: " + classification
    )

    check(
        report["mode"] == "report_only",
        "Independent inspection is read-only"
    )

    check(
        report["original_reference_count"] == 0 and
        report["quarantine_reference_count"] == 0,
        "No database references to disposable package"
    )

    check(
        report["evidence"] == initial["evidence"],
        "Recovery evidence agrees with original package"
    )

    physical = (
        source if checkpoint == "prepared"
        else destination
    )

    evidence = initial["evidence"]

    check(
        physical.is_file() and
        not physical.is_symlink() and
        digest(physical) == expected_hash and
        physical.stat().st_size == 601,
        "Physical PDF survived process termination"
    )

    check(
        physical.stat().st_ino == evidence["inode"] and
        physical.stat().st_dev == evidence["device"] and
        physical.stat().st_nlink == 1,
        "Original physical inode preserved"
    )

    attachment = inspection["committed_attachment"]

    check(
        attachment["submission_file_id"] == 153 and
        attachment["file_id"] == 115 and
        attachment["sha256"] == expected_hash and
        attachment["bytes"] == 601,
        "Original committed attachment remains intact"
    )

    check(
        inspection["transaction_closed"],
        "Independent recovery transaction closed"
    )

    for attempt in range(1, 4):
        repeated = run_php(
            "native-quarantine-crash-inspector.php",
            operation.name
        )

        check(
            repeated == inspection,
            f"Stable independent recovery attempt {attempt}"
        )

    current = run_php(
        "native-quarantine-db-snapshot.php"
    )

    check(
        current == baseline,
        "All database records unchanged after termination"
    )

    results.append({
        "checkpoint": checkpoint,
        "operation_id": operation.name,
        "classification": classification,
        "source": str(source),
        "destination": str(destination),
        "evidence": evidence
    })

    (stage / "crash-results.json").write_text(
        json.dumps(results, indent=2) + "\n"
    )

print("\n=== Final durable invariants ===", flush=True)

check(
    len(results) == 3,
    "All three actual termination scenarios completed"
)

check(
    len({r["operation_id"] for r in results}) == 3,
    "Three distinct disposable operation identifiers"
)

check(
    {p.name for p in quarantine.iterdir()} ==
    genuine | {r["operation_id"] for r in results},
    "Exact expected quarantine inventory"
)

for operation in genuine:
    directory = quarantine / operation

    manifest = load(directory / "manifest.json")

    check(
        digest(directory / "package.pdf") ==
            manifest["evidence"]["sha256"],
        "Genuine quarantine preserved: " + operation
    )

check(
    run_php("native-quarantine-db-snapshot.php")
        == baseline,
    "Final database snapshot unchanged"
)

print("\nTotal crash checks passed:", passed)
print("ACTUAL QUARANTINE PROCESS-TERMINATION TESTS PASSED")
