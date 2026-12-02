import fcntl
import hashlib
import json
import os
import pathlib
import pwd
import stat
import subprocess
import sys

module = pathlib.Path(sys.argv[1])
job = pathlib.Path(sys.argv[2])

output = job / "output"
trusted = job / "trusted"

worker = pwd.getpwnam("ar-pdf-security")

checks = 0

def check(condition, description):
    global checks

    if not condition:
        raise RuntimeError("FAIL: " + description)

    checks += 1
    print("PASS:", description, flush=True)

def digest(data):
    return hashlib.sha256(data).hexdigest()

def invoke(filename, checksum, size):
    completed = subprocess.run(
        [
            "/usr/bin/python3",
            "-I",
            str(module),
            str(job),
            filename,
            checksum,
            str(size),
        ],
        capture_output=True,
        text=True,
        timeout=10,
    )

    return completed.returncode, json.loads(
        completed.stdout
    )

def reject(filename, checksum, size, reason):
    code, report = invoke(
        filename, checksum, size
    )

    check(
        code != 0 and report["status"] == "blocked",
        filename + " rejected",
    )

    check(
        report["reason"] == reason,
        filename + " rejection reason: " + reason,
    )

def write_worker_file(filename, data):
    path = output / filename

    path.write_bytes(data)

    os.chown(
        path,
        worker.pw_uid,
        worker.pw_gid,
    )

    path.chmod(0o600)

    return path

source = output / "synthetic.pdf"

data = source.read_bytes()
checksum = digest(data)
size = len(data)

check(
    data.startswith(b"%PDF-"),
    "Synthetic PDF fixture available",
)

code, report = invoke(
    source.name,
    checksum,
    size,
)

check(
    code == 0
    and report["status"] == "snapshot_recovered",
    "Valid output recovered",
)

check(
    report["created"] is True,
    "New snapshot created",
)

check(
    report["publication_authorized"] is False,
    "Recovery does not authorize publication",
)

snapshot = pathlib.Path(report["snapshot"])

check(
    snapshot.parent == trusted,
    "Snapshot stored in protected directory",
)

check(
    snapshot.read_bytes() == data,
    "Snapshot exact byte identity",
)

info = snapshot.stat()

check(
    info.st_uid == 0,
    "Snapshot root-owned",
)

check(
    stat.S_IMODE(info.st_mode) == 0o400,
    "Snapshot read-only",
)

check(
    info.st_nlink == 1,
    "Snapshot has single filesystem link",
)

check(
    stat.S_IMODE(trusted.stat().st_mode) == 0o700,
    "Snapshot directory private",
)

code, replay = invoke(
    source.name,
    checksum,
    size,
)

check(
    code == 0 and replay["created"] is False,
    "Exact recovery replay is idempotent",
)

check(
    snapshot.stat().st_ino == info.st_ino,
    "Replay preserves original snapshot inode",
)

reject(
    "../synthetic.pdf",
    checksum,
    size,
    "invalid_output_filename",
)

reject(
    source.name,
    "invalid",
    size,
    "invalid_expected_checksum",
)

reject(
    source.name,
    checksum,
    0,
    "invalid_expected_size",
)

reject(
    source.name,
    checksum,
    32 * 1024 * 1024 + 1,
    "invalid_expected_size",
)

reject(
    source.name,
    checksum,
    size + 1,
    "output_size_mismatch",
)

reject(
    source.name,
    "0" * 64,
    size,
    "output_checksum_mismatch",
)

link = output / "symbolic.pdf"
link.symlink_to(source)

reject(
    link.name,
    checksum,
    size,
    "output_not_regular_file",
)

link.unlink()

link = output / "hardlink.pdf"
os.link(source, link)

reject(
    link.name,
    checksum,
    size,
    "unexpected_output_link_count",
)

link.unlink()

fifo = output / "fifo.pdf"
os.mkfifo(fifo)

reject(
    fifo.name,
    checksum,
    size,
    "output_not_regular_file",
)

fifo.unlink()

directory = output / "directory.pdf"
directory.mkdir()

reject(
    directory.name,
    checksum,
    size,
    "output_not_regular_file",
)

directory.rmdir()

wrong = output / "wrong-owner.pdf"
wrong.write_bytes(data)

reject(
    wrong.name,
    checksum,
    size,
    "unexpected_output_owner",
)

wrong.unlink()

invalid_data = b"Not a PDF document"

invalid = write_worker_file(
    "invalid.pdf",
    invalid_data,
)

reject(
    invalid.name,
    digest(invalid_data),
    len(invalid_data),
    "invalid_output_pdf_header",
)

invalid.unlink()

lock = os.open(
    "/var/lib/ar-pdf-security/worker.lock",
    os.O_RDWR,
)

try:
    fcntl.flock(
        lock,
        fcntl.LOCK_EX | fcntl.LOCK_NB,
    )

    reject(
        source.name,
        checksum,
        size,
        "worker_busy",
    )
finally:
    os.close(lock)

# Substitute the worker's original output.
replacement = data + b"\nsubstituted"

write_worker_file(
    source.name,
    replacement,
)

check(
    snapshot.read_bytes() == data,
    "Worker output substitution cannot change snapshot",
)

reject(
    source.name,
    checksum,
    size,
    "output_size_mismatch",
)

write_worker_file(
    source.name,
    data,
)

# Verify that an existing corrupt snapshot is never
# silently overwritten by a retry.
snapshot.chmod(0o600)

reject(
    source.name,
    checksum,
    size,
    "existing_snapshot_invalid",
)

snapshot.chmod(0o400)

code, replay = invoke(
    source.name,
    checksum,
    size,
)

check(
    code == 0 and replay["created"] is False,
    "Recovery resumes after permissions restored",
)

check(
    snapshot.read_bytes() == data,
    "Original trusted bytes preserved",
)

check(
    len(list(trusted.iterdir())) == 1,
    "No abandoned temporary recovery files",
)

print("Total output recovery checks passed:", checks)
print("PDF OUTPUT RECOVERY REGRESSION PASSED")
