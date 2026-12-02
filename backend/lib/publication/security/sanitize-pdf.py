#!/usr/bin/python3

import importlib.util
import json
import os
import pathlib
import sys

import pikepdf

spec = importlib.util.spec_from_file_location(
    "ar_pdf_inspector",
    pathlib.Path(__file__).with_name("inspect-pdf.py"),
)

inspector = importlib.util.module_from_spec(spec)
spec.loader.exec_module(inspector)

SANITIZER_VERSION = "ar-pdf-sanitizer-v2"

def result(status, **fields):
    return {
        "status": status,
        "sanitizer_version": SANITIZER_VERSION,
        "policy_version": inspector.POLICY_VERSION,
        "antivirus": "deferred",
        **fields,
    }

def prohibited_action(obj):
    if not isinstance(obj, pikepdf.Dictionary):
        return True

    action = str(obj.get("/S", ""))

    if action not in inspector.ALLOWED_ACTIONS:
        return True

    if action == "/URI":
        return not inspector.permitted_uri(
            str(obj.get("/URI", ""))
        )

    return False

def sanitize(source, destination):
    source = pathlib.Path(source)
    destination = pathlib.Path(destination)

    if os.path.lexists(destination):
        return result(
            "blocked",
            reason="destination_already_exists",
        )

    original = inspector.inspect(str(source))

    if original["status"] == "structural_pass":
        return result(
            "unchanged",
            original=original,
            reviewer_approval_required=False,
        )

    if original["status"] != "correction_required":
        return result(
            "blocked",
            reason="original_not_eligible_for_correction",
            original=original,
        )

    visited = set()
    visits = 0
    removed = {}

    def record(category):
        removed[category] = removed.get(category, 0) + 1

    def walk(obj, depth=0):
        nonlocal visits

        visits += 1

        if (
            visits > inspector.MAX_VISITS
            or depth > inspector.MAX_DEPTH
        ):
            raise ValueError("sanitization_traversal_limit")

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

        for key, category in inspector.CORRECTION_KEYS.items():
            if key in obj:
                del obj[key]
                record(category)

        if "/A" in obj:
            action = obj["/A"]

            # Only alter recognized action dictionaries.
            # Other uses of /A may carry scientific or
            # accessibility information.
            if isinstance(action, pikepdf.Dictionary):
                if "/S" in action:
                    if prohibited_action(action):
                        del obj["/A"]
                        record("prohibited_action")

        if "/Next" in obj:
            subtype = str(obj.get("/S", ""))

            if subtype in inspector.ALLOWED_ACTIONS:
                del obj["/Next"]
                record("action_chain")

        annotations = obj.get("/Annots")

        if isinstance(annotations, pikepdf.Array):
            retained = pikepdf.Array()

            for annotation in annotations:
                if (
                    isinstance(annotation, pikepdf.Dictionary)
                    and str(
                        annotation.get("/Subtype", "")
                    ) == "/FileAttachment"
                ):
                    record("embedded_file_annotation")
                else:
                    retained.append(annotation)

            obj["/Annots"] = retained

        for key in list(obj.keys()):
            walk(obj[key], depth + 1)

    try:
        with pikepdf.open(
            source,
            attempt_recovery=False,
        ) as pdf:

            walk(pdf.trailer)

            if not removed:
                return result(
                    "blocked",
                    reason="no_supported_correction",
                    original=original,
                )

            # Exclusive creation prevents overwriting
            # an existing original or derivative.
            with destination.open("xb") as output:
                pdf.save(
                    output,
                    object_stream_mode=(
                        pikepdf.ObjectStreamMode.disable
                    ),
                )

                output.flush()
                os.fsync(output.fileno())

        corrected = inspector.inspect(str(destination))
        original_after = inspector.inspect(str(source))

        if original_after != original:
            return result(
                "blocked",
                reason="original_changed_during_processing",
                original=original,
            )

        if corrected["status"] != "structural_pass":
            return result(
                "blocked",
                reason="derivative_failed_reinspection",
                original=original,
                derivative=corrected,
            )

        if corrected["pages"] != original["pages"]:
            return result(
                "blocked",
                reason="page_count_changed",
                original=original,
                derivative=corrected,
            )

        if corrected["sha256"] == original["sha256"]:
            return result(
                "blocked",
                reason="correction_did_not_change_bytes",
                original=original,
            )

        return result(
            "corrected_pending_fidelity",
            original=original,
            derivative=corrected,
            removed=removed,
            reviewer_approval_required=True,
            fidelity_verified=False,
        )

    except Exception:
        return result(
            "blocked",
            reason="sanitization_failure",
            original=original,
        )

def main():
    if len(sys.argv) != 3:
        return 2

    try:
        report = sanitize(sys.argv[1], sys.argv[2])
    except Exception:
        report = result(
            "blocked",
            reason="sanitization_failure",
        )

    print(json.dumps(report, sort_keys=True))
    return 0

if __name__ == "__main__":
    sys.exit(main())
