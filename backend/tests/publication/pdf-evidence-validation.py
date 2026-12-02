import copy
import hashlib
import importlib.util
import json
import pathlib
import sys
import tempfile

spec = importlib.util.spec_from_file_location(
    "validator", sys.argv[1]
)

validator = importlib.util.module_from_spec(spec)
spec.loader.exec_module(validator)

report = json.loads(
    pathlib.Path(sys.argv[2]).read_text()
)

inputs = pathlib.Path(sys.argv[3])

checks = 0


def check(condition, description):
    global checks

    if not condition:
        raise RuntimeError("FAIL: " + description)

    checks += 1
    print("PASS:", description, flush=True)


def reject(function, expected):
    try:
        function()

    except validator.EvidenceFailure as error:
        check(
            error.code == expected,
            "Rejected: " + expected,
        )

    else:
        raise RuntimeError(
            "Unexpected acceptance: " + expected
        )


original = validator.snapshot(
    inputs / "original.pdf"
)

derivative = validator.snapshot(
    inputs / "corrected.pdf"
)

for name, evidence in [
    ("original", original),
    ("derivative", derivative),
]:
    check(
        evidence["sha256"] ==
        report[name]["sha256"],
        name + ": independent checksum",
    )

    check(
        evidence["bytes"] ==
        report[name]["bytes"],
        name + ": independent byte count",
    )

result = validator.validate_structural(
    report["original"], original
)

check(
    result["classification"] ==
    "correction_required",
    "Original classification validated",
)

check(
    result["publication_authorized"] is False,
    "Original cannot authorize publication",
)

result = validator.validate_structural(
    report["derivative"], derivative
)

check(
    result["classification"] ==
    "structural_pass",
    "Corrected structure validated",
)

check(
    result["publication_authorized"] is False,
    "Structural pass is not publication authorization",
)

result = validator.validate_fidelity(
    report, original, derivative
)

check(
    result["evidence_validated"] is True,
    "Complete fidelity evidence validated",
)

check(
    result["reviewer_approval_required"] is True,
    "Reviewer approval remains mandatory",
)

check(
    result["publication_authorized"] is False,
    "Fidelity pass cannot authorize publication",
)

check(
    result["pages_verified"] == 2,
    "Complete page evidence validated",
)

structural = report["derivative"]

cases = [
    ("policy_version", "obsolete",
        "structural_policy_mismatch"),
    ("antivirus", "passed",
        "unexpected_antivirus_status"),
    ("sha256", "A" * 64,
        "invalid_document_checksum"),
    ("sha256", "a" * 63,
        "invalid_document_checksum"),
    ("sha256", "a" * 64,
        "document_checksum_mismatch"),
    ("bytes", True,
        "invalid_document_size"),
    ("bytes", 0,
        "invalid_document_size"),
    ("bytes", 33554433,
        "invalid_document_size"),
    ("bytes", derivative["bytes"] + 1,
        "document_size_mismatch"),
    ("pages", True,
        "invalid_page_count"),
    ("pages", 0,
        "invalid_page_count"),
    ("pages", 301,
        "invalid_page_count"),
    ("objects", 0,
        "invalid_object_count"),
    ("objects", 50001,
        "invalid_object_count"),
    ("corrections", "javascript",
        "invalid_security_findings"),
    ("corrections", [True],
        "invalid_security_findings"),
    ("corrections", ["INVALID"],
        "invalid_security_findings"),
    ("corrections", ["javascript"] * 2,
        "noncanonical_security_findings"),
    ("corrections", ["z", "a"],
        "noncanonical_security_findings"),
    ("corrections", ["javascript"],
        "inconsistent_structural_classification"),
    ("administrative", ["interactive_form"],
        "inconsistent_structural_classification"),
    ("status", "published",
        "inconsistent_structural_classification"),
]

for field, value, expected in cases:
    candidate = copy.deepcopy(structural)
    candidate[field] = value

    reject(
        lambda: validator.validate_structural(
            candidate, derivative
        ),
        expected,
    )

for field in structural:
    candidate = copy.deepcopy(structural)
    del candidate[field]

    reject(
        lambda: validator.validate_structural(
            candidate, derivative
        ),
        "unexpected_evidence_fields",
    )

candidate = copy.deepcopy(structural)
candidate["publication_authorized"] = True

reject(
    lambda: validator.validate_structural(
        candidate, derivative
    ),
    "unexpected_evidence_fields",
)

candidate = copy.deepcopy(structural)
candidate["administrative"] = [
    "interactive_form"
]
candidate["corrections"] = ["javascript"]
candidate["status"] = (
    "administrative_review_required"
)

result = validator.validate_structural(
    candidate, derivative
)

check(
    result["classification"] ==
    "administrative_review_required",
    "Administrative findings take precedence",
)

