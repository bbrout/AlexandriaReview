import importlib.util
import pathlib
import stat

DIRECTORY = pathlib.Path(__file__).resolve().parent

VERSION = "ar-sanitization-recovery-v1"


def load(name, filename):
    spec = importlib.util.spec_from_file_location(
        name,
        DIRECTORY / filename,
    )

    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)

    return module


controller = load(
    "controller", "protected-controller.py"
)

validator = controller.validator

recovery = load(
    "recovery", "recover-output.py"
)


class SanitizationFailure(RuntimeError):
    pass


def require(condition, reason):
    if not condition:
        raise SanitizationFailure(reason)


def execute(job):
    path = controller.validate_job(job)

    result = controller.execute(
        job, "sanitize"
    )

    require(
        result["publication_authorized"] is False,
        "unexpected_publication_authorization",
    )

    report = result["worker_report"]

    original = result["input_identities"]["original"]

    preliminary = validator.validate_sanitizer(
        report, original
    )

    if preliminary["classification"] == "unchanged":
        require(
            not (
                path / "output" / "corrected.pdf"
            ).exists()
            and not (
                path / "output" / "corrected.pdf"
            ).is_symlink(),
            "unexpected_sanitizer_output",
        )

        return {
            "version": VERSION,
            "validation": preliminary,
            "snapshot": None,
            "publication_authorized": False,
        }

    claimed = preliminary["derivative"]

    recovered = recovery.recover(
        path,
        "corrected.pdf",
        claimed["sha256"],
        claimed["bytes"],
    )

    require(
        recovered["status"] == "snapshot_recovered",
        "snapshot_recovery_failed",
    )

    require(
        recovered["publication_authorized"] is False,
        "unexpected_publication_authorization",
    )

    require(
        recovered["sha256"] == claimed["sha256"]
        and recovered["bytes"] == claimed["bytes"],
        "snapshot_recovery_identity_mismatch",
    )

    snapshot = pathlib.Path(recovered["snapshot"])

    require(
        snapshot.is_absolute()
        and snapshot.resolve(strict=True) == snapshot
        and path in snapshot.parents
        and snapshot.name
            == claimed["sha256"] + ".pdf",
        "invalid_recovered_snapshot_path",
    )

    require(
        path / "output" not in snapshot.parents,
        "worker_controlled_snapshot_path",
    )

    parent = snapshot.parent

    while parent != path:
        info = parent.lstat()

        require(
            stat.S_ISDIR(info.st_mode)
            and info.st_uid == 0
            and info.st_gid == 0
            and stat.S_IMODE(info.st_mode) == 0o700,
            "invalid_snapshot_directory",
        )

        parent = parent.parent

    actual = validator.snapshot(snapshot)

    validated = validator.validate_sanitizer(
        report,
        original,
        actual,
    )

    require(
        controller.protected_input_identity(
            path, "original.pdf"
        ) == original,
        "original_changed_after_recovery",
    )

    return {
        "version": VERSION,
        "validation": validated,
        "snapshot": str(snapshot),
        "publication_authorized": False,
    }
