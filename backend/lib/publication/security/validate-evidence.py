import hashlib
import os
import pathlib
import re
import stat

VERSION = "ar-evidence-validation-v1"

POLICY = "ar-pdf-structural-v2"
FIDELITY = "ar-pdf-fidelity-v2"

MAX_BYTES = 32 * 1024 * 1024
MAX_PAGES = 300
MAX_OBJECTS = 50000

STRUCTURAL_FIELDS = {
    "status",
    "policy_version",
    "antivirus",
    "sha256",
    "bytes",
    "pages",
    "objects",
    "corrections",
    "administrative",
}

FIDELITY_FIELDS = {
    "status",
    "policy_version",
    "fidelity_version",
    "original",
    "derivative",
    "geometry_equal",
    "font_inventory_equal",
    "extracted_text_equal",
    "rendered_pages_equal",
    "reviewer_approval_required",
    "pages_verified",
    "render_dpi",
    "page_evidence",
}


class EvidenceFailure(RuntimeError):
    def __init__(self, code):
        self.code = code
        super().__init__(code)


def require(condition, code):
    if not condition:
        raise EvidenceFailure(code)


def exact_fields(value, fields):
    require(
        type(value) is dict
        and set(value) == fields,
        "unexpected_evidence_fields",
    )


def integer(value, minimum, maximum):
    return (
        type(value) is int
        and minimum <= value <= maximum
    )


def checksum(value):
    return (
        type(value) is str
        and re.fullmatch(
            r"[a-f0-9]{64}", value
        ) is not None
    )


def identity(info):
    return (
        info.st_dev,
        info.st_ino,
        info.st_size,
        info.st_uid,
        info.st_gid,
        info.st_mode,
        info.st_nlink,
        info.st_mtime_ns,
        info.st_ctime_ns,
    )


def snapshot(path):
    path = pathlib.Path(path)

    try:
        fd = os.open(
            path,
            os.O_RDONLY
            | os.O_NOFOLLOW
            | os.O_NONBLOCK,
        )

    except OSError as error:
        raise EvidenceFailure(
            "snapshot_unavailable"
        ) from error

    try:
        before = os.fstat(fd)

        require(
            stat.S_ISREG(before.st_mode)
            and before.st_uid == 0
            and before.st_gid == 0
            and before.st_nlink == 1
            and stat.S_IMODE(before.st_mode)
                in (0o400, 0o444),
            "invalid_snapshot_permissions",
        )

        require(
            integer(before.st_size, 1, MAX_BYTES),
            "invalid_snapshot_size",
        )

        digest = hashlib.sha256()
        total = 0

        while True:
            chunk = os.read(
                fd,
                min(
                    65536,
                    MAX_BYTES - total + 1,
                ),
            )

            if not chunk:
                break

            total += len(chunk)

            require(
                total <= MAX_BYTES,
                "snapshot_size_exceeded",
            )

            digest.update(chunk)

        after = os.fstat(fd)

        require(
            identity(before) == identity(after),
            "snapshot_changed",
        )

        require(
            total == before.st_size,
            "snapshot_size_changed",
        )

        require(
            identity(after) == identity(path.lstat()),
            "snapshot_path_changed",
        )

        return {
            "sha256": digest.hexdigest(),
            "bytes": total,
        }

    except OSError as error:
        raise EvidenceFailure(
            "snapshot_read_failed"
        ) from error

    finally:
        os.close(fd)


def validate_findings(values):
    require(
        type(values) is list
        and len(values) <= 128,
        "invalid_security_findings",
    )

    for value in values:
        require(
            type(value) is str
            and re.fullmatch(
                r"[a-z][a-z0-9_]{0,79}",
                value,
            ) is not None,
            "invalid_security_findings",
        )

    require(
        values == sorted(set(values)),
        "noncanonical_security_findings",
    )


def validate_structural(report, expected):
    exact_fields(report, STRUCTURAL_FIELDS)

    require(
        report["policy_version"] == POLICY,
        "structural_policy_mismatch",
    )

    require(
        report["antivirus"] == "deferred",
        "unexpected_antivirus_status",
    )

    require(
        checksum(report["sha256"]),
        "invalid_document_checksum",
    )

    require(
        integer(report["bytes"], 1, MAX_BYTES),
        "invalid_document_size",
    )

    require(
        integer(report["pages"], 1, MAX_PAGES),
        "invalid_page_count",
    )

    require(
        integer(report["objects"], 1, MAX_OBJECTS),
        "invalid_object_count",
    )

    require(
        report["sha256"] == expected["sha256"],
        "document_checksum_mismatch",
    )

    require(
        report["bytes"] == expected["bytes"],
        "document_size_mismatch",
    )

    validate_findings(report["corrections"])
    validate_findings(report["administrative"])

    if report["administrative"]:
        expected_status = (
            "administrative_review_required"
        )

    elif report["corrections"]:
        expected_status = "correction_required"

    else:
        expected_status = "structural_pass"

    require(
        report["status"] == expected_status,
        "inconsistent_structural_classification",
    )

    return {
        "validation_version": VERSION,
        "classification": expected_status,
        "document": dict(expected),
        "evidence_validated": True,
        "publication_authorized": False,
    }


