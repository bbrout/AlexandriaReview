import importlib.util
import pathlib
import sys
import time

path = pathlib.Path(sys.argv[1])

spec = importlib.util.spec_from_file_location(
    "bounded_process", path
)

module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

checks = 0


def check(condition, description):
    global checks

    if not condition:
        raise RuntimeError("FAIL: " + description)

    checks += 1
    print("PASS:", description, flush=True)


def command(code):
    return [
        "/usr/bin/python3",
        "-I",
        "-c",
        code,
    ]


def run(code, **options):
    return module.run_bounded(
        command(code),
        **options,
    )


def reject(code, expected, **options):
    started = time.monotonic()

    try:
        run(code, **options)
    except module.ProcessFailure as error:
        check(
            error.code == expected,
            "Rejected: " + expected,
        )

        check(
            time.monotonic() - started < 8,
            expected + ": prompt failure",
        )
    else:
        raise RuntimeError(
            "Unexpected acceptance: " + expected
        )


result = run(
    "import sys;"
    "sys.stdout.write('valid evidence');"
    "sys.stderr.write('diagnostic')"
)

check(
    result["stdout"] == b"valid evidence",
    "Exact stdout retained",
)

check(
    result["stderr"] == b"diagnostic",
    "Exact stderr retained",
)

check(
    result["returncode"] == 0,
    "Successful exit retained",
)

result = run("pass")

check(
    result["stdout"] == b"",
    "Empty stdout supported",
)

check(
    result["stderr"] == b"",
    "Empty stderr supported",
)

result = run(
    "import os; os.write(1, b'x' * 4096)",
    stdout_limit=4096,
)

check(
    len(result["stdout"]) == 4096,
    "Exact stdout limit accepted",
)

result = run(
    "import os; os.write(2, b'x' * 4096)",
    stderr_limit=4096,
)

check(
    len(result["stderr"]) == 4096,
    "Exact stderr limit accepted",
)

reject(
    "import os; os.write(1, b'x' * 4097)",
    "stdout_limit_exceeded",
    stdout_limit=4096,
)

reject(
    "import os; os.write(2, b'x' * 4097)",
    "stderr_limit_exceeded",
    stderr_limit=4096,
)

reject(
    "import os\n"
    "while True:\n"
    "    os.write(1, b'x' * 65536)\n",
    "stdout_limit_exceeded",
    stdout_limit=8192,
)

reject(
    "import os\n"
    "while True:\n"
    "    os.write(2, b'x' * 65536)\n",
    "stderr_limit_exceeded",
    stderr_limit=8192,
)

result = run(
    "import os\n"
    "for i in range(32):\n"
    "    os.write(1, b'a' * 4096)\n"
    "    os.write(2, b'b' * 1024)\n",
    stdout_limit=131072,
    stderr_limit=32768,
)

check(
    result["stdout"] == b"a" * 131072,
    "Concurrent stdout drained without deadlock",
)

check(
    result["stderr"] == b"b" * 32768,
    "Concurrent stderr drained without deadlock",
)

reject(
    "import time; time.sleep(30)",
    "process_timeout",
    timeout=1,
)

reject(
    "import os,time;"
    "os.close(1);os.close(2);time.sleep(30)",
    "process_timeout",
    timeout=1,
)

reject(
    "import os,time\n"
    "if os.fork() == 0:\n"
    "    time.sleep(30)\n"
    "else:\n"
    "    os._exit(0)\n",
    "process_timeout",
    timeout=1,
)

reject(
    "import sys;sys.exit(7)",
    "process_exit_failed",
)

reject(
    "import os,signal;"
    "os.kill(os.getpid(),signal.SIGKILL)",
    "process_exit_failed",
)

reject(
    "import sys;"
    "print('apparently valid evidence');"
    "sys.exit(1)",
    "process_exit_failed",
)

result = run(
    "import sys;"
    "print(len(sys.stdin.buffer.read()))"
)

check(
    result["stdout"].strip() == b"0",
    "Worker stdin is closed",
)

result = run(
    "import os;"
    "print(os.environ.get('HOME'));"
    "print(os.environ.get('PATH'))"
)

check(
    result["stdout"].splitlines() == [
        b"/nonexistent",
        b"/usr/bin:/bin",
    ],
    "Controlled subprocess environment",
)

for options in [
    {"stdout_limit": 0},
    {"stdout_limit": 1048577},
    {"stderr_limit": 65537},
    {"stderr_limit": -1},
    {"timeout": 0},
    {"timeout": 61},
    {"timeout": True},
    {"timeout": 1.5},
]:
    reject(
        "pass",
        "invalid_process_limit",
        **options,
    )

for invalid in [
    [],
    ["python3"],
    ["/usr/bin/python3", ""],
    ["/usr/bin/python3", chr(0)],
]:
    try:
        module.run_bounded(invalid)
    except module.ProcessFailure as error:
        check(
            error.code == "invalid_command",
            "Invalid command rejected",
        )
    else:
        raise RuntimeError(
            "Invalid command accepted"
        )

try:
    module.run_bounded(
        ["/nonexistent/ar-regression-executable"]
    )
except module.ProcessFailure as error:
    check(
        error.code == "process_start_failed",
        "Missing executable rejected",
    )
else:
    raise RuntimeError(
        "Missing executable accepted"
    )

result = run("print('recovered')")

check(
    result["stdout"].strip() == b"recovered",
    "Controller remains operational after failures",
)

print("Total bounded process checks passed:", checks)
print("BOUNDED PROCESS REGRESSION PASSED")
