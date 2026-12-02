import hashlib
import json
import pathlib
import subprocess

import pikepdf

from pikepdf import Name, Dictionary, String, Array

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

def run(script, *arguments):
    completed = subprocess.run(
        [
            "/usr/bin/python3",
            "-I",
            str(pathlib.Path("/code") / script),
            *map(str, arguments),
        ],
        capture_output=True,
        text=True,
        check=True,
        timeout=25,
    )

    return json.loads(completed.stdout)

def scientific_fixture(path, active=False):
    with pikepdf.Pdf.new() as pdf:
        font = pdf.make_indirect(Dictionary({
            "/Type": Name("/Font"),
            "/Subtype": Name("/Type1"),
            "/BaseFont": Name("/Helvetica"),
        }))

        for number in range(1, 3):
            page = pdf.add_blank_page(
                page_size=(612, 792)
            )

            page.obj["/Resources"] = Dictionary({
                "/Font": Dictionary({
                    "/F1": font,
                }),
            })

            content = (
                "BT /F1 18 Tf 72 720 Td "
                "(Scientific fidelity test) Tj ET\n"
                "BT /F1 12 Tf 72 680 Td "
                f"(Page {number}: E = mc^2) Tj ET\n"
                "BT /F1 12 Tf 72 650 Td "
                "(v = 1420 MHz) Tj ET\n"
                "0.5 w 72 400 m 400 400 l S\n"
                "72 400 m 72 600 l S\n"
                "1 0 0 RG 72 410 m "
                "180 490 l 300 540 l 400 570 l S\n"
                "0 0 1 rg 200 300 80 40 re f\n"
            ).encode("ascii")

            page.obj["/Contents"] = pdf.make_stream(
                content
            )

        if active:
            pdf.Root["/OpenAction"] = Dictionary({
                "/S": Name("/JavaScript"),
                "/JS": String("/* inert test marker */"),
            })

        pdf.save(path)

original = WORK / "scientific-original.pdf"
corrected = WORK / "scientific-corrected.pdf"

scientific_fixture(original, active=True)

original_hash = digest(original)

report = run(
    "sanitize-pdf.py",
    original,
    corrected,
)

check(
    report["status"] == "corrected_pending_fidelity",
    "Scientific fixture successfully sanitized",
)

corrected_hash = digest(corrected)

report = run(
    "verify-fidelity.py",
    original,
    corrected,
)

print(
    "FIDELITY RESULT:",
    json.dumps(report, sort_keys=True),
    flush=True,
)

check(
    report["status"] ==
    "fidelity_verified_pending_approval",
    "Scientific derivative passes fidelity comparison",
)

for field in [
    "geometry_equal",
    "font_inventory_equal",
    "extracted_text_equal",
    "rendered_pages_equal",
    "reviewer_approval_required",
]:
    check(
        report[field] is True,
        field,
    )

check(
    report["pages_verified"] == 2,
    "Both scientific pages independently verified",
)

check(
    len(report["page_evidence"]) == 2,
    "Per-page comparison evidence retained",
)

check(
    report["original"]["sha256"] == original_hash,
    "Original evidence matches exact bytes",
)

check(
    report["derivative"]["sha256"] == corrected_hash,
    "Derivative evidence matches exact bytes",
)

check(
    report["page_evidence"][0]["text_sha256"]
    != report["page_evidence"][1]["text_sha256"],
    "Distinct page text evidence",
)

check(
    report["page_evidence"][0]["render_sha256"]
    != report["page_evidence"][1]["render_sha256"],
    "Distinct page rendering evidence",
)

def altered(filename, change):
    destination = WORK / filename

    with pikepdf.open(corrected) as pdf:
        change(pdf)
        pdf.save(destination)

    return destination

def change_text(pdf):
    page = pdf.pages[0]

    content = page.obj["/Contents"].read_bytes()

    page.obj["/Contents"] = pdf.make_stream(
        content.replace(b"E = mc^2", b"E = mc^3")
    )

def change_graph(pdf):
    page = pdf.pages[1]

    content = page.obj["/Contents"].read_bytes()

    page.obj["/Contents"] = pdf.make_stream(
        content.replace(
            b"300 540 l",
            b"300 440 l",
        )
    )

def change_geometry(pdf):
    pdf.pages[0].obj["/MediaBox"] = Array([
        0, 0, 600, 792
    ])

def change_rotation(pdf):
    pdf.pages[0].obj["/Rotate"] = 90

def change_font(pdf):
    pdf.pages[0].obj[
        "/Resources"
    ][
        "/Font"
    ][
        "/F1"
    ][
        "/BaseFont"
    ] = Name("/Courier")

def remove_page(pdf):
    del pdf.pages[1]

def restore_active_content(pdf):
    pdf.Root["/OpenAction"] = Dictionary({
        "/S": Name("/JavaScript"),
        "/JS": String("/* inert test marker */"),
    })

tests = [
    (
        "changed-equation.pdf",
        change_text,
        "fidelity_mismatch",
        "extracted_text_changed",
    ),
    (
        "changed-graph.pdf",
        change_graph,
        "fidelity_mismatch",
        "rendered_page_changed",
    ),
    (
        "changed-geometry.pdf",
        change_geometry,
        "fidelity_mismatch",
        "page_geometry_changed",
    ),
    (
        "changed-rotation.pdf",
        change_rotation,
        "fidelity_mismatch",
        "page_geometry_changed",
    ),
    (
        "changed-font.pdf",
        change_font,
        "fidelity_mismatch",
        "font_inventory_changed",
    ),
    (
        "missing-page.pdf",
        remove_page,
        "fidelity_mismatch",
        "page_count_changed",
    ),
    (
        "active-derivative.pdf",
        restore_active_content,
        "blocked",
        "derivative_not_structurally_compliant",
    ),
]

for filename, change, status, reason in tests:
    candidate = altered(filename, change)

    before = digest(candidate)

    report = run(
        "verify-fidelity.py",
        original,
        candidate,
    )

    print(
        "RESULT:", filename,
        report["status"],
        report.get("reason"),
        flush=True,
    )

    check(
        report["status"] == status,
        filename + " correctly rejected",
    )

    check(
        report["reason"] == reason,
        filename + " correct rejection reason",
    )

    check(
        digest(candidate) == before,
        filename + " candidate preserved",
    )

    check(
        digest(original) == original_hash,
        filename + " original preserved",
    )

check(
    digest(corrected) == corrected_hash,
    "Verified derivative remains unchanged",
)

report = run(
    "verify-fidelity.py",
    corrected,
    corrected,
)

check(
    report["status"] == "blocked",
    "Ineligible original rejected",
)

print("Total fidelity checks passed:", checks)
print("PDF FIDELITY REGRESSION PASSED")
