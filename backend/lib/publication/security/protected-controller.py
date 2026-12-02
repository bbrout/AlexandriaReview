import importlib.util
import json
import os
import pathlib
import re
import sys

VERSION = "ar-protected-controller-v2"

DIRECTORY = pathlib.Path(__file__).resolve().parent

LAUNCHER = DIRECTORY / "run-protected-sandbox.sh"

BASE = pathlib.Path("/var/lib/ar-pdf-security/jobs")

spec = importlib.util.spec_from_file_location(
    "bounded_process",
    DIRECTORY / "bounded-process.py",
)

bounded = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bounded)

validator_spec = importlib.util.spec_from_file_location(
    "validate_evidence",
    DIRECTORY / "validate-evidence.py",
)

validator = importlib.util.module_from_spec(
    validator_spec
)

validator_spec.loader.exec_module(validator)



OPERATIONS = {
    "inspect": (
        "/usr/bin/python3",
        "-I",
        "/code/inspect-pdf.py",
        "/input/original.pdf",
    ),
    "sanitize": (
        "/usr/bin/python3",
        "-I",
        "/code/sanitize-pdf.py",
        "/input/original.pdf",
        "/work/corrected.pdf",
    ),
    "fidelity": (
        "/usr/bin/python3",
        "-I",
        "/code/verify-fidelity.py",
        "/input/original.pdf",
        "/input/corrected.pdf",
    ),
}


class ControllerFailure(RuntimeError):
    def __init__(self, code):
        self.code = code
        super().__init__(code)


def unique_object(pairs):
    result = {}

    for key, value in pairs:
        if key in result:
            raise ControllerFailure(
                "duplicate_evidence_key"
            )

        result[key] = value

    return result


def reject_constant(value):
    raise ControllerFailure(
        "invalid_json_constant"
    )



MAX_JSON_DEPTH = 16
MAX_JSON_DELIMITERS = 20000
MAX_JSON_NODES = 20000
MAX_JSON_STRING = 4096
MAX_JSON_INTEGER_DIGITS = 20


def check_json_structure(text):
    stack = []
    quoted = False
    escaped = False
    delimiters = 0

    for character in text:
        if quoted:
            if escaped:
                escaped = False
            elif character == chr(92):
                escaped = True
            elif character == '"':
                quoted = False

            continue

        if character == '"':
            quoted = True

        elif character in "[{":
            stack.append(character)
            delimiters += 1

            if len(stack) > MAX_JSON_DEPTH:
                raise ControllerFailure(
                    "invalid_worker_json"
                )

        elif character in "]}":
            delimiters += 1

            expected = "[" if character == "]" else "{"

            if not stack or stack.pop() != expected:
                raise ControllerFailure(
                    "invalid_worker_json"
                )

        elif character in ",:":
            delimiters += 1

        if delimiters > MAX_JSON_DELIMITERS:
            raise ControllerFailure(
                "json_complexity_limit"
            )

    if quoted or escaped or stack:
        raise ControllerFailure(
            "invalid_worker_json"
        )


def parse_integer(value):
    if len(value.lstrip("-")) > MAX_JSON_INTEGER_DIGITS:
        raise ControllerFailure(
            "json_integer_limit"
        )

    return int(value)


def reject_float(value):
    raise ControllerFailure(
        "unsupported_json_number"
    )


def check_decoded_complexity(report):
    pending = [report]
    nodes = 0

    while pending:
        value = pending.pop()
        nodes += 1

        if nodes > MAX_JSON_NODES:
            raise ControllerFailure(
                "json_complexity_limit"
            )

        if isinstance(value, dict):
            for key, item in value.items():
                pending.append(key)
                pending.append(item)

        elif isinstance(value, list):
            pending.extend(value)

        elif isinstance(value, str):
            if len(value) > MAX_JSON_STRING:
                raise ControllerFailure(
                    "json_string_limit"
                )

            if any(
                0xD800 <= ord(character) <= 0xDFFF
                for character in value
            ):
                raise ControllerFailure(
                    "invalid_json_unicode"
                )


def decode_evidence(data):
    if (
        not isinstance(data, bytes)
        or not 0 < len(data) <= bounded.MAX_STDOUT
    ):
        raise ControllerFailure(
            "invalid_evidence_size"
        )

    try:
        text = data.decode("utf-8", errors="strict")

        check_json_structure(text)

        report = json.loads(
            text,
            object_pairs_hook=unique_object,
            parse_constant=reject_constant,
            parse_int=parse_integer,
            parse_float=reject_float,
        )

        check_decoded_complexity(report)

    except ControllerFailure:
        raise

    except (
        UnicodeError,
        ValueError,
        RecursionError,
    ) as error:
        raise ControllerFailure(
            "invalid_worker_json"
        ) from error

    if not isinstance(report, dict):
        raise ControllerFailure(
            "invalid_evidence_object"
        )

    return report


