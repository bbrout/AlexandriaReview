import hashlib
import importlib.util
import pathlib
import sys

import pikepdf
from pikepdf import Dictionary, Array, Name, String

WORK = pathlib.Path("/work")

spec = importlib.util.spec_from_file_location(
    "inspector",
    "/code/inspect-pdf.py",
)

inspector = importlib.util.module_from_spec(spec)
spec.loader.exec_module(inspector)

checks = 0

def check(condition, description):
    global checks

    if not condition:
        raise RuntimeError("FAIL: " + description)

    checks += 1
    print("PASS:", description, flush=True)

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def fixture(
    name,
    expected,
    category=None,
    modify=None,
    page_size=(612, 792),
    trailing=None,
):
    path = WORK / (name + ".pdf")

    with pikepdf.Pdf.new() as pdf:
        page = pdf.add_blank_page(page_size=page_size)

        if modify:
            modify(pdf, page)

        pdf.save(path)

    if trailing:
        with path.open("ab") as output:
            output.write(trailing)

    before = digest(path)

    report = inspector.inspect(str(path))

    print(
        "RESULT:",
        name,
        report["status"],
        report.get("reason", ""),
        report.get("administrative", []),
        report.get("corrections", []),
        flush=True,
    )

    check(
        report["status"] == expected,
        name + " classification",
    )

    if category:
        check(
            category in (
                report.get("administrative", [])
                + report.get("corrections", [])
                + [report.get("reason")]
            ),
            name + " security category",
        )

    check(
        report["policy_version"] == "ar-pdf-structural-v2",
        name + " policy version",
    )

    check(
        report["antivirus"] == "deferred",
        name + " antivirus status",
    )

    check(
        digest(path) == before,
        name + " original preserved",
    )

def annotation(pdf, page, subtype, action=None):
    obj = Dictionary({
        "/Type": Name("/Annot"),
        "/Subtype": Name(subtype),
        "/Rect": Array([10, 10, 100, 30]),
    })

    if action is not None:
        obj["/A"] = action

    page.obj["/Annots"] = Array([
        pdf.make_indirect(obj)
    ])

def uri_action(value):
    return Dictionary({
        "/S": Name("/URI"),
        "/URI": String(value),
    })

def external_stream(pdf, page):
    stream = pdf.make_stream(b"")
    stream["/F"] = String("synthetic-reference.dat")
    pdf.Root["/TestStream"] = stream

def postscript(pdf, page):
    stream = pdf.make_stream(b"% inert test marker")
    stream["/Type"] = Name("/XObject")
    stream["/Subtype"] = Name("/PS")
    pdf.Root["/TestObject"] = stream

def oversized_image(pdf, page):
    stream = pdf.make_stream(b"")
    stream["/Type"] = Name("/XObject")
    stream["/Subtype"] = Name("/Image")
    stream["/Width"] = 12000
    stream["/Height"] = 12000
    stream["/BitsPerComponent"] = 8
    stream["/ColorSpace"] = Name("/DeviceGray")
    pdf.Root["/TestImage"] = stream

def external_file(pdf, page):
    pdf.Root["/TestFile"] = Dictionary({
        "/Type": Name("/Filespec"),
        "/F": String("synthetic-reference.dat"),
    })

def chained_action(pdf, page):
    action = uri_action("https://example.org/paper")
    action["/Next"] = uri_action(
        "https://example.org/reference"
    )
    annotation(pdf, page, "/Link", action)

def missing_destination(pdf, page):
    annotation(
        pdf, page, "/Link",
        Dictionary({
            "/S": Name("/GoTo"),
        }),
    )

fixture("clean", "structural_pass")

fixture(
    "ordinary-annotation",
    "structural_pass",
    modify=lambda pdf, page:
        annotation(pdf, page, "/Highlight"),
)

fixture(
    "unsupported-annotation",
    "administrative_review_required",
    "unsupported_annotation",
    lambda pdf, page:
        annotation(pdf, page, "/UnknownTestSubtype"),
)

fixture(
    "invalid-action",
    "administrative_review_required",
    "invalid_action_dictionary",
    lambda pdf, page:
        annotation(pdf, page, "/Link", Dictionary()),
)

fixture(
    "missing-destination",
    "administrative_review_required",
    "invalid_internal_destination",
    missing_destination,
)

fixture(
    "external-stream",
    "administrative_review_required",
    "external_stream_reference",
    external_stream,
)

fixture(
    "postscript-object",
    "administrative_review_required",
    "postscript_content",
    postscript,
)

fixture(
    "external-file",
    "administrative_review_required",
    "external_file_specification",
    external_file,
)

fixture(
    "oversized-image",
    "administrative_review_required",
    "image_dimension_limit",
    oversized_image,
)

fixture(
    "oversized-page",
    "blocked",
    "page_dimension_limit",
    page_size=(3000, 3000),
)

fixture(
    "scaled-page",
    "blocked",
    "page_dimension_limit",
    lambda pdf, page:
        page.obj.__setitem__("/UserUnit", 5),
)

fixture(
    "trailing-data",
    "blocked",
    "unexpected_trailing_data",
    trailing=b"\nSYNTHETIC TRAILING DATA\n",
)

fixture(
    "trailing-whitespace",
    "structural_pass",
    trailing=b"\n \t\r\n",
)

fixture(
    "action-chain",
    "correction_required",
    "action_chain",
    chained_action,
)

fixture(
    "specialized-presentation",
    "administrative_review_required",
    "presentation_steps",
    lambda pdf, page:
        page.obj.__setitem__(
            "/PresSteps",
            Dictionary(),
        ),
)

for index, value in enumerate([
    "https://example.org:99999/paper",
    "https://example.org:8443/paper",
    "https://example.org/%00",
    "https://example.org/%0a",
    "https://example.org/%5c",
    "https://example.org/%zz",
    "https://example.org/é",
    "https://example.org./%7f",
    "https://127.0.0.1/paper",
    "https://localhost/paper",
    "https://example.org/" + chr(92) + "paper",
    "https://example.org/" + chr(92) * 2 + "paper",
]):
    fixture(
        f"restricted-uri-{index}",
        "correction_required",
        "restricted_uri",
        lambda pdf, page, value=value:
            annotation(
                pdf, page, "/Link",
                uri_action(value),
            ),
    )

for index, value in enumerate([
    "https://example.org/paper",
    "https://doi.org/10.1234/example",
    "https://example.org:443/paper",
    "https://example.org/caf%C3%A9",
]):
    fixture(
        f"permitted-uri-{index}",
        "structural_pass",
        modify=lambda pdf, page, value=value:
            annotation(
                pdf, page, "/Link",
                uri_action(value),
            ),
    )

print("Total structural v2 checks passed:", checks)
print("PDF STRUCTURAL V2 REGRESSION PASSED")
