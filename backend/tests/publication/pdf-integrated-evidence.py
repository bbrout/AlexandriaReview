import copy
import importlib.util
import json
import pathlib
import sys

spec = importlib.util.spec_from_file_location(
    "controller", sys.argv[1]
)

controller = importlib.util.module_from_spec(spec)
spec.loader.exec_module(controller)

clean_job = sys.argv[2]
scientific_job = sys.argv[3]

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

    except controller.ControllerFailure as error:
        check(
            error.code == expected,
            "Rejected: " + expected,
        )

    else:
        raise RuntimeError(
            "Unexpected acceptance: " + expected
        )


clean = controller.execute(
    clean_job, "inspect"
)

check(
    clean["evidence_validated"] is True,
    "Live structural evidence validated",
)

check(
    clean["validation"]["classification"] ==
    "structural_pass",
    "Clean classification established",
)

check(
    clean["publication_authorized"] is False,
    "Clean document not prematurely authorized",
)

check(
    clean["input_identities"]["original"] ==
    clean["validation"]["document"],
    "Structural evidence bound to protected input",
)

original = controller.execute(
    scientific_job, "inspect"
)

check(
    original["evidence_validated"] is True,
    "Original scientific evidence validated",
)

check(
    original["validation"]["classification"] ==
    "correction_required",
    "Original correction requirement preserved",
)

fidelity = controller.execute(
    scientific_job, "fidelity"
)

check(
    fidelity["evidence_validated"] is True,
    "Live scientific fidelity evidence validated",
)

check(
    fidelity["validation"]["classification"] ==
    "fidelity_verified_pending_approval",
    "Corrected document awaits approval",
)

check(
    fidelity["validation"][
        "reviewer_approval_required"
    ] is True,
    "Reviewer approval remains mandatory",
)

check(
    fidelity["publication_authorized"] is False,
    "Fidelity cannot authorize publication",
)

check(
    fidelity["validation"]["original"] ==
    fidelity["input_identities"]["original"],
    "Original fidelity identity bound",
)

check(
    fidelity["validation"]["derivative"] ==
    fidelity["input_identities"]["derivative"],
    "Derivative fidelity identity bound",
)

check(
    fidelity["validation"]["pages_verified"] == 2,
    "Both scientific pages accounted for",
)

# Inject synthetic worker responses at the controller
# communications boundary. No production worker
# software or protected PDF is modified.

real_run = controller.bounded.run_bounded


def inject(report):
    def simulated_run(*args, **kwargs):
        return {
            "stdout": json.dumps(report).encode(),
            "stderr": b"",
            "returncode": 0,
        }

    controller.bounded.run_bounded = simulated_run


try:
    for field, value, expected in [
        ("sha256", "a" * 64,
            "document_checksum_mismatch"),
        ("bytes", 1,
            "document_size_mismatch"),
        ("policy_version", "obsolete",
            "structural_policy_mismatch"),
        ("antivirus", "passed",
            "unexpected_antivirus_status"),
        ("publication_authorized", True,
            "unexpected_evidence_fields"),
        ("corrections", ["javascript"],
            "inconsistent_structural_classification"),
        ("administrative", ["interactive_form"],
            "inconsistent_structural_classification"),
    ]:
        candidate = copy.deepcopy(
            clean["worker_report"]
        )

        candidate[field] = value

        inject(candidate)

        reject(
            lambda: controller.execute(
                clean_job, "inspect"
            ),
            expected,
        )

    for field, value, expected in [
        ("reviewer_approval_required", False,
            "reviewer_approval_required"),
        ("geometry_equal", False,
            "fidelity_comparison_failed"),
        ("pages_verified", 1,
            "fidelity_page_count_mismatch"),
        ("page_evidence", [],
            "incomplete_page_evidence"),
        ("publication_authorized", True,
            "unexpected_evidence_fields"),
    ]:
        candidate = copy.deepcopy(
            fidelity["worker_report"]
        )

        candidate[field] = value

        inject(candidate)

        reject(
            lambda: controller.execute(
                scientific_job, "fidelity"
            ),
            expected,
        )

    for document in ["original", "derivative"]:
        candidate = copy.deepcopy(
            fidelity["worker_report"]
        )

        candidate[document]["sha256"] = "b" * 64

        inject(candidate)

        reject(
            lambda: controller.execute(
                scientific_job, "fidelity"
            ),
            "document_checksum_mismatch",
        )

    for status in [
        "blocked",
        "fidelity_mismatch",
    ]:
        inject({
            "status": status,
            "reason": "synthetic_negative_result",
        })

        result = controller.execute(
            clean_job, "inspect"
        )

        check(
            result["evidence_validated"] is False,
            status + ": no positive evidence",
        )

        check(
            result["publication_authorized"] is False,
            status + ": publication refused",
        )

        check(
            result["validation"]["classification"]
                == "blocked",
            status + ": fail-closed classification",
        )

    inject(clean["worker_report"])

    result = controller.execute(
        clean_job, "sanitize"
    )

    check(
        result["evidence_validated"] is False,
        "Sanitization requires separate validation",
    )

    check(
        result["publication_authorized"] is False,
        "Unvalidated sanitization cannot authorize",
    )

finally:
    controller.bounded.run_bounded = real_run


# Simulate a protected input identity change during
# processing without modifying the real input.

real_identities = controller.input_identities
calls = 0


def changed_identity(job, operation):
    global calls

    result = real_identities(job, operation)

    calls += 1

    if calls == 2:
        result["original"]["sha256"] = "c" * 64

    return result


try:
    controller.input_identities = changed_identity

    inject(clean["worker_report"])

    reject(
        lambda: controller.execute(
            clean_job, "inspect"
        ),
        "protected_input_changed",
    )

finally:
    controller.input_identities = real_identities
    controller.bounded.run_bounded = real_run


for filename in [
    "../original.pdf",
    "/etc/passwd",
    "unexpected.pdf",
]:
    reject(
        lambda: controller.protected_input_identity(
            pathlib.Path(clean_job),
            filename,
        ),
        "unsupported_input_filename",
    )

result = controller.execute(
    clean_job, "inspect"
)

check(
    result["evidence_validated"] is True,
    "Controller recovers after rejected evidence",
)

check(
    result["publication_authorized"] is False,
    "Publication remains disabled",
)

print(
    "Total integrated evidence checks passed:",
    checks,
)

print("INTEGRATED EVIDENCE REGRESSION PASSED")
