import hashlib
import json
import pathlib
import subprocess

import pikepdf

from pikepdf import Name, Dictionary, Array, String

WORK = pathlib.Path("/work")
checks = 0
fixtures = []

def check(condition, description):
    global checks

    if not condition:
        raise RuntimeError("FAIL: " + description)

    checks += 1
    print("PASS:", description, flush=True)

def create(filename, expected, modify=None, category=None):
    path = WORK / filename

    with pikepdf.Pdf.new() as pdf:
        page = pdf.add_blank_page(
            page_size=(612, 792)
        )

        if modify:
            modify(pdf, page)

        pdf.save(path)

    fixtures.append((path, expected, category))

def javascript(pdf, page):
    pdf.Root["/OpenAction"] = Dictionary({
        "/S": Name("/JavaScript"),
        "/JS": String("/* inert test marker */"),
    })

def automatic(pdf, page):
    page.obj["/AA"] = Dictionary({
        "/O": Dictionary({
            "/S": Name("/GoTo"),
            "/D": Array([page.obj, Name("/Fit")]),
        }),
    })

def hyperlink(pdf, page, uri):
    page.obj["/Annots"] = Array([
        pdf.make_indirect(Dictionary({
            "/Type": Name("/Annot"),
            "/Subtype": Name("/Link"),
            "/Rect": Array([10, 10, 100, 30]),
            "/A": Dictionary({
                "/S": Name("/URI"),
                "/URI": String(uri),
            }),
        }))
    ])

def form(pdf, page):
    pdf.Root["/AcroForm"] = Dictionary({
        "/Fields": Array([]),
    })

def signature(pdf, page):
    pdf.Root["/TestSignature"] = pdf.make_indirect(
        Dictionary({
            "/Type": Name("/Sig"),
            "/ByteRange": Array([0, 10, 20, 30]),
        })
    )

def embedded(pdf, page):
    pdf.Root["/Names"] = Dictionary({
        "/EmbeddedFiles": Dictionary({
            "/Names": Array([]),
        }),
    })

def scientific_text(pdf, page):
    pdf.docinfo["/Subject"] = String(
        "Scientific discussion of JavaScript, "
        "OpenAction, EmbeddedFiles and malware"
    )

def unknown_action(pdf, page):
    page.obj["/Annots"] = Array([
        pdf.make_indirect(Dictionary({
            "/Type": Name("/Annot"),
            "/Subtype": Name("/Link"),
            "/Rect": Array([10, 10, 100, 30]),
            "/A": Dictionary({
                "/S": Name("/UnknownTestAction"),
            }),
        }))
    ])

create("clean.pdf", "structural_pass")

create(
    "javascript.pdf", "correction_required",
    javascript, "javascript"
)

create(
    "automatic.pdf", "correction_required",
    automatic, "additional_actions"
)

create(
    "embedded.pdf", "correction_required",
    embedded, "embedded_files"
)

create(
    "form.pdf", "administrative_review_required",
    form, "interactive_form"
)

create(
    "signature.pdf", "administrative_review_required",
    signature, "possible_digital_signature"
)

create(
    "scientific-text.pdf", "structural_pass",
    scientific_text
)

create(
    "unknown-action.pdf", "correction_required",
    unknown_action, "prohibited_action"
)

create(
    "https-link.pdf", "structural_pass",
    lambda pdf, page: hyperlink(
        pdf, page, "https://example.org/paper"
    )
)

for index, uri in enumerate([
    "file:///nonexistent",
    "http://example.org",
    "https://",
    "https://user@example.org",
    "https://example.org/white space",
]):
    create(
        f"restricted-link-{index}.pdf",
        "correction_required",
        lambda pdf, page, value=uri:
            hyperlink(pdf, page, value),
        "restricted_uri"
    )

with pikepdf.Pdf.new() as pdf:
    pdf.add_blank_page()

    pdf.save(
        WORK / "encrypted.pdf",
        encryption=pikepdf.Encryption(
            owner="test-owner",
            user="test-user",
            R=6,
        ),
    )

fixtures.append(
    (WORK / "encrypted.pdf", "blocked", None)
)

for filename, content in [
    ("invalid.pdf", b"Not a PDF"),
    ("truncated.pdf", b"%PDF-1.7\n"),
    ("empty.pdf", b""),
]:
    path = WORK / filename
    path.write_bytes(content)
    fixtures.append((path, "blocked", None))

for path, expected, category in fixtures:
    before = hashlib.sha256(path.read_bytes()).hexdigest()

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

    report = json.loads(completed.stdout)

    print(
        "RESULT:", path.name,
        json.dumps(report, sort_keys=True),
        flush=True
    )

    check(
        report["status"] == expected,
        path.name + " classification"
    )

    check(
        report["antivirus"] == "deferred",
        path.name + " antivirus status"
    )

    check(
        report["policy_version"] == "ar-pdf-structural-v2",
        path.name + " policy version"
    )

    if "sha256" in report:
        check(
            report["sha256"] == before,
            path.name + " checksum"
        )

        check(
            report["bytes"] == path.stat().st_size,
            path.name + " byte count"
        )

    if category:
        check(
            category in (
                report.get("corrections", [])
                + report.get("administrative", [])
            ),
            path.name + " security category"
        )

    check(
        hashlib.sha256(path.read_bytes()).hexdigest()
        == before,
        path.name + " original preserved"
    )

print("Total inspection checks passed:", checks)
print("PDF INSPECTION REGRESSION PASSED")
