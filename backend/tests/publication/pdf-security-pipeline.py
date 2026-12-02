import importlib.util
import pathlib
import sys

spec = importlib.util.spec_from_file_location(
    "pipeline", sys.argv[1]
)

pipeline = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pipeline)

checks = 0


def check(condition, description):
    global checks

    if not condition:
        raise RuntimeError("FAIL: " + description)

    checks += 1
    print("PASS:", description, flush=True)


jobs = {
    "clean": sys.argv[2],
    "correctable": sys.argv[3],
    "administrative": sys.argv[4],
    "invalid": sys.argv[5],
}

expected = {
    "clean": "clean_pending_release",
    "correctable": "reviewer_approval_required",
    "administrative": "administrative_review_required",
    "invalid": "blocked",
}

results = {}

for name, job in jobs.items():
    path = pathlib.Path(job)

    before = pipeline.validator.snapshot(
        path / "input" / "original.pdf"
    )

    report = pipeline.execute(job)

    results[name] = report

    print(
        "RESULT:",
        name,
        report["status"],
        flush=True,
    )

    check(
        report["status"] == expected[name],
        name + ": correct pipeline classification",
    )

    check(
        report["publication_authorized"] is False,
        name + ": publication not authorized",
    )

    check(
        report["original"] == before,
        name + ": original identity retained",
    )

    check(
        pipeline.validator.snapshot(
            path / "input" / "original.pdf"
        ) == before,
        name + ": original bytes unchanged",
    )

    if name != "correctable":
        check(
            not (
                path / "output" / "corrected.pdf"
            ).exists(),
            name + ": no unnecessary derivative",
        )


clean = results["clean"]

check(
    clean["candidate"] == clean["original"],
    "Clean candidate retains original identity",
)

check(
    clean["reviewer_approval_required"] is False,
    "Clean original requires no technical approval",
)

corrected = results["correctable"]

check(
    corrected["candidate"] != corrected["original"],
    "Corrected candidate has distinct identity",
)

check(
    corrected["reviewer_approval_required"] is True,
    "Corrected candidate requires reviewer approval",
)

check(
    corrected["correction"]["validation"][
        "evidence_validated"
    ] is True,
    "Trusted correction evidence retained",
)

check(
    corrected["fidelity"]["evidence_validated"]
        is True,
    "Independent fidelity evidence retained",
)

check(
    corrected["fidelity"]["validation"][
        "pages_verified"
    ] == 2,
    "Both scientific pages verified",
)

for field in (
    "geometry_equal",
    "font_inventory_equal",
    "extracted_text_equal",
    "rendered_pages_equal",
):
    check(
        corrected["fidelity"]["worker_report"][
            field
        ] is True,
        "Scientific fidelity: " + field,
    )

independent = pathlib.Path(
    corrected["fidelity_job"]
)

check(
    independent != pathlib.Path(
        jobs["correctable"]
    ),
    "Fidelity uses separate protected workspace",
)

check(
    pipeline.validator.snapshot(
        independent / "input" / "original.pdf"
    ) == corrected["original"],
    "Independent original identity verified",
)

check(
    pipeline.validator.snapshot(
        independent / "input" / "corrected.pdf"
    ) == corrected["candidate"],
    "Independent derivative identity verified",
)

check(
    pipeline.validator.snapshot(
        corrected["candidate_path"]
    ) == corrected["candidate"],
    "Publication candidate matches verified derivative",
)

check(
    not list(
        (independent / "output").glob("*.pdf")
    ),
    "Independent worker generated no replacement PDF",
)

check(
    "candidate_path" not in results["administrative"],
    "Administrative outcome exposes no candidate",
)

check(
    "candidate_path" not in results["invalid"],
    "Invalid document exposes no candidate",
)

print(
    "Independent fidelity workspace:",
    independent,
)

print(
    "Total integrated pipeline checks passed:",
    checks,
)

print("INTEGRATED PDF SECURITY PIPELINE PASSED")