def validate_fidelity(
    report,
    original_identity,
    derivative_identity,
):
    exact_fields(report, FIDELITY_FIELDS)

    require(
        report["status"] ==
        "fidelity_verified_pending_approval",
        "fidelity_not_verified",
    )

    require(
        report["policy_version"] == POLICY,
        "structural_policy_mismatch",
    )

    require(
        report["fidelity_version"] == FIDELITY,
        "fidelity_policy_mismatch",
    )

    original = validate_structural(
        report["original"],
        original_identity,
    )

    derivative = validate_structural(
        report["derivative"],
        derivative_identity,
    )

    require(
        original["classification"] ==
        "correction_required",
        "ineligible_original",
    )

    require(
        derivative["classification"] ==
        "structural_pass",
        "ineligible_derivative",
    )

    require(
        original_identity["sha256"] !=
        derivative_identity["sha256"],
        "identical_document_identity",
    )

    for field in [
        "geometry_equal",
        "font_inventory_equal",
        "extracted_text_equal",
        "rendered_pages_equal",
    ]:
        require(
            report[field] is True,
            "fidelity_comparison_failed",
        )

    require(
        report["reviewer_approval_required"] is True,
        "reviewer_approval_required",
    )

    pages = report["pages_verified"]

    require(
        integer(pages, 1, MAX_PAGES)
        and pages == report["original"]["pages"]
        and pages == report["derivative"]["pages"],
        "fidelity_page_count_mismatch",
    )

    require(
        type(report["render_dpi"]) is int
        and report["render_dpi"] == 120,
        "unexpected_render_resolution",
    )

    evidence = report["page_evidence"]

    require(
        type(evidence) is list
        and len(evidence) == pages,
        "incomplete_page_evidence",
    )

    for number, page in enumerate(evidence, 1):
        exact_fields(
            page,
            {
                "page",
                "render_sha256",
                "text_sha256",
            },
        )

        require(
            type(page["page"]) is int
            and page["page"] == number,
            "invalid_page_sequence",
        )

        require(
            checksum(page["render_sha256"])
            and checksum(page["text_sha256"]),
            "invalid_page_checksum",
        )

    return {
        "validation_version": VERSION,
        "classification":
            "fidelity_verified_pending_approval",
        "original": dict(original_identity),
        "derivative": dict(derivative_identity),
        "pages_verified": pages,
        "reviewer_approval_required": True,
        "evidence_validated": True,
        "publication_authorized": False,
    }


SANITIZER = "ar-pdf-sanitizer-v2"

SANITIZER_BASE_FIELDS = {
    "status",
    "sanitizer_version",
    "policy_version",
    "antivirus",
    "original",
    "reviewer_approval_required",
}


def validate_sanitizer(
    report,
    original_identity,
    derivative_identity=None,
):
    require(
        type(report) is dict,
        "invalid_sanitizer_report",
    )

    status = report.get("status")

    require(
        status in (
            "unchanged",
            "corrected_pending_fidelity",
        ),
        "sanitization_not_successful",
    )

    fields = set(SANITIZER_BASE_FIELDS)

    if status == "corrected_pending_fidelity":
        fields.update({
            "derivative",
            "removed",
            "fidelity_verified",
        })

    exact_fields(report, fields)

    require(
        report["sanitizer_version"] == SANITIZER,
        "sanitizer_policy_mismatch",
    )

    require(
        report["policy_version"] == POLICY,
        "structural_policy_mismatch",
    )

    require(
        report["antivirus"] == "deferred",
        "unexpected_antivirus_status",
    )

    original = validate_structural(
        report["original"],
        original_identity,
    )

    if status == "unchanged":
        require(
            original["classification"]
                == "structural_pass",
            "ineligible_unchanged_original",
        )

        require(
            report["reviewer_approval_required"]
                is False,
            "inconsistent_approval_requirement",
        )

        require(
            derivative_identity is None,
            "unexpected_derivative",
        )

        return {
            "classification": "unchanged",
            "original": dict(original_identity),
            "evidence_validated": True,
            "reviewer_approval_required": False,
            "publication_authorized": False,
        }

    require(
        original["classification"]
            == "correction_required",
        "ineligible_original",
    )

    require(
        report["reviewer_approval_required"] is True,
        "reviewer_approval_required",
    )

    require(
        report["fidelity_verified"] is False,
        "premature_fidelity_claim",
    )

    removed = report["removed"]

    require(
        type(removed) is dict
        and 1 <= len(removed) <= 128,
        "invalid_removal_evidence",
    )

    for category, count in removed.items():
        require(
            type(category) is str
            and re.fullmatch(
                r"[a-z][a-z0-9_]{0,79}",
                category,
            ) is not None
            and integer(count, 1, 250000),
            "invalid_removal_evidence",
        )

    require(
        sum(removed.values()) <= 250000,
        "invalid_removal_evidence",
    )

    derivative = report["derivative"]

    exact_fields(derivative, STRUCTURAL_FIELDS)

    claimed_identity = {
        "sha256": derivative["sha256"],
        "bytes": derivative["bytes"],
    }

    validated_derivative = validate_structural(
        derivative,
        claimed_identity,
    )

    require(
        validated_derivative["classification"]
            == "structural_pass",
        "ineligible_derivative",
    )

    require(
        derivative["pages"]
            == report["original"]["pages"],
        "sanitizer_page_count_mismatch",
    )

    require(
        claimed_identity["sha256"]
            != original_identity["sha256"],
        "identical_document_identity",
    )

    if derivative_identity is not None:
        require(
            claimed_identity == derivative_identity,
            "recovered_derivative_identity_mismatch",
        )

    return {
        "classification":
            "corrected_pending_fidelity",
        "original": dict(original_identity),
        "derivative": claimed_identity,
        "evidence_validated":
            derivative_identity is not None,
        "reviewer_approval_required": True,
        "fidelity_verified": False,
        "publication_authorized": False,
    }
