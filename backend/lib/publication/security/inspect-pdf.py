#!/usr/bin/python3

import hashlib
import math
import re
import json
import os
import stat
import subprocess
import sys
from urllib.parse import urlsplit

import pikepdf

POLICY_VERSION = "ar-pdf-structural-v2"

MAX_BYTES = 32 * 1024 * 1024
MAX_PAGES = 300
MAX_OBJECTS = 50000
MAX_DEPTH = 64
MAX_VISITS = 250000
MAX_PAGE_POINTS = 2000
MAX_IMAGE_DIMENSION = 16000
MAX_IMAGE_PIXELS = 40000000

SAFE_ANNOTATIONS = {
    "/Link", "/Text", "/FreeText", "/Line",
    "/Square", "/Circle", "/Polygon", "/PolyLine",
    "/Highlight", "/Underline", "/Squiggly",
    "/StrikeOut", "/Stamp", "/Caret", "/Ink",
    "/Popup", "/FileAttachment",
}

SPECIALIZED_KEYS = {
    "/PresSteps": "presentation_steps",
    "/RichMedia": "rich_media",
    "/3DD": "three_dimensional_content",
    "/3DA": "three_dimensional_activation",
    "/Rendition": "multimedia_rendition",
    "/Requirements": "specialized_requirements",
    "/AlternatePresentations": "alternate_presentations",
    "/OPI": "external_prepress_reference",
    "/Ref": "external_object_reference",
    "/Alternates": "alternate_image_content",
    "/SpiderInfo": "web_capture_content",
}


CORRECTION_KEYS = {
    "/AA": "additional_actions",
    "/OpenAction": "document_open_action",
    "/JavaScript": "javascript",
    "/JS": "javascript",
    "/EmbeddedFiles": "embedded_files",
    "/EF": "embedded_file_reference",
    "/AF": "associated_files",
}

ADMIN_KEYS = {
    "/AcroForm": "interactive_form",
    "/XFA": "xfa_form",
    "/RichMediaContent": "rich_media",
    "/RichMediaSettings": "rich_media",
    "/Collection": "document_collection",
    "/ByteRange": "possible_digital_signature",
}

ADMIN_TYPES = {
    "/Sig", "/RichMedia", "/Screen", "/Movie",
    "/Sound", "/3D", "/Widget",
}

ALLOWED_ACTIONS = {"/GoTo", "/URI"}

def result(status, **fields):
    return {
        "policy_version": POLICY_VERSION,
        "status": status,
        "antivirus": "deferred",
        **fields,
    }

def permitted_uri(value):
    if not isinstance(value, str):
        return False

    if not 0 < len(value) <= 4096:
        return False

    if any(ord(c) < 33 or ord(c) > 126 for c in value):
        return False

    if chr(92) in value:
        return False

    if re.search(r"%(?![0-9A-Fa-f]{2})", value):
        return False

    if re.search(r"%(?:0[0-9a-f]|1[0-9a-f]|7f|5c)", value, re.I):
        return False

    try:
        uri = urlsplit(value)

        if uri.scheme != "https":
            return False

        if uri.username is not None or uri.password is not None:
            return False

        if uri.port not in (None, 443):
            return False

        hostname = uri.hostname

        if not hostname or len(hostname) > 253:
            return False

        if not re.fullmatch(
            r"[A-Za-z0-9.-]+",
            hostname,
        ):
            return False

        labels = hostname.rstrip(".").split(".")

        if len(labels) < 2:
            return False

        for label in labels:
            if not re.fullmatch(
                r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?",
                label,
            ):
                return False

        if not any(c.isalpha() for c in labels[-1]):
            return False

        return True

    except (ValueError, UnicodeError):
        return False


