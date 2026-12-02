import os
import pathlib
import signal
import subprocess
import sys
import time

BASE = pathlib.Path("/var/lib/ar-pdf-security")
UNIT = "ar-pdf-security-worker.service"

launcher = sys.argv[1]
job = pathlib.Path(sys.argv[2])

checks = 0

def check(condition, description):
    global checks

    if not condition:
        raise RuntimeError("FAIL: " + description)

    checks += 1
    print("PASS:", description, flush=True)

def property_value(name):
    return subprocess.check_output(
        [
            "systemctl", "show", UNIT,
            "--property=" + name,
            "--value",
        ],
        text=True,
    ).strip()

def state():
    return property_value("ActiveState")

def wait_for(predicate, seconds=10):
    deadline = time.monotonic() + seconds

    while time.monotonic() < deadline:
        if predicate():
            return True

        time.sleep(0.1)

    return False

def inactive():
    return state() in ("inactive", "failed", "")

def process_exists(pid):
    return pathlib.Path(f"/proc/{pid}").exists()

def command(script):
    return [
        launcher,
        str(job),
        "/usr/bin/python3",
        "-I",
        "/code/" + script,
    ]

def start_worker():
    marker = job / "output" / "ready.txt"

    if marker.exists():
        marker.unlink()

    process = subprocess.Popen(
        command("worker.py"),
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        start_new_session=True,
    )

    if not wait_for(
        lambda: marker.exists()
        and state() == "active"
    ):
        raise RuntimeError("Worker failed to start")

    parent, child = map(
        int,
        marker.read_text().split(),
    )

    check(
        process_exists(parent),
        "Worker parent process exists",
    )

    check(
        process_exists(child),
        "Worker child process exists",
    )

    return process, parent, child

def competing_request():
    return subprocess.run(
        command("quick.py"),
        capture_output=True,
        text=True,
        timeout=10,
    )

def recover():
    completed = competing_request()

    check(
        completed.returncode == 0,
        "New worker permitted after recovery",
    )

    check(
        "RECOVERY WORKER PASSED" in completed.stdout,
        "Recovery worker executed successfully",
    )

    check(
        wait_for(inactive),
        "Recovery worker terminated",
    )

process = None

try:
    check(
        inactive(),
        "No worker active before fault injection",
    )

    print(
        "=== Test normal concurrency exclusion ===",
        flush=True,
    )

    process, parent, child = start_worker()

    completed = competing_request()

    check(
        completed.returncode == 75,
        "Concurrent request rejected",
    )

    check(
        process_exists(parent)
        and process_exists(child),
        "Existing worker unaffected",
    )

    print(
        "=== Simulate abrupt controller failure ===",
        flush=True,
    )

    os.killpg(process.pid, signal.SIGKILL)
    process.wait(timeout=5)

    check(
        process.returncode == -signal.SIGKILL,
        "Controller forcibly terminated",
    )

    check(
        state() == "active",
        "Systemd retains worker supervision",
    )

    check(
        process_exists(parent),
        "Original worker still identifiable",
    )

    completed = competing_request()

    check(
        completed.returncode == 75,
        "Replacement request rejected after controller crash",
    )

    check(
        int(property_value("MainPID")) == parent,
        "No replacement worker started",
    )

    print(
        "=== Verify explicit worker termination ===",
        flush=True,
    )

    subprocess.run(
        ["systemctl", "stop", UNIT],
        check=True,
        timeout=10,
    )

    check(
        wait_for(inactive),
        "Worker service stopped",
    )

    check(
        wait_for(lambda: not process_exists(parent)),
        "Worker parent terminated",
    )

    check(
        wait_for(lambda: not process_exists(child)),
        "Worker child terminated",
    )

    recover()

    print(
        "=== Verify automatic runtime enforcement ===",
        flush=True,
    )

    started = time.monotonic()

    process, parent, child = start_worker()

    check(
        wait_for(inactive, seconds=40),
        "Runtime limit terminated worker service",
    )

    elapsed = time.monotonic() - started

    check(
        elapsed <= 40,
        "Worker termination occurred within bounded time",
    )

    check(
        wait_for(lambda: not process_exists(parent)),
        "Timed-out worker parent terminated",
    )

    check(
        wait_for(lambda: not process_exists(child)),
        "Timed-out worker child terminated",
    )

    process.wait(timeout=10)

    check(
        process.returncode != 0,
        "Runtime failure propagated to controller",
    )

    print(
        "Observed runtime:",
        round(elapsed, 2),
        "seconds",
        flush=True,
    )

    recover()

finally:
    if not inactive():
        subprocess.run(
            ["systemctl", "stop", UNIT],
            check=False,
            timeout=10,
        )

    if process is not None and process.poll() is None:
        os.killpg(process.pid, signal.SIGKILL)
        process.wait(timeout=5)

print("Total worker fault checks passed:", checks)
print("PDF WORKER FAULT REGRESSION PASSED")
