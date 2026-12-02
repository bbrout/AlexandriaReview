import hashlib
import importlib.util
import pathlib

WORK = pathlib.Path("/work")

def load(name, filename):
    spec = importlib.util.spec_from_file_location(
        name, "/code/" + filename
    )

    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)

    return module

inspector = load(
    "inspector", "inspect-pdf.py"
)

sanitizer = load(
    "sanitizer", "sanitize-pdf.py"
)

checks = 0

def check(condition, description):
    global checks

    if not condition:
        raise RuntimeError("FAIL: " + description)

    checks += 1
    print("PASS:", description, flush=True)

def digest(path):
    return hashlib.sha256(
        path.read_bytes()
    ).hexdigest()

def inspect(path):
    return inspector.inspect(str(path))

cases = [
    ("clean", "structural_pass"),
    ("ordinary-annotation", "structural_pass"),
    ("action-chain", "correction_required"),
    ("unsupported-annotation", "administrative_review_required"),
    ("external-stream", "administrative_review_required"),
    ("postscript-object", "administrative_review_required"),
    ("external-file", "administrative_review_required"),
    ("oversized-image", "administrative_review_required"),
    ("oversized-page", "blocked"),
    ("scaled-page", "blocked"),
    ("trailing-data", "blocked"),
    ("trailing-whitespace", "structural_pass"),
    ("invalid-action", "administrative_review_required"),
    ("missing-destination", "administrative_review_required"),
    ("specialized-presentation", "administrative_review_required"),
]

cases += [
    (f"restricted-uri-{i}", "correction_required")
    for i in range(12)
]

cases += [
    (f"permitted-uri-{i}", "structural_pass")
    for i in range(4)
]

for name, expected in cases:
    print("\n=== " + name + " ===", flush=True)

    original = pathlib.Path(
        "/input/" + name + ".pdf"
    )

    derivative = WORK / (
        name + "-corrected.pdf"
    )

    before = digest(original)

    initial = inspect(original)

    check(
        initial["status"] == expected,
        name + ": inspection classification",
    )

    report = sanitizer.sanitize(
        str(original),
        str(derivative),
    )

    print(
        "Sanitizer status:",
        report["status"],
        flush=True,
    )

    check(
        digest(original) == before,
        name + ": original preserved",
    )

    if expected == "correction_required":
        check(
            report["status"] ==
            "corrected_pending_fidelity",
            name + ": correction successful",
        )

        check(
            derivative.is_file(),
            name + ": derivative exists",
        )

        check(
            digest(derivative) != before,
            name + ": distinct derivative",
        )

        independent = inspect(derivative)

        check(
            independent["status"] ==
            "structural_pass",
            name + ": corrected structure compliant",
        )

        check(
            independent == report["derivative"],
            name + ": independent evidence agrees",
        )

        check(
            report["reviewer_approval_required"] is True,
            name + ": reviewer approval mandatory",
        )

        check(
            report["fidelity_verified"] is False,
            name + ": no premature fidelity approval",
        )

        corrected_hash = digest(derivative)

        replay = sanitizer.sanitize(
            str(original),
            str(derivative),
        )

        check(
            replay["status"] == "blocked",
            name + ": replacement refused",
        )

        check(
            digest(derivative) == corrected_hash,
            name + ": derivative preserved on retry",
        )

    else:
        check(
            not derivative.exists(),
            name + ": no unnecessary derivative",
        )

        check(
            report["status"] !=
            "corrected_pending_fidelity",
            name + ": no unauthorized correction",
        )

print(
    "\nTotal policy compatibility checks passed:",
    checks,
)

print("PDF POLICY COMPATIBILITY REGRESSION PASSED")
