import importlib.util
import os
import pathlib
import pwd
import tempfile

VERSION = "ar-pdf-security-pipeline-v1"

DIRECTORY = pathlib.Path(__file__).resolve().parent

BASE = pathlib.Path("/var/lib/ar-pdf-security/jobs")

MODULES = (
    "inspect-pdf.py",
    "sanitize-pdf.py",
    "verify-fidelity.py",
)

spec = importlib.util.spec_from_file_location(
    "sanitization",
    DIRECTORY / "recover-sanitization.py",
)

sanitization = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sanitization)

controller = sanitization.controller
validator = sanitization.validator


class PipelineFailure(RuntimeError):
    pass


def require(condition, reason):
    if not condition:
        raise PipelineFailure(reason)


def copy_protected(source, destination):
    expected = validator.snapshot(source)

    fd = os.open(
        source,
        os.O_RDONLY
        | os.O_NOFOLLOW
        | os.O_NONBLOCK,
    )

    try:
        with destination.open("xb") as output:
            total = 0

            while True:
                chunk = os.read(fd, 65536)

                if not chunk:
                    break

                total += len(chunk)

                require(
                    total <= validator.MAX_BYTES,
                    "protected_copy_size_exceeded",
                )

                output.write(chunk)

            output.flush()
            os.fchmod(output.fileno(), 0o444)
            os.fsync(output.fileno())

    finally:
        os.close(fd)

    require(
        validator.snapshot(destination) == expected,
        "protected_copy_identity_mismatch",
    )

    require(
        validator.snapshot(source) == expected,
        "protected_copy_source_changed",
    )

    return expected


def sync_directory(path):
    fd = os.open(
        path,
        os.O_RDONLY
        | os.O_DIRECTORY
        | os.O_NOFOLLOW,
    )

    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def fidelity_workspace(original, derivative):
    job = pathlib.Path(
        tempfile.mkdtemp(
            prefix="independent.",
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

    for filename in MODULES:
        source = DIRECTORY / filename
        destination = job / "code" / filename

        # These are trusted installed software files,
        # not worker-generated files.

        data = source.read_bytes()

        require(
            0 < len(data) <= 1024 * 1024,
            "invalid_worker_software_size",
        )

        with destination.open("xb") as output:
            output.write(data)
            output.flush()
            os.fchmod(output.fileno(), 0o444)
            os.fsync(output.fileno())

    copy_protected(
        original,
        job / "input" / "original.pdf",
    )

    copy_protected(
        derivative,
        job / "input" / "corrected.pdf",
    )

    sync_directory(job / "input")
    sync_directory(job / "code")
    sync_directory(job)
    sync_directory(BASE)

    return job


def result(status, **fields):
    return {
        "pipeline_version": VERSION,
        "status": status,
        **fields,
        "publication_authorized": False,
    }


def execute(job):
    require(
        os.geteuid() == 0,
        "trusted_pipeline_required",
    )

    path = controller.validate_job(job)

    inspection = controller.execute(
        job, "inspect"
    )

    classification = inspection[
        "validation"
    ]["classification"]

    original = inspection[
        "input_identities"
    ]["original"]

    if classification == "blocked":
        return result(
            "blocked",
            reason="structural_inspection_blocked",
            original=original,
        )

    require(
        inspection["evidence_validated"] is True,
        "unvalidated_inspection",
    )

    if classification == "administrative_review_required":
        return result(
            "administrative_review_required",
            original=original,
            inspection=inspection,
        )

    if classification == "structural_pass":
        return result(
            "clean_pending_release",
            original=original,
            candidate=original,
            candidate_path=str(
                path / "input" / "original.pdf"
            ),
            inspection=inspection,
            reviewer_approval_required=False,
        )

    require(
        classification == "correction_required",
        "unexpected_inspection_classification",
    )

    correction = sanitization.execute(job)

    validated = correction["validation"]

    require(
        validated["classification"]
            == "corrected_pending_fidelity"
        and validated["evidence_validated"] is True
        and validated["original"] == original
        and validated["reviewer_approval_required"]
            is True
        and validated["fidelity_verified"] is False,
        "invalid_correction_transition",
    )

    derivative = pathlib.Path(
        correction["snapshot"]
    )

    require(
        validator.snapshot(derivative)
            == validated["derivative"],
        "recovered_derivative_changed",
    )

    independent = fidelity_workspace(
        path / "input" / "original.pdf",
        derivative,
    )

    fidelity = controller.execute(
        str(independent),
        "fidelity",
    )

    if (
        fidelity["validation"]["classification"]
        == "blocked"
    ):
        return result(
            "administrative_review_required",
            reason="independent_fidelity_failed",
            original=original,
            correction=correction,
            fidelity_job=str(independent),
        )

    require(
        fidelity["evidence_validated"] is True
        and fidelity["validation"]["classification"]
            == "fidelity_verified_pending_approval",
        "invalid_fidelity_transition",
    )

    require(
        fidelity["validation"]["original"]
            == original
        and fidelity["validation"]["derivative"]
            == validated["derivative"],
        "independent_fidelity_identity_mismatch",
    )

    require(
        controller.protected_input_identity(
            path, "original.pdf"
        ) == original,
        "original_changed_after_fidelity",
    )

    require(
        validator.snapshot(derivative)
            == validated["derivative"],
        "derivative_changed_after_fidelity",
    )

    return result(
        "reviewer_approval_required",
        original=original,
        candidate=validated["derivative"],
        candidate_path=str(derivative),
        inspection=inspection,
        correction=correction,
        fidelity=fidelity,
        fidelity_job=str(independent),
        reviewer_approval_required=True,
    )
