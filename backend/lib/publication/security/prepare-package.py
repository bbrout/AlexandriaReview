import hashlib
import importlib.util
import json
import os
import pathlib
import pwd
import re
import stat
import sys
import tempfile

DIRECTORY = pathlib.Path(__file__).resolve().parent
BASE = pathlib.Path("/var/lib/ar-pdf-security/jobs")
MAX_BYTES = 32 * 1024 * 1024

spec = importlib.util.spec_from_file_location(
    "pipeline",
    DIRECTORY / "pdf-security-pipeline.py",
)

pipeline = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pipeline)


class PreparationFailure(RuntimeError):
    pass


def require(condition, reason):
    if not condition:
        raise PreparationFailure(reason)


def identity(info):
    return (
        info.st_dev,
        info.st_ino,
        info.st_mode,
        info.st_uid,
        info.st_gid,
        info.st_nlink,
        info.st_size,
        info.st_mtime_ns,
        info.st_ctime_ns,
    )


def validate_expected(sha256, size):
    require(
        isinstance(sha256, str)
        and re.fullmatch(r"[a-f0-9]{64}", sha256),
        "invalid_expected_checksum",
    )

    require(
        type(size) is int
        and 0 < size <= MAX_BYTES,
        "invalid_expected_size",
    )


def validate_base():
    for directory in (BASE.parent, BASE):
        info = directory.lstat()

        require(
            stat.S_ISDIR(info.st_mode)
            and info.st_uid == 0
            and info.st_gid == 0
            and stat.S_IMODE(info.st_mode) == 0o700
            and directory.resolve() == directory,
            "invalid_protected_storage",
        )


def prepare(source, sha256, size):
    require(
        os.geteuid() == 0,
        "trusted_preparation_required",
    )

    validate_expected(sha256, size)
    validate_base()

    source = pathlib.Path(source)

    require(
        source.is_absolute(),
        "absolute_source_required",
    )

    require(
        source.resolve() == source,
        "noncanonical_source",
    )

    initial = source.lstat()

    require(
        stat.S_ISREG(initial.st_mode)
        and initial.st_nlink == 1,
        "invalid_source_file",
    )

    require(
        initial.st_size == size,
        "source_size_mismatch",
    )

    fd = os.open(
        source,
        os.O_RDONLY
        | os.O_NOFOLLOW
        | os.O_NONBLOCK,
    )

    try:
        before = os.fstat(fd)

        require(
            identity(before) == identity(initial),
            "source_identity_changed",
        )

        job = pathlib.Path(
            tempfile.mkdtemp(
                prefix="publication.",
                dir=BASE,
            )
        )

        job.chmod(0o700)

        for name in ("input", "code", "output"):
            directory = job / name
            directory.mkdir(mode=0o700)

            if name != "output":
                directory.chmod(0o755)

        worker = pwd.getpwnam("ar-pdf-security")

        os.chown(
            job / "output",
            worker.pw_uid,
            worker.pw_gid,
        )

        destination = job / "input" / "original.pdf"

        digest = hashlib.sha256()
        total = 0

        with destination.open("xb") as output:
            while True:
                chunk = os.read(fd, 65536)

                if not chunk:
                    break

                total += len(chunk)

                require(
                    total <= size
                    and total <= MAX_BYTES,
                    "source_size_exceeded",
                )

                digest.update(chunk)
                output.write(chunk)

            require(
                total == size,
                "source_size_mismatch",
            )

            require(
                digest.hexdigest() == sha256,
                "source_checksum_mismatch",
            )

            require(
                identity(os.fstat(fd))
                    == identity(before)
                and identity(source.lstat())
                    == identity(before),
                "source_changed_during_copy",
            )

            output.flush()
            os.fchmod(output.fileno(), 0o444)
            os.fsync(output.fileno())

        expected = {
            "sha256": sha256,
            "bytes": size,
        }

        require(
            pipeline.validator.snapshot(destination)
                == expected,
            "protected_snapshot_mismatch",
        )

        for filename in pipeline.MODULES:
            installed = DIRECTORY / filename
            info = installed.lstat()

            require(
                stat.S_ISREG(info.st_mode)
                and info.st_uid == 0
                and info.st_gid == 0
                and info.st_mode & 0o022 == 0
                and info.st_nlink == 1
                and 0 < info.st_size <= 1024 * 1024,
                "invalid_installed_worker_software",
            )

            data = installed.read_bytes()

            require(
                len(data) == info.st_size
                and identity(installed.lstat())
                    == identity(info),
                "installed_worker_software_changed",
            )

            with (job / "code" / filename).open(
                "xb"
            ) as output:
                output.write(data)
                output.flush()
                os.fchmod(output.fileno(), 0o444)
                os.fsync(output.fileno())

        for directory in (
            job / "input",
            job / "code",
            job / "output",
            job,
            BASE,
        ):
            pipeline.sync_directory(directory)

        return job

    finally:
        os.close(fd)


def execute(source, sha256, size):
    job = prepare(source, sha256, size)

    report = pipeline.execute(str(job))

    require(
        report["original"] == {
            "sha256": sha256,
            "bytes": size,
        },
        "pipeline_original_identity_mismatch",
    )

    require(
        report["publication_authorized"] is False,
        "unexpected_pipeline_authorization",
    )

    return {
        "preparation_version":
            "ar-package-preparation-v1",
        "job": str(job),
        "report": report,
        "publication_authorized": False,
    }


def main():
    if len(sys.argv) != 4:
        return 2

    try:
        result = execute(
            sys.argv[1],
            sys.argv[2],
            int(sys.argv[3]),
        )

    except Exception:
        # No worker diagnostics or filesystem details
        # are exposed through the external interface.
        print(json.dumps({
            "status": "blocked",
            "reason": "package_preparation_failed",
            "publication_authorized": False,
        }))

        return 1

    print(json.dumps(result, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
