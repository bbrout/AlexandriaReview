import importlib.util
import json
import pathlib
import sys

path = pathlib.Path(sys.argv[1])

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


def reject(data, expected):
    try:
        controller.decode_evidence(data)

    except controller.ControllerFailure as error:
        check(
            error.code == expected,
            "Rejected: " + expected,
        )

    else:
        raise RuntimeError(
            "Unexpected acceptance: " + expected
        )


def encode(value):
    return json.dumps(value).encode("utf-8")


def nested(depth):
    return (
        b'{"value":'
        + b"[" * (depth - 1)
        + b"0"
        + b"]" * (depth - 1)
        + b"}"
    )


for depth in [1, 2, 8, 15, 16]:
    report = controller.decode_evidence(
        nested(depth)
    )

    check(
        isinstance(report, dict),
        f"Accepted nesting depth {depth}",
    )

for depth in [17, 32, 100, 1000, 2000]:
    reject(
        nested(depth),
        "invalid_worker_json",
    )

for value in [
    "[" * 100,
    "{" * 100,
    "]}" * 100,
    '"' * 100,
    chr(92) * 100,
    chr(92) + '"' + "[{]}",
    "ordinary scientific text",
    "E = mc²",
]:
    report = controller.decode_evidence(
        encode({"value": value})
    )

    check(
        report["value"] == value,
        "Quoted content preserved",
    )

check(
    controller.decode_evidence(
        encode({"value": "x" * 4096})
    )["value"] == "x" * 4096,
    "Exact string limit accepted",
)

reject(
    encode({"value": "x" * 4097}),
    "json_string_limit",
)

reject(
    encode({"x" * 4097: 1}),
    "json_string_limit",
)

check(
    controller.decode_evidence(
        b'{"value":12345678901234567890}'
    )["value"] == 12345678901234567890,
    "Exact integer digit limit accepted",
)

reject(
    b'{"value":123456789012345678901}',
    "json_integer_limit",
)

reject(
    b'{"value":-123456789012345678901}',
    "json_integer_limit",
)

for value in [
    b"1.0",
    b"0.5",
    b"1e3",
    b"1e999",
    b"-1e999",
]:
    reject(
        b'{"value":' + value + b"}",
        "unsupported_json_number",
    )

for value in [
    chr(0xD800),
    chr(0xDFFF),
]:
    reject(
        encode({"value": value}),
        "invalid_json_unicode",
    )

    reject(
        encode({value: 1}),
        "invalid_json_unicode",
    )

reject(
    encode({"value": [0] * 21000}),
    "json_complexity_limit",
)

for data in [
    b'{"value":[}',
    b'{"value":{]}',
    b'{"value":[0}',
    b'{"value":"unterminated}',
]:
    reject(
        data,
        "invalid_worker_json",
    )

report = controller.decode_evidence(
    encode({
        "status": "structural_pass",
        "pages": 17,
        "bytes": 178500,
        "sha256": "a" * 64,
        "corrections": [],
        "administrative": [],
        "antivirus": "deferred",
    })
)

check(
    report["pages"] == 17,
    "Ordinary security evidence accepted",
)

print("Total JSON complexity checks passed:", checks)
print("JSON COMPLEXITY REGRESSION PASSED")
