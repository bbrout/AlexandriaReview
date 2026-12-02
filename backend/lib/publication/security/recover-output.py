#!/usr/bin/python3

import ctypes
import errno
import fcntl
import hashlib
import json
import os
import pathlib
import re
import stat
import subprocess
import sys
import uuid

BASE = pathlib.Path("/var/lib/ar-pdf-security")
UNIT = "ar-pdf-security-worker.service"

MAX_BYTES = 32 * 1024 * 1024
VERSION = "ar-pdf-output-recovery-v2"

class RecoveryError(Exception):
    pass

def require(condition, reason):
    if not condition:
        raise RecoveryError(reason)

def identity(info):
    return (
        info.st_dev,
        info.st_ino,
        info.st_size,
        info.st_mtime_ns,
        info.st_ctime_ns,
        info.st_uid,
        info.st_gid,
        info.st_mode,
        info.st_nlink,
    )

def verify_directory(path, uid, mode):
    info = os.lstat(path)

    require(
        stat.S_ISDIR(info.st_mode),
        "invalid_directory_type",
    )

    require(
        info.st_uid == uid
        and stat.S_IMODE(info.st_mode) == mode,
        "invalid_directory_permissions",
    )

def worker_inactive():
    completed = subprocess.run(
        [
            "/usr/bin/systemctl",
            "show",
            UNIT,
            "--property=ActiveState",
            "--value",
        ],
        capture_output=True,
        text=True,
        timeout=5,
        check=True,
    )

    return completed.stdout.strip() in (
        "inactive", "failed",
    )

def sync_directory(path):
    fd = os.open(
        path,
        os.O_RDONLY
        | os.O_DIRECTORY
        | os.O_NOFOLLOW
        | os.O_CLOEXEC,
    )

    try:
        os.fsync(fd)
    finally:
        os.close(fd)

def install_snapshot(source, destination):
    # Linux atomic rename without destination replacement.
    libc = ctypes.CDLL(None, use_errno=True)
    renameat2 = libc.renameat2

    renameat2.argtypes = [
        ctypes.c_int,
        ctypes.c_char_p,
        ctypes.c_int,
        ctypes.c_char_p,
        ctypes.c_uint,
    ]

    renameat2.restype = ctypes.c_int

    AT_FDCWD = -100
    RENAME_NOREPLACE = 1

    result = renameat2(
        AT_FDCWD,
        os.fsencode(source),
        AT_FDCWD,
        os.fsencode(destination),
        RENAME_NOREPLACE,
    )

    if result != 0:
        error = ctypes.get_errno()

        if error == errno.EEXIST:
            raise FileExistsError(
                error,
                os.strerror(error),
                str(destination),
            )

        raise OSError(
            error,
            os.strerror(error),
        )


def recover(job, filename, expected_hash, expected_bytes):
    require(
        os.geteuid() == 0,
        "trusted_privileges_required",
    )

    require(
        bool(re.fullmatch(
            r"/var/lib/ar-pdf-security/jobs/"
            r"[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+",
            str(job),
        )),
        "invalid_job_path",
    )

    require(
        bool(re.fullmatch(
            r"[A-Za-z0-9_-]{1,80}\.pdf",
            filename,
        )),
        "invalid_output_filename",
    )

    require(
        bool(re.fullmatch(
            r"[a-f0-9]{64}",
            expected_hash,
        )),
        "invalid_expected_checksum",
    )

    require(
        type(expected_bytes) is int
        and 0 < expected_bytes <= MAX_BYTES,
        "invalid_expected_size",
    )

    require(
        str(job.resolve(strict=True)) == str(job),
        "noncanonical_job_path",
    )

    verify_directory(BASE, 0, 0o700)
    verify_directory(BASE / "jobs", 0, 0o700)
    verify_directory(job, 0, 0o700)

    import pwd

    worker_uid = pwd.getpwnam(
        "ar-pdf-security"
    ).pw_uid

    output = job / "output"

    verify_directory(output, worker_uid, 0o700)

    lock_fd = os.open(
        BASE / "worker.lock",
        os.O_RDWR | os.O_NOFOLLOW | os.O_CLOEXEC,
    )

    try:
        lock_info = os.fstat(lock_fd)

        require(
            stat.S_ISREG(lock_info.st_mode)
            and lock_info.st_uid == 0
            and lock_info.st_gid == 0
            and stat.S_IMODE(lock_info.st_mode) == 0o600
            and lock_info.st_nlink == 1,
            "invalid_worker_lock",
        )

        require(
            identity(lock_info) ==
            identity(os.lstat(BASE / "worker.lock")),
            "worker_lock_identity_mismatch",
        )

        try:
            fcntl.flock(
                lock_fd,
                fcntl.LOCK_EX | fcntl.LOCK_NB,
            )
        except BlockingIOError:
            raise RecoveryError("worker_busy")

        require(
            worker_inactive(),
            "worker_still_active",
        )

        directory_fd = os.open(
            output,
            os.O_RDONLY
            | os.O_DIRECTORY
            | os.O_NOFOLLOW
            | os.O_CLOEXEC,
        )

        try:
            directory_info = os.fstat(directory_fd)

            require(
                stat.S_ISDIR(directory_info.st_mode)
                and directory_info.st_uid == worker_uid
                and stat.S_IMODE(
                    directory_info.st_mode
                ) == 0o700,
                "invalid_output_directory_descriptor",
            )

            require(
                identity(directory_info) ==
                identity(os.lstat(output)),
                "output_directory_identity_mismatch",
            )

            return recover_file(
                job,
                directory_fd,
                filename,
                expected_hash,
                expected_bytes,
                worker_uid,
            )
        finally:
            os.close(directory_fd)

    finally:
        os.close(lock_fd)