def validate_job(job):
    if not isinstance(job, str):
        raise ControllerFailure(
            "invalid_job_directory"
        )

    if not re.fullmatch(
        r"/var/lib/ar-pdf-security/jobs/"
        r"[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+",
        job,
    ):
        raise ControllerFailure(
            "invalid_job_directory"
        )

    path = pathlib.Path(job)

    try:
        canonical = path.resolve(strict=True)
    except OSError as error:
        raise ControllerFailure(
            "invalid_job_directory"
        ) from error

    if canonical != path or path.parent != BASE:
        raise ControllerFailure(
            "invalid_job_directory"
        )

    return path



def protected_input_identity(job, filename):
    import stat

    if filename not in (
        "original.pdf",
        "corrected.pdf",
    ):
        raise ControllerFailure(
            "unsupported_input_filename"
        )

    directories = [
        BASE.parent,
        BASE,
        job,
        job / "input",
    ]

    for directory in directories:
        try:
            info = directory.lstat()

            expected_mode = (
                0o755
                if directory == job / "input"
                else 0o700
            )

            if (
                not stat.S_ISDIR(info.st_mode)
                or info.st_uid != 0
                or info.st_gid != 0
                or stat.S_IMODE(info.st_mode)
                    != expected_mode
                or directory.resolve(strict=True)
                    != directory
            ):
                raise ControllerFailure(
                    "invalid_protected_input_directory"
                )

        except OSError as error:
            raise ControllerFailure(
                "invalid_protected_input_directory"
            ) from error

    try:
        return validator.snapshot(
            job / "input" / filename
        )

    except validator.EvidenceFailure as error:
        raise ControllerFailure(
            error.code
        ) from error


def input_identities(job, operation):
    identities = {
        "original": protected_input_identity(
            job, "original.pdf"
        ),
    }

    if operation == "fidelity":
        identities["derivative"] = (
            protected_input_identity(
                job, "corrected.pdf"
            )
        )

    return identities


def validate_worker_report(
    operation,
    report,
    identities,
):
    status = report.get("status")

    # Negative worker outcomes are never treated
    # as validated positive evidence.
    if status in (
        "blocked",
        "fidelity_mismatch",
    ):
        return {
            "classification": "blocked",
            "evidence_validated": False,
            "publication_authorized": False,
        }

    try:
        if operation == "inspect":
            return validator.validate_structural(
                report,
                identities["original"],
            )

        if operation == "fidelity":
            return validator.validate_fidelity(
                report,
                identities["original"],
                identities["derivative"],
            )

        if operation == "sanitize":
            # Sanitization evidence is not accepted
            # until the derivative has been recovered
            # into trusted storage.
            return {
                "classification":
                    "sanitization_pending_validation",
                "evidence_validated": False,
                "publication_authorized": False,
            }

    except validator.EvidenceFailure as error:
        raise ControllerFailure(
            error.code
        ) from error

    raise ControllerFailure(
        "unsupported_operation"
    )


def execute(job, operation):
    if os.geteuid() != 0:
        raise ControllerFailure(
            "trusted_controller_required"
        )

    if (
        not isinstance(operation, str)
        or operation not in OPERATIONS
    ):
        raise ControllerFailure(
            "unsupported_operation"
        )

    path = validate_job(job)

    before = input_identities(
        path, operation
    )


    command = [
        str(LAUNCHER),
        str(path),
        *OPERATIONS[operation],
    ]

    try:
        completed = bounded.run_bounded(
            command,
            stdout_limit=1024 * 1024,
            stderr_limit=64 * 1024,
            timeout=40,
        )

    except bounded.ProcessFailure as error:
        # Never stop the shared systemd unit here.
        # It may belong to a different controller.
        # Existing launcher admission checks prevent
        # replacement while an abandoned unit exists.
        raise ControllerFailure(
            error.code
        ) from error

    report = decode_evidence(
        completed["stdout"]
    )

    after = input_identities(
        path, operation
    )

    if before != after:
        raise ControllerFailure(
            "protected_input_changed"
        )

    validation = validate_worker_report(
        operation,
        report,
        before,
    )

    return {
        "controller_version": VERSION,
        "operation": operation,
        "worker_report": report,
        "input_identities": before,
        "validation": validation,
        "evidence_validated":
            validation["evidence_validated"],
        "publication_authorized": False,
        "diagnostic_bytes": len(
            completed["stderr"]
        ),
    }


def main():
    if len(sys.argv) != 3:
        print(
            json.dumps({
                "status": "blocked",
                "reason": "invalid_controller_arguments",
                "publication_authorized": False,
            })
        )
        return 2

    try:
        report = execute(
            sys.argv[1],
            sys.argv[2],
        )

    except ControllerFailure as error:
        print(
            json.dumps({
                "status": "blocked",
                "reason": error.code,
                "publication_authorized": False,
            })
        )
        return 1

    print(json.dumps(report, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