fidelity_cases = [
    ("status", "published",
        "fidelity_not_verified"),
    ("policy_version", "obsolete",
        "structural_policy_mismatch"),
    ("fidelity_version", "obsolete",
        "fidelity_policy_mismatch"),
    ("reviewer_approval_required", False,
        "reviewer_approval_required"),
    ("reviewer_approval_required", 1,
        "reviewer_approval_required"),
    ("pages_verified", 1,
        "fidelity_page_count_mismatch"),
    ("pages_verified", True,
        "fidelity_page_count_mismatch"),
    ("render_dpi", 72,
        "unexpected_render_resolution"),
    ("page_evidence", [],
        "incomplete_page_evidence"),
]

for field in [
    "geometry_equal",
    "font_inventory_equal",
    "extracted_text_equal",
    "rendered_pages_equal",
]:
    fidelity_cases.append(
        (field, False, "fidelity_comparison_failed")
    )

    fidelity_cases.append(
        (field, 1, "fidelity_comparison_failed")
    )

for field, value, expected in fidelity_cases:
    candidate = copy.deepcopy(report)
    candidate[field] = value

    reject(
        lambda: validator.validate_fidelity(
            candidate, original, derivative
        ),
        expected,
    )

for field in report:
    candidate = copy.deepcopy(report)
    del candidate[field]

    reject(
        lambda: validator.validate_fidelity(
            candidate, original, derivative
        ),
        "unexpected_evidence_fields",
    )

for field, value, expected in [
    ("page", 2, "invalid_page_sequence"),
    ("page", True, "invalid_page_sequence"),
    ("render_sha256", "invalid",
        "invalid_page_checksum"),
    ("text_sha256", "a" * 65,
        "invalid_page_checksum"),
    ("unexpected", True,
        "unexpected_evidence_fields"),
]:
    candidate = copy.deepcopy(report)
    candidate["page_evidence"][0][field] = value

    reject(
        lambda: validator.validate_fidelity(
            candidate, original, derivative
        ),
        expected,
    )

candidate = copy.deepcopy(report)
candidate["page_evidence"].reverse()

reject(
    lambda: validator.validate_fidelity(
        candidate, original, derivative
    ),
    "invalid_page_sequence",
)

candidate = copy.deepcopy(report)
candidate["publication_authorized"] = True

reject(
    lambda: validator.validate_fidelity(
        candidate, original, derivative
    ),
    "unexpected_evidence_fields",
)

echo_identity = copy.deepcopy(report)
echo_identity["derivative"]["sha256"] = (
    original["sha256"]
)
echo_identity["derivative"]["bytes"] = (
    original["bytes"]
)

reject(
    lambda: validator.validate_fidelity(
        echo_identity, original, original
    ),
    "identical_document_identity",
)

with tempfile.TemporaryDirectory() as directory:
    directory = pathlib.Path(directory)

    path = directory / "snapshot.pdf"
    data = b"%PDF-1.7\nSynthetic identity fixture\n"

    path.write_bytes(data)
    path.chmod(0o400)

    result = validator.snapshot(path)

    check(
        result["sha256"] ==
        hashlib.sha256(data).hexdigest(),
        "Independent snapshot hash verified",
    )

    check(
        result["bytes"] == len(data),
        "Independent snapshot size verified",
    )

    path.chmod(0o600)

    reject(
        lambda: validator.snapshot(path),
        "invalid_snapshot_permissions",
    )

    path.chmod(0o400)

    link = directory / "symlink.pdf"
    link.symlink_to(path)

    reject(
        lambda: validator.snapshot(link),
        "snapshot_unavailable",
    )

    import os

    hardlink = directory / "hardlink.pdf"
    os.link(path, hardlink)

    reject(
        lambda: validator.snapshot(path),
        "invalid_snapshot_permissions",
    )

    hardlink.unlink()

    fifo = directory / "fifo.pdf"
    os.mkfifo(fifo, 0o400)

    reject(
        lambda: validator.snapshot(fifo),
        "invalid_snapshot_permissions",
    )

    reject(
        lambda: validator.snapshot(directory),
        "invalid_snapshot_permissions",
    )

    reject(
        lambda: validator.snapshot(
            directory / "missing.pdf"
        ),
        "snapshot_unavailable",
    )

    empty = directory / "empty.pdf"
    empty.touch()
    empty.chmod(0o400)

    reject(
        lambda: validator.snapshot(empty),
        "invalid_snapshot_size",
    )

    oversized = directory / "oversized.pdf"

    with oversized.open("wb") as stream:
        stream.truncate(33554433)

    oversized.chmod(0o400)

    reject(
        lambda: validator.snapshot(oversized),
        "invalid_snapshot_size",
    )

print("Total trusted evidence checks passed:", checks)
print("TRUSTED EVIDENCE REGRESSION PASSED")
