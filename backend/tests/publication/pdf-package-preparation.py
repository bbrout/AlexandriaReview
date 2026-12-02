import hashlib
import importlib.util
import pathlib
import stat
import sys
import tempfile

security = pathlib.Path(sys.argv[1])
fixture = pathlib.Path(sys.argv[2])

spec = importlib.util.spec_from_file_location(
    "preparation",
    security / "prepare-package.py",
)

module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

checks = 0


def check(condition, description):
    global checks

    if not condition:
        raise RuntimeError("FAIL: " + description)

    checks += 1
    print("PASS:", description, flush=True)


def reject(operation, expected):
    try:
        operation()

    except module.PreparationFailure as error:
        check(
            str(error) == expected,
            "Rejected: " + expected,
        )

    else:
        raise RuntimeError(
            "Unexpected preparation acceptance"
        )


data = fixture.read_bytes()
sha256 = hashlib.sha256(data).hexdigest()
size = len(data)

with tempfile.TemporaryDirectory(
    prefix="ar-package-preparation-test."
) as directory:

    directory = pathlib.Path(directory)

    source = directory / "source.pdf"
    source.write_bytes(data)
    source.chmod(0o644)

    reject(
        lambda: module.prepare(source, "bad", size),
        "invalid_expected_checksum",
    )

    reject(
        lambda: module.prepare(source, sha256, 0),
        "invalid_expected_size",
    )

    reject(
        lambda: module.prepare(source, sha256, True),
        "invalid_expected_size",
    )

    reject(
        lambda: module.prepare(
            source,
            sha256,
            module.MAX_BYTES + 1,
        ),
        "invalid_expected_size",
    )

    reject(
        lambda: module.prepare(
            source,
            sha256,
            size + 1,
        ),
        "source_size_mismatch",
    )

    reject(
        lambda: module.prepare(
            source,
            "0" * 64,
            size,
        ),
        "source_checksum_mismatch",
    )

    reject(
        lambda: module.prepare(
            pathlib.Path("source.pdf"),
            sha256,
            size,
        ),
        "absolute_source_required",
    )

    alias = directory / "alias.pdf"
    alias.symlink_to(source)

    reject(
        lambda: module.prepare(alias, sha256, size),
        "noncanonical_source",
    )

    alias.unlink()
    alias.hardlink_to(source)

    reject(
        lambda: module.prepare(source, sha256, size),
        "invalid_source_file",
    )

    alias.unlink()

    reject(
        lambda: module.prepare(
            directory,
            sha256,
            size,
        ),
        "invalid_source_file",
    )

    result = module.execute(source, sha256, size)

    report = result["report"]
    job = pathlib.Path(result["job"])
    snapshot = job / "input" / "original.pdf"

    check(
        report["status"] == "clean_pending_release",
        "Clean package inspected successfully",
    )

    check(
        report["original"] == {
            "sha256": sha256,
            "bytes": size,
        },
        "Original identity preserved",
    )

    check(
        report["candidate"] == report["original"],
        "Clean candidate is original package",
    )

    check(
        snapshot.read_bytes() == data,
        "Protected package bytes preserved",
    )

    check(
        snapshot.stat().st_uid == 0,
        "Protected package belongs to root",
    )

    check(
        stat.S_IMODE(snapshot.stat().st_mode)
            == 0o444,
        "Protected package is read-only",
    )

    check(
        source.read_bytes() == data,
        "Source package unchanged",
    )

    check(
        stat.S_IMODE(source.stat().st_mode)
            == 0o644,
        "Source permissions unchanged",
    )

    check(
        result["publication_authorized"] is False,
        "Preparation cannot authorize publication",
    )

    check(
        report["publication_authorized"] is False,
        "Pipeline cannot authorize publication",
    )

    check(
        report["reviewer_approval_required"] is False,
        "Clean package needs no additional approval",
    )

    check(
        pathlib.Path(report["candidate_path"])
            == snapshot,
        "Candidate path bound to protected snapshot",
    )

    for filename in module.pipeline.MODULES:
        staged = job / "code" / filename

        check(
            staged.read_bytes()
                == (security / filename).read_bytes(),
            "Current worker software staged: " + filename,
        )

        check(
            stat.S_IMODE(staged.stat().st_mode)
                == 0o444,
            "Worker software protected: " + filename,
        )

print("Total package preparation checks passed:", checks)
print("PACKAGE PREPARATION REGRESSION PASSED")
