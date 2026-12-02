import copy
import importlib.util
import pathlib
import sys

spec = importlib.util.spec_from_file_location(
    "pipeline", sys.argv[1]
)

pipeline = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pipeline)

validator = pipeline.validator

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


clean_job = sys.argv[2]
correction_job = sys.argv[3]
report_job = sys.argv[4]

clean = pipeline.execute(clean_job)

check(
    clean["validation"]["classification"]
        == "unchanged",
    "Clean original remains unchanged",
)

check(
    clean["validation"]["evidence_validated"]
        is True,
    "Unchanged evidence validated",
)

check(
    clean["snapshot"] is None,
    "No unnecessary derivative generated",
)

check(
    clean["publication_authorized"] is False,
    "Clean processing does not authorize publication",
)

raw = pipeline.controller.execute(
    report_job, "sanitize"
)

report = raw["worker_report"]
original = raw["input_identities"]["original"]

preliminary = validator.validate_sanitizer(
    report, original
)

check(
    preliminary["classification"]
        == "corrected_pending_fidelity",
    "Correction evidence classified",
)

check(
    preliminary["evidence_validated"] is False,
    "Claimed derivative identity remains untrusted",
)

check(
    preliminary["publication_authorized"] is False,
    "Preliminary evidence cannot authorize",
)

for field, value, expected in [
    (
        "sanitizer_version", "obsolete",
        "sanitizer_policy_mismatch",
    ),
    (
        "policy_version", "obsolete",
        "structural_policy_mismatch",
    ),
    (
        "antivirus", "passed",
        "unexpected_antivirus_status",
    ),
    (
        "reviewer_approval_required", False,
        "reviewer_approval_required",
    ),
    (
        "fidelity_verified", True,
        "premature_fidelity_claim",
    ),
    (
        "fidelity_verified", 0,
        "premature_fidelity_claim",
    ),
    (
        "removed", {},
        "invalid_removal_evidence",
    ),
    (
        "removed", {"javascript": True},
        "invalid_removal_evidence",
    ),
    (
        "removed", {"javascript": 0},
        "invalid_removal_evidence",
    ),
    (
        "removed", {"javascript": -1},
        "invalid_removal_evidence",
    ),
    (
        "removed", {"javascript": 250001},
        "invalid_removal_evidence",
    ),
    (
        "removed", {"INVALID": 1},
        "invalid_removal_evidence",
    ),
    (
        "publication_authorized", True,
        "unexpected_evidence_fields",
    ),
    (
        "status", "blocked",
        "sanitization_not_successful",
    ),
]:
    candidate = copy.deepcopy(report)
    candidate[field] = value

    reject(
        lambda: validator.validate_sanitizer(
            candidate, original
        ),
        expected,
    )

for field in report:
    candidate = copy.deepcopy(report)
    del candidate[field]

    expected = (
        "sanitization_not_successful"
        if field == "status"
        else "unexpected_evidence_fields"
    )

    reject(
        lambda: validator.validate_sanitizer(
            candidate, original
        ),
        expected,
    )

candidate = copy.deepcopy(report)
candidate["derivative"]["pages"] += 1

reject(
    lambda: validator.validate_sanitizer(
        candidate, original
    ),
    "sanitizer_page_count_mismatch",
)

candidate = copy.deepcopy(report)
candidate["derivative"]["sha256"] = (
    original["sha256"]
)

reject(
    lambda: validator.validate_sanitizer(
        candidate, original
    ),
    "identical_document_identity",
)

candidate = copy.deepcopy(report)
candidate["derivative"]["corrections"] = [
    "javascript"
]
candidate["derivative"]["status"] = (
    "correction_required"
)

reject(
    lambda: validator.validate_sanitizer(
        candidate, original
    ),
    "ineligible_derivative",
)

reject(
    lambda: validator.validate_sanitizer(
        report,
        original,
        {
            "sha256": "a" * 64,
            "bytes": preliminary["derivative"]["bytes"],
        },
    ),
    "recovered_derivative_identity_mismatch",
)

result = pipeline.execute(correction_job)

check(
    result["validation"]["classification"]
        == "corrected_pending_fidelity",
    "Live correction recovered",
)

check(
    result["validation"]["evidence_validated"]
        is True,
    "Recovered identity independently validated",
)

check(
    result["validation"]["fidelity_verified"]
        is False,
    "Fidelity verification remains outstanding",
)

check(
    result["validation"]["reviewer_approval_required"]
        is True,
    "Reviewer approval remains mandatory",
)

check(
    result["publication_authorized"] is False,
    "Recovered derivative cannot authorize publication",
)

snapshot = pathlib.Path(result["snapshot"])

check(
    validator.snapshot(snapshot)
        == result["validation"]["derivative"],
    "Recovered snapshot matches exact evidence",
)

check(
    snapshot.stat().st_mode & 0o777 == 0o400,
    "Recovered snapshot is read-only",
)

check(
    snapshot.stat().st_nlink == 1,
    "Recovered snapshot has no hard-link aliases",
)

check(
    snapshot.stat().st_uid == 0,
    "Recovered snapshot belongs to trusted owner",
)

check(
    pipeline.controller.protected_input_identity(
        pathlib.Path(correction_job),
        "original.pdf",
    ) == result["validation"]["original"],
    "Original document remains unchanged",
)

try:
    pipeline.execute(correction_job)

except validator.EvidenceFailure as error:
    check(
        error.code == "sanitization_not_successful",
        "Existing derivative prevents silent overwrite",
    )

else:
    raise RuntimeError(
        "Unexpected sanitizer overwrite acceptance"
    )

check(
    validator.snapshot(snapshot)
        == result["validation"]["derivative"],
    "Recovered snapshot preserved after retry",
)

print(
    "Total sanitizer recovery checks passed:",
    checks,
)

print("SANITIZER RECOVERY REGRESSION PASSED")