def inspect(filename):
    metadata = os.lstat(filename)

    if not stat.S_ISREG(metadata.st_mode):
        return result("blocked", reason="not_regular_file")

    if metadata.st_nlink != 1:
        return result("blocked", reason="unexpected_link_count")

    if not 0 < metadata.st_size <= MAX_BYTES:
        return result("blocked", reason="file_size_limit")

    digest = hashlib.sha256()

    with open(filename, "rb") as source:
        if source.read(5) != b"%PDF-":
            return result("blocked", reason="invalid_pdf_header")

        source.seek(0)

        while chunk := source.read(65536):
            digest.update(chunk)

    evidence = {
        "sha256": digest.hexdigest(),
        "bytes": metadata.st_size,
    }

    with open(filename, "rb") as source:
        source.seek(max(0, metadata.st_size - 4096))
        tail = source.read(4096)

    eof = tail.rfind(b"%%EOF")

    if eof < 0:
        return result(
            "blocked",
            reason="missing_pdf_eof",
            **evidence,
        )

    if tail[eof + 5:].strip(bytes([0, 9, 10, 12, 13, 32])):
        return result(
            "blocked",
            reason="unexpected_trailing_data",
            **evidence,
        )

    try:
        structural = subprocess.run(
            ["/usr/bin/qpdf", "--check", filename],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=15,
            check=False,
        )
    except subprocess.TimeoutExpired:
        return result(
            "blocked",
            reason="structural_check_timeout",
            **evidence,
        )

    if structural.returncode != 0:
        return result(
            "blocked",
            reason="structural_check_failed",
            **evidence,
        )

    corrections = set()
    administrative = set()
    visited = set()
    visits = 0

    try:
        with pikepdf.open(
            filename,
            attempt_recovery=False,
        ) as pdf:

            if pdf.is_encrypted:
                return result(
                    "blocked",
                    reason="encrypted_pdf",
                    **evidence,
                )

            pages = len(pdf.pages)
            objects = len(pdf.objects)

            evidence["pages"] = pages
            evidence["objects"] = objects

            if not 0 < pages <= MAX_PAGES:
                return result(
                    "blocked",
                    reason="page_limit",
                    **evidence,
                )

            if objects > MAX_OBJECTS:
                return result(
                    "blocked",
                    reason="object_limit",
                    **evidence,
                )

            for page in pdf.pages:
                unit = float(page.obj.get("/UserUnit", 1))

                if not math.isfinite(unit) or not 0 < unit <= 10:
                    return result(
                        "blocked",
                        reason="invalid_page_user_unit",
                        **evidence,
                    )

                for box in (page.mediabox, page.cropbox):
                    coordinates = [float(v) for v in box]

                    if (
                        len(coordinates) != 4
                        or not all(math.isfinite(v) for v in coordinates)
                    ):
                        return result(
                            "blocked",
                            reason="invalid_page_geometry",
                            **evidence,
                        )

                    x1, y1, x2, y2 = coordinates

                    if (
                        not 0 < (x2 - x1) * unit <= MAX_PAGE_POINTS
                        or not 0 < (y2 - y1) * unit <= MAX_PAGE_POINTS
                        or max(abs(v) for v in coordinates) > 100000
                    ):
                        return result(
                            "blocked",
                            reason="page_dimension_limit",
                            **evidence,
                        )

            def walk(obj, depth=0):
                nonlocal visits

                visits += 1

                if visits > MAX_VISITS or depth > MAX_DEPTH:
                    raise ValueError("object_traversal_limit")

                if not isinstance(
                    obj,
                    (
                        pikepdf.Dictionary,
                        pikepdf.Array,
                        pikepdf.Stream,
                    ),
                ):
                    return

                if obj.is_indirect:
                    identity = obj.objgen

                    if identity in visited:
                        return

                    visited.add(identity)

                if isinstance(obj, pikepdf.Array):
                    for item in obj:
                        walk(item, depth + 1)
                    return

                keys = {str(key) for key in obj.keys()}

                for key, category in CORRECTION_KEYS.items():
                    if key in keys:
                        corrections.add(category)

                for key, category in ADMIN_KEYS.items():
                    if key in keys:
                        administrative.add(category)

                for key, category in SPECIALIZED_KEYS.items():
                    if key in keys:
                        administrative.add(category)

                object_type = str(obj.get("/Type", ""))
                subtype = str(obj.get("/Subtype", ""))

                if isinstance(obj, pikepdf.Stream):
                    if keys.intersection({"/F", "/FFilter", "/FDecodeParms"}):
                        administrative.add("external_stream_reference")

                    if subtype == "/PS":
                        administrative.add("postscript_content")

                    if subtype == "/Image":
                        width = obj.get("/Width", 0)
                        height = obj.get("/Height", 0)

                        if (
                            not isinstance(width, int)
                            or not isinstance(height, int)
                            or not 0 < width <= MAX_IMAGE_DIMENSION
                            or not 0 < height <= MAX_IMAGE_DIMENSION
                            or width * height > MAX_IMAGE_PIXELS
                        ):
                            administrative.add("image_dimension_limit")

                if object_type == "/Filespec":
                    if "/EF" not in keys:
                        administrative.add("external_file_specification")

                if object_type == "/Annot":
                    if subtype not in SAFE_ANNOTATIONS:
                        administrative.add("unsupported_annotation")

                annotations = obj.get("/Annots")

                if annotations is not None:
                    if not isinstance(annotations, pikepdf.Array):
                        administrative.add("invalid_annotation_collection")
                    else:
                        for annotation in annotations:
                            if not isinstance(annotation, pikepdf.Dictionary):
                                administrative.add("invalid_annotation")
                            elif str(annotation.get("/Subtype", "")) not in SAFE_ANNOTATIONS:
                                administrative.add("unsupported_annotation")

                action = str(obj.get("/S", ""))

                if action == "/GoTo" and "/D" not in keys:
                    administrative.add("invalid_internal_destination")

                if action in ALLOWED_ACTIONS and "/Next" in keys:
                    corrections.add("action_chain")

                if object_type == "/Action" and not action:
                    administrative.add("invalid_action_dictionary")

                if object_type == "/Annot" and "/A" in keys:
                    candidate = obj["/A"]

                    if (
                        not isinstance(candidate, pikepdf.Dictionary)
                        or "/S" not in candidate
                    ):
                        administrative.add("invalid_action_dictionary")


                if action == "/URI":
                    if not permitted_uri(
                        str(obj.get("/URI", ""))
                    ):
                        corrections.add("restricted_uri")

                known_prohibited = {
                    "/JavaScript", "/Launch", "/SubmitForm",
                    "/ImportData", "/GoToR", "/GoToE",
                    "/Rendition", "/Movie", "/Sound",
                    "/Hide", "/ResetForm", "/Named",
                    "/SetOCGState", "/Thread", "/Trans",
                }

                if action in known_prohibited:
                    corrections.add("prohibited_action")

                if (
                    str(obj.get("/Type", "")) == "/Action"
                    and action not in ALLOWED_ACTIONS
                ):
                    corrections.add("prohibited_action")

                for key in ("/A", "/Next"):
                    candidate = obj.get(key)

                    candidates = (
                        list(candidate)
                        if isinstance(candidate, pikepdf.Array)
                        else [candidate]
                    )

                    for item in candidates:
                        if isinstance(item, pikepdf.Dictionary):
                            subtype = str(item.get("/S", ""))

                            if subtype and subtype not in ALLOWED_ACTIONS:
                                corrections.add("prohibited_action")

                for key in ("/Type", "/Subtype"):
                    value = str(obj.get(key, ""))

                    if value in ADMIN_TYPES:
                        administrative.add(
                            "specialized_interactive_content"
                        )

                    if value in (
                        "/EmbeddedFile",
                        "/FileAttachment",
                    ):
                        corrections.add("embedded_file")

                for key in keys:
                    walk(obj[key], depth + 1)

            walk(pdf.trailer)

            for obj in pdf.objects:
                walk(obj)

    except pikepdf.PasswordError:
        return result(
            "blocked",
            reason="encrypted_pdf",
            **evidence,
        )

    except pikepdf.PdfError:
        return result(
            "blocked",
            reason="pdf_parse_failure",
            **evidence,
        )

    except ValueError:
        return result(
            "blocked",
            reason="inspection_limit_or_invalid_object",
            **evidence,
        )

    evidence["corrections"] = sorted(corrections)
    evidence["administrative"] = sorted(administrative)

    if administrative:
        return result(
            "administrative_review_required",
            **evidence,
        )

    if corrections:
        return result(
            "correction_required",
            **evidence,
        )

    return result("structural_pass", **evidence)

def main():
    if len(sys.argv) != 2:
        return 2

    try:
        report = inspect(sys.argv[1])
    except Exception:
        report = result(
            "blocked",
            reason="inspection_failure",
        )

    print(json.dumps(report, sort_keys=True))
    return 0

if __name__ == "__main__":
    sys.exit(main())
