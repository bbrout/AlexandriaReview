import fcntl
import importlib.util
import os
import pathlib
import stat
import subprocess
import sys

security = pathlib.Path(sys.argv[1])
job = pathlib.Path(sys.argv[2])

base = pathlib.Path("/var/lib/ar-pdf-security")
lock = base / "worker.lock"

launcher = security / "run-protected-sandbox.sh"

spec = importlib.util.spec_from_file_location(
    "recovery",
    security / "recover-output.py",
)

recovery = importlib.util.module_from_spec(spec)
spec.loader.exec_module(recovery)

checks = 0


def check(condition, description):
    global checks

    if not condition:
        raise RuntimeError("FAIL: " + description)

    checks += 1
    print("PASS:", description, flush=True)


def launch():
    return subprocess.run(
        [
            str(launcher),
            str(job),
            "/usr/bin/python3",
            "-I",
            "-c",
            "print('worker operational')",
        ],
        stdin=subprocess.DEVNULL,
        capture_output=True,
        timeout=40,
    )


def reject_recovery(expected):
    try:
        recovery.recover(
            job,
            "corrected.pdf",
            "a" * 64,
            537,
        )

    except recovery.RecoveryError as error:
        check(
            str(error) == expected,
            "Recovery rejected: " + expected,
        )

    else:
        raise RuntimeError(
            "Unexpected recovery acceptance"
        )


info = lock.lstat()

check(
    stat.S_ISREG(info.st_mode),
    "Lock is a regular file",
)

check(
    info.st_uid == 0 and info.st_gid == 0,
    "Lock belongs to root",
)

check(
    stat.S_IMODE(info.st_mode) == 0o600,
    "Lock permissions restricted",
)

check(
    info.st_nlink == 1,
    "Lock has no hard-link aliases",
)

completed = launch()

if completed.returncode != 0:
    print(
        completed.stderr.decode(
            errors="replace"
        ),
        flush=True,
    )

check(
    completed.returncode == 0,
    "Normal protected worker execution",
)

check(
    completed.stdout.strip() == b"worker operational",
    "Worker output received",
)

fd = os.open(
    lock,
    os.O_RDWR | os.O_NOFOLLOW,
)

try:
    fcntl.flock(
        fd,
        fcntl.LOCK_EX | fcntl.LOCK_NB,
    )

    completed = launch()

    check(
        completed.returncode == 75,
        "Concurrent worker admission refused",
    )

    reject_recovery("worker_busy")

finally:
    os.close(fd)

try:
    lock.chmod(0o644)

    completed = launch()

    check(
        completed.returncode != 0,
        "Incorrect lock permissions rejected",
    )

    reject_recovery("invalid_worker_lock")

finally:
    lock.chmod(0o600)

alias = base / (
    "worker-lock-test-alias-" + str(os.getpid())
)

os.link(lock, alias)

try:
    completed = launch()

    check(
        completed.returncode != 0,
        "Hard-linked worker lock rejected",
    )

    reject_recovery("invalid_worker_lock")

finally:
    alias.unlink()

completed = launch()

check(
    completed.returncode == 0,
    "Worker operational after rejected admissions",
)

check(
    lock.stat().st_ino == info.st_ino,
    "Original lock inode preserved",
)

check(
    recovery.worker_inactive(),
    "No abandoned worker",
)

print("Total lock hardening checks passed:", checks)
print("LOCK HARDENING REGRESSION PASSED")
