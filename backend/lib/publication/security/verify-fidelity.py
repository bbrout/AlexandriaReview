#!/usr/bin/python3

import hashlib
import importlib.util
import json
import pathlib
import re
import subprocess
import sys
import tempfile

spec = importlib.util.spec_from_file_location(
    "ar_pdf_inspector",
    pathlib.Path(__file__).with_name("inspect-pdf.py"),
)

inspector = importlib.util.module_from_spec(spec)
spec.loader.exec_module(inspector)

FIDELITY_VERSION = "ar-pdf-fidelity-v2"
RENDER_DPI = 120
MAX_RENDER_BYTES = 32 * 1024 * 1024
MAX_TOOL_OUTPUT = 8 * 1024 * 1024

def result(status, **fields):
    return {
        "status": status,
        "fidelity_version": FIDELITY_VERSION,
        "policy_version": inspector.POLICY_VERSION,
        "render_dpi": RENDER_DPI,
        "reviewer_approval_required": True,
        **fields,
    }

def digest(path):
    h = hashlib.sha256()

    with open(path, "rb") as source:
        while chunk := source.read(65536):
            h.update(chunk)

    return h.hexdigest()

def execute(arguments):
    with tempfile.TemporaryFile() as output:
        completed = subprocess.run(
            arguments,
            stdin=subprocess.DEVNULL,
            stdout=output,
            stderr=subprocess.DEVNULL,
            timeout=15,
            check=False,
        )

        if completed.returncode != 0:
            raise RuntimeError("comparison_tool_failed")

        if output.tell() > MAX_TOOL_OUTPUT:
            raise RuntimeError("comparison_output_limit")

        output.seek(0)

        return output.read()

def geometry(path, pages):
    output = execute([
        "/usr/bin/pdfinfo",
        "-f", "1",
        "-l", str(pages),
        "-box",
        str(path),
    ]).decode("utf-8", errors="strict")

    lines = []

    for line in output.splitlines():
        if re.match(
            r"^Page\s+\d+\s+"
            r"(size|rot|MediaBox|CropBox|"
            r"BleedBox|TrimBox|ArtBox):",
            line,
        ):
            lines.append(" ".join(line.split()))

    if len(lines) != pages * 7:
        raise RuntimeError("incomplete_page_geometry")

    return lines

def fonts(path):
    output = execute([
        "/usr/bin/pdffonts",
        str(path),
    ]).decode("utf-8", errors="strict")

    lines = output.splitlines()

    if len(lines) < 2:
        raise RuntimeError("invalid_font_inventory")

    inventory = []

    for line in lines[2:]:
        # Ignore PDF object numbers, which may change
        # during a legitimate structural rewrite.
        fields = line.rsplit(None, 2)

        if len(fields) != 3:
            raise RuntimeError("invalid_font_record")

        if not all(x.isdigit() for x in fields[1:]):
            raise RuntimeError("invalid_font_object_id")

        inventory.append(
            " ".join(fields[0].split())
        )

    return sorted(inventory)

def text(path, page):
    return execute([
        "/usr/bin/pdftotext",
        "-f", str(page),
        "-l", str(page),
        "-layout",
        "-enc", "UTF-8",
        str(path),
        "-",
    ])

def render(path, page, directory, label):
    prefix = directory / label

    execute([
        "/usr/bin/pdftoppm",
        "-f", str(page),
        "-l", str(page),
        "-r", str(RENDER_DPI),
        "-singlefile",
        str(path),
        str(prefix),
    ])

    output = prefix.with_suffix(".ppm")

    if not output.is_file():
        raise RuntimeError("render_output_missing")

    if not 0 < output.stat().st_size <= MAX_RENDER_BYTES:
        raise RuntimeError("render_output_limit")

    checksum = digest(output)

    output.unlink()

    return checksum

def verify(original, derivative):
    original = pathlib.Path(original)
    derivative = pathlib.Path(derivative)

    source = inspector.inspect(str(original))
    target = inspector.inspect(str(derivative))

    evidence = {
        "original": source,
        "derivative": target,
    }

    if source["status"] != "correction_required":
        return result(
            "blocked",
            reason="original_not_eligible",
            **evidence,
        )

    if target["status"] != "structural_pass":
        return result(
            "blocked",
            reason="derivative_not_structurally_compliant",
            **evidence,
        )

    if source["sha256"] == target["sha256"]:
        return result(
            "blocked",
            reason="identical_document_identity",
            **evidence,
        )

    if source["pages"] != target["pages"]:
        return result(
            "fidelity_mismatch",
            reason="page_count_changed",
            **evidence,
        )

    pages = source["pages"]

    if geometry(original, pages) != geometry(
        derivative, pages
    ):
        return result(
            "fidelity_mismatch",
            reason="page_geometry_changed",
            **evidence,
        )

    if fonts(original) != fonts(derivative):
        return result(
            "fidelity_mismatch",
            reason="font_inventory_changed",
            **evidence,
        )

    page_evidence = []

    with tempfile.TemporaryDirectory(
        prefix="fidelity-",
        dir="/work",
    ) as workspace:

        directory = pathlib.Path(workspace)

        for page in range(1, pages + 1):
            original_text = text(original, page)
            derivative_text = text(derivative, page)

            if original_text != derivative_text:
                return result(
                    "fidelity_mismatch",
                    reason="extracted_text_changed",
                    page=page,
                    **evidence,
                )

            original_render = render(
                original, page, directory, "original"
            )

            derivative_render = render(
                derivative, page, directory, "derivative"
            )

            if original_render != derivative_render:
                return result(
                    "fidelity_mismatch",
                    reason="rendered_page_changed",
                    page=page,
                    **evidence,
                )

            page_evidence.append({
                "page": page,
                "text_sha256": hashlib.sha256(
                    original_text
                ).hexdigest(),
                "render_sha256": original_render,
            })

    if digest(original) != source["sha256"]:
        return result(
            "blocked",
            reason="original_changed_during_comparison",
            **evidence,
        )

    if digest(derivative) != target["sha256"]:
        return result(
            "blocked",
            reason="derivative_changed_during_comparison",
            **evidence,
        )

    return result(
        "fidelity_verified_pending_approval",
        geometry_equal=True,
        font_inventory_equal=True,
        extracted_text_equal=True,
        rendered_pages_equal=True,
        pages_verified=pages,
        page_evidence=page_evidence,
        **evidence,
    )

def main():
    if len(sys.argv) != 3:
        return 2

    try:
        report = verify(sys.argv[1], sys.argv[2])
    except Exception as error:
        report = result(
            "blocked",
            reason="fidelity_comparison_failed",
            error_type=type(error).__name__,
        )

    print(json.dumps(report, sort_keys=True))

    return 0

if __name__ == "__main__":
    sys.exit(main())
