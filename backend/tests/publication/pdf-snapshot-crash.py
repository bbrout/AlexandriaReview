import hashlib
import json
import os
import pathlib
import signal
import stat
import subprocess
import sys

production = pathlib.Path(sys.argv[1])
before_job = pathlib.Path(sys.argv[2])
after_job = pathlib.Path(sys.argv[3])
stage = pathlib.Path(sys.argv[4])

checks = 0

def check(condition, description):
    global checks

    if not condition:
        raise RuntimeError("FAIL: " + description)

    checks += 1
    print("PASS:", description, flush=True)

def digest(path):
    return hashlib.sha256(
        path.read_bytes()
    ).hexdigest()

def invoke(module, job, checksum, size):
    return subprocess.run(
        [
            "/usr/bin/python3",
            "-I",
            str(module),
            str(job),
            "synthetic.pdf",
            checksum,
            str(size),
        ],
        capture_output=True,
        text=True,
        timeout=10,
    )

production_hash = digest(production)
source = production.read_text()

anchor = '''            install_snapshot(
                temporary,
                destination,
            )'''

check(
    source.count(anchor) == 1,
    "Exact atomic installation checkpoint identified",
)

for name, job in [
    ("before", before_job),
    ("after", after_job),
]:
    print(
        "\n=== SIGKILL immediately "
        + name
        + " snapshot installation ===",
        flush=True,
    )

    worker_output = job / "output" / "synthetic.pdf"

    checksum = digest(worker_output)
    size = worker_output.stat().st_size

    trusted = job / "trusted"
    destination = trusted / (checksum + ".pdf")

    fault = '''            os.kill(os.getpid(), 9)'''

    if name == "before":
        replacement = fault + "\n" + anchor
    else:
        replacement = anchor + "\n" + fault

    instrumented = stage / (
        "recover-output-crash-" + name + ".py"
    )

    instrumented.write_text(
        source.replace(anchor, replacement, 1)
    )

    instrumented.chmod(0o600)

    result = invoke(
        instrumented,
        job,
        checksum,
        size,
    )

    check(
        result.returncode == -signal.SIGKILL,
        name + ": actual process termination",
    )

    check(
        worker_output.exists()
        and digest(worker_output) == checksum,
        name + ": original worker output preserved",
    )

    pending = list(trusted.glob(".pending-*"))

    if name == "before":
        check(
            not destination.exists(),
            "Before installation: no permanent snapshot",
        )

        check(
            len(pending) == 1,
            "Before installation: interrupted temporary retained",
        )

        check(
            digest(pending[0]) == checksum,
            "Interrupted temporary contains exact bytes",
        )

    else:
        check(
            destination.is_file(),
            "After installation: permanent snapshot exists",
        )

        check(
            destination.stat().st_nlink == 1,
            "After installation: no duplicate filesystem link",
        )

        check(
            not pending,
            "After installation: no temporary alias",
        )

    result = invoke(
        production,
        job,
        checksum,
        size,
    )

    check(
        result.returncode == 0,
        name + ": normal recovery succeeds",
    )

    report = json.loads(result.stdout)

    check(
        report["status"] == "snapshot_recovered",
        name + ": valid recovery evidence",
    )

    check(
        report["created"] == (name == "before"),
        name + ": correct creation or replay classification",
    )

    check(
        report["publication_authorized"] is False,
        name + ": no premature publication authorization",
    )

    check(
        digest(destination) == checksum,
        name + ": exact permanent bytes preserved",
    )

    info = destination.stat()

    check(
        info.st_nlink == 1,
        name + ": permanent snapshot has one link",
    )

    check(
        info.st_uid == 0
        and stat.S_IMODE(info.st_mode) == 0o400,
        name + ": permanent snapshot protected",
    )

    result = invoke(
        production,
        job,
        checksum,
        size,
    )

    check(
        result.returncode == 0
        and json.loads(result.stdout)["created"] is False,
        name + ": repeated recovery idempotent",
    )

    check(
        destination.stat().st_ino == info.st_ino,
        name + ": snapshot inode preserved",
    )

    print("Retained crash evidence:", trusted)

check(
    digest(production) == production_hash,
    "Production recovery module unchanged by fault injection",
)

print("Total snapshot crash checks passed:", checks)
print("PDF SNAPSHOT CRASH REGRESSION PASSED")