def recover_file(
    job,
    directory_fd,
    filename,
    expected_hash,
    expected_bytes,
    worker_uid,
):
    before = os.stat(
        filename,
        dir_fd=directory_fd,
        follow_symlinks=False,
    )

    require(
        stat.S_ISREG(before.st_mode),
        "output_not_regular_file",
    )

    require(
        before.st_nlink == 1,
        "unexpected_output_link_count",
    )

    require(
        before.st_uid == worker_uid,
        "unexpected_output_owner",
    )

    require(
        before.st_size == expected_bytes,
        "output_size_mismatch",
    )

    source_fd = os.open(
        filename,
        os.O_RDONLY
        | os.O_NOFOLLOW
        | os.O_NONBLOCK
        | os.O_CLOEXEC,
        dir_fd=directory_fd,
    )

    temporary = None

    try:
        opened = os.fstat(source_fd)

        require(
            identity(opened) == identity(before),
            "output_identity_changed",
        )

        trusted = job / "trusted"

        try:
            trusted.mkdir(mode=0o700)
            sync_directory(job)
        except FileExistsError:
            pass

        verify_directory(trusted, 0, 0o700)

        destination = trusted / (
            expected_hash + ".pdf"
        )

        temporary = trusted / (
            ".pending-" + uuid.uuid4().hex
        )

        digest = hashlib.sha256()
        total = 0
        header = b""

        with temporary.open("xb") as target:
            os.fchmod(target.fileno(), 0o600)

            while True:
                chunk = os.read(source_fd, 65536)

                if not chunk:
                    break

                if total == 0:
                    header = chunk[:5]

                total += len(chunk)

                require(
                    total <= expected_bytes
                    and total <= MAX_BYTES,
                    "output_read_limit",
                )

                digest.update(chunk)
                target.write(chunk)

            require(
                header == b"%PDF-",
                "invalid_output_pdf_header",
            )

            require(
                total == expected_bytes,
                "output_byte_count_mismatch",
            )

            require(
                digest.hexdigest() == expected_hash,
                "output_checksum_mismatch",
            )

            require(
                identity(os.fstat(source_fd))
                == identity(opened),
                "output_changed_during_recovery",
            )

            current = os.stat(
                filename,
                dir_fd=directory_fd,
                follow_symlinks=False,
            )

            require(
                identity(current) == identity(opened),
                "output_path_substituted",
            )

            target.flush()
            os.fchmod(target.fileno(), 0o400)
            os.fsync(target.fileno())

        # Publish without replacing an existing snapshot.
        try:
            install_snapshot(
                temporary,
                destination,
            )

            temporary = None
            created = True

        except FileExistsError:
            existing = os.lstat(destination)

            require(
                stat.S_ISREG(existing.st_mode)
                and existing.st_uid == 0
                and existing.st_nlink == 1
                and stat.S_IMODE(existing.st_mode) == 0o400
                and existing.st_size == expected_bytes,
                "existing_snapshot_invalid",
            )

            fd = os.open(
                destination,
                os.O_RDONLY
                | os.O_NOFOLLOW
                | os.O_CLOEXEC,
            )

            try:
                h = hashlib.sha256()

                while chunk := os.read(fd, 65536):
                    h.update(chunk)

                require(
                    h.hexdigest() == expected_hash,
                    "existing_snapshot_checksum_mismatch",
                )
            finally:
                os.close(fd)

            created = False

        if temporary is not None:
            temporary.unlink()
            temporary = None

        sync_directory(trusted)

        return {
            "status": "snapshot_recovered",
            "version": VERSION,
            "sha256": expected_hash,
            "bytes": expected_bytes,
            "snapshot": str(destination),
            "created": created,
            "publication_authorized": False,
        }

    finally:
        os.close(source_fd)

        if temporary is not None:
            temporary.unlink(missing_ok=True)

def main():
    if len(sys.argv) != 5:
        return 2

    try:
        report = recover(
            pathlib.Path(sys.argv[1]),
            sys.argv[2],
            sys.argv[3],
            int(sys.argv[4]),
        )

    except RecoveryError as error:
        report = {
            "status": "blocked",
            "version": VERSION,
            "reason": str(error),
        }

    except Exception as error:
        report = {
            "status": "blocked",
            "version": VERSION,
            "reason": "output_recovery_failure",
            "error_type": type(error).__name__,
        }

    print(json.dumps(report, sort_keys=True))

    return 0 if report["status"] == \
        "snapshot_recovered" else 1

if __name__ == "__main__":
    sys.exit(main())
