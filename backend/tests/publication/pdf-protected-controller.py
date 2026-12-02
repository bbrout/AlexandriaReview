import importlib.util
import json
import pathlib
import sys

path = pathlib.Path(sys.argv[1])
job = sys.argv[2]

spec = importlib.util.spec_from_file_location(
    "controller", path
)

controller = importlib.util.module_from_spec(spec)
spec.loader.exec_module(controller)

checks = 0


def check(condition, description):
    global checks

    if not condition:
        raise RuntimeError("FAIL: " + description)

    checks += 1
    print("PASS:", description, flush=True)


def reject(function, expected):
    try:
        function()

    except controller.ControllerFailure as error:
        check(
            error.code == expected,
            "Rejected: " + expected,
        )

    else:
        raise RuntimeError(
            "Unexpected acceptance: " + expected
        )


check(
    controller.decode_evidence(
        b'{"status":"structural_pass"}'
    ) == {"status": "structural_pass"},
    "Valid JSON decoded",
)

check(
    controller.decode_evidence(
        b'{"nested":{"value":1}}'
    ) == {"nested": {"value": 1}},
    "Nested evidence decoded",
)

for data in [
    b"",
    b"x" * 1048577,
]:
    reject(
        lambda data=data:
            controller.decode_evidence(data),
        "invalid_evidence_size",
    )

for data in [
    b"null",
    b"[]",
    b"42",
    b'"text"',
    b"true",
]:
    reject(
        lambda data=data:
            controller.decode_evidence(data),
        "invalid_evidence_object",
    )

for data in [
    b'{"status":',
    b'{}{}',
    b'{} trailing data',
    bytes([255]),
    b'{"value":' + b"[" * 2000
        + b"0" + b"]" * 2000 + b"}",
]:
    reject(
        lambda data=data:
            controller.decode_evidence(data),
        "invalid_worker_json",
    )

for data in [
    b'{"status":"blocked","status":"pass"}',
    b'{"nested":{"value":1,"value":2}}',
]:
    reject(
        lambda data=data:
            controller.decode_evidence(data),
        "duplicate_evidence_key",
    )

for data in [
    b'{"value":NaN}',
    b'{"value":Infinity}',
    b'{"value":-Infinity}',
]:
    reject(
        lambda data=data:
            controller.decode_evidence(data),
        "invalid_json_constant",
    )

for operation in [
    "shell",
    "python",
    "qpdf",
    "inspect; echo invalid",
    "",
    None,
    [],
]:
    reject(
        lambda operation=operation:
            controller.execute(job, operation),
        "unsupported_operation",
    )

for invalid in [
    "/tmp/test",
    job + "/../",
    job + "/output",
    job + "/",
    "/var/lib/ar-pdf-security/jobs/nonexistent.test",
    "",
    None,
]:
    reject(
        lambda invalid=invalid:
            controller.execute(invalid, "inspect"),
        "invalid_job_directory",
    )

report = controller.execute(job, "inspect")

check(
    report["operation"] == "inspect",
    "Restricted inspection operation executed",
)

check(
    report["worker_report"]["status"] ==
    "structural_pass",
    "Protected worker returned clean classification",
)

check(
    report["worker_report"]["policy_version"] ==
    "ar-pdf-structural-v2",
    "Expected structural policy returned",
)

check(
    report["worker_report"]["antivirus"] ==
    "deferred",
    "Antivirus status preserved",
)

check(
    report["evidence_validated"] is True,
    "Structural evidence independently validated",
)

check(
    report["publication_authorized"] is False,
    "No premature publication authorization",
)

check(
    report["diagnostic_bytes"] <= 65536,
    "Diagnostic output bounded",
)

print(
    "Total protected controller checks passed:",
    checks,
)

print("PROTECTED CONTROLLER REGRESSION PASSED")
