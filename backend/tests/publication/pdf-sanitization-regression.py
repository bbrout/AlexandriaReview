import hashlib
import json
import pathlib
import subprocess

WORK = pathlib.Path("/work")
checks = 0

def check(condition, description):
    global checks

    if not condition:
        raise RuntimeError("FAIL: " + description)

    checks += 1
    print("PASS:", description, flush=True)

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def run(source, destination):
    completed = subprocess.run(
        [
            "/usr/bin/python3",
            "-I",
            "/code/sanitize-pdf.py",
            str(source),
            str(destination),
        ],
        capture_output=True,
        text=True,
        check=True,
    )

    return json.loads(completed.stdout)

def inspect(path):
    completed = subprocess.run(
        [
            "/usr/bin/python3",
            "-I",
            "/code/inspect-pdf.py",
            str(path),
        ],
        capture_output=True,
        text=True,
        check=True,
    )

    return json.loads(completed.stdout)

unchanged = [
    "clean.pdf",
    "scientific-text.pdf",
    "https-link.pdf",
]

correctable = [
    "javascript.pdf",
    "automatic.pdf",
    "embedded.pdf",
    "unknown-action.pdf",
] + [
    f"restricted-link-{i}.pdf"
    for i in range(5)
]

blocked = [
    "form.pdf",
    "signature.pdf",
    "encrypted.pdf",
    "invalid.pdf",
    "truncated.pdf",
    "empty.pdf",
]

for filename in unchanged + correctable + blocked:
    source = pathlib.Path("/input") / filename
    destination = WORK / ("corrected-" + filename)

    before = digest(source)

    check(
        not destination.exists(),
        filename + " destination initially absent",
    )

    report = run(source, destination)

    print(
        "RESULT:", filename, report["status"],
        flush=True,
    )

    check(
        report["antivirus"] == "deferred",
        filename + " antivirus status accurate",
    )

    if filename in unchanged:
        check(
            report["status"] == "unchanged",
            filename + " unchanged classification",
        )

        check(
            not destination.exists(),
            filename + " unnecessary derivative avoided",
        )

        check(
            report["reviewer_approval_required"] is False,
            filename + " no correction approval required",
        )

    elif filename in correctable:
        check(
            report["status"] == "corrected_pending_fidelity",
            filename + " correction classification",
        )

        check(
            destination.is_file(),
            filename + " separate derivative created",
        )

        check(
            digest(destination) != before,
            filename + " derivative has distinct identity",
        )

        verified = inspect(destination)

        check(
            verified["status"] == "structural_pass",
            filename + " independent structural verification",
        )

        check(
            verified == report["derivative"],
            filename + " derivative evidence verified",
        )

        check(
            verified["pages"] == report["original"]["pages"],
            filename + " page count preserved",
        )

        check(
            report["reviewer_approval_required"] is True,
            filename + " reviewer approval required",
        )

        check(
            report["fidelity_verified"] is False,
            filename + " fidelity not prematurely certified",
        )

        check(
            sum(report["removed"].values()) > 0,
            filename + " correction evidence recorded",
        )

        derivative_before = digest(destination)

        retry = run(source, destination)

        check(
            retry["status"] == "blocked",
            filename + " overwrite refused",
        )

        check(
            digest(destination) == derivative_before,
            filename + " existing derivative preserved",
        )

        second = WORK / ("second-" + filename)

        replay = run(destination, second)

        check(
            replay["status"] == "unchanged",
            filename + " corrected document stable",
        )

        check(
            not second.exists(),
            filename + " repeated correction avoided",
        )

    else:
        check(
            report["status"] == "blocked",
            filename + " correction refused",
        )

        check(
            not destination.exists(),
            filename + " no derivative generated",
        )

    check(
        digest(source) == before,
        filename + " original bytes preserved",
    )

source = pathlib.Path("/input") / "javascript.pdf"
before = digest(source)

report = run(source, source)

check(
    report["status"] == "blocked",
    "In-place sanitization refused",
)

check(
    digest(source) == before,
    "In-place rejection preserved original",
)

print("Total sanitization checks passed:", checks)
print("PDF SANITIZATION REGRESSION PASSED")
