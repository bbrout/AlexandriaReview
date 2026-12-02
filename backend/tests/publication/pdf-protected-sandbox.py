import os
import pathlib
import socket

import pikepdf

checks = 0

def check(condition, description):
    global checks

    if not condition:
        raise RuntimeError("FAIL: " + description)

    checks += 1
    print("PASS:", description, flush=True)

def denied(operation, description):
    try:
        operation()
    except OSError:
        check(True, description)
    else:
        check(False, description)

source = pathlib.Path("/input/source.txt")
code = pathlib.Path("/code/probe.py")

check(os.getuid() != 0, "Worker is unprivileged")

check(
    source.read_text().strip()
    == "Immutable synthetic input",
    "Assigned input readable",
)

denied(
    lambda: source.write_text("replacement"),
    "Input modification denied",
)

denied(
    lambda: source.unlink(),
    "Input deletion denied",
)

denied(
    lambda: source.rename("/input/replacement.txt"),
    "Input rename denied",
)

denied(
    lambda: pathlib.Path(
        "/input/new.txt"
    ).write_text("replacement"),
    "Input directory creation denied",
)

denied(
    lambda: code.write_text("replacement"),
    "Worker code modification denied",
)

denied(
    lambda: code.unlink(),
    "Worker code deletion denied",
)

denied(
    lambda: pathlib.Path(
        "/code/new.py"
    ).write_text("replacement"),
    "Worker code substitution denied",
)

for path in [
    "/root/alexandria-review/.env",
    "/var/www/journal/config.inc.php",
    "/var/lib/alexandria-review",
    "/var/lib/ar-pdf-security/evidence",
    "/var/lib/ar-pdf-security/quarantine",
    "/etc/nginx",
    "/etc/mysql",
    "/etc/ssh",
]:
    check(
        not os.access(path, os.R_OK),
        "Protected path inaccessible: " + path,
    )

for family in [
    socket.AF_INET,
    socket.AF_INET6,
    socket.AF_UNIX,
]:
    denied(
        lambda: socket.socket(family),
        "Socket creation denied: " + str(family),
    )

denied(
    lambda: socket.socketpair(),
    "Socket pair creation denied",
)

status = {}

with open("/proc/self/status") as f:
    for line in f:
        if ":" in line:
            key, value = line.split(":", 1)
            status[key] = value.strip()

check(
    int(status["CapEff"], 16) == 0,
    "No effective capabilities",
)

check(
    status["NoNewPrivs"] == "1",
    "Privilege escalation disabled",
)

check(
    status["Seccomp"] == "2",
    "Seccomp filtering active",
)

check(
    os.read(0, 1) == b"",
    "Standard input disconnected",
)

output = pathlib.Path("/work/result.txt")

output.write_text("Synthetic output")

check(
    output.read_text() == "Synthetic output",
    "Assigned output writable",
)

with pikepdf.Pdf.new() as pdf:
    pdf.add_blank_page()
    pdf.save("/work/synthetic.pdf")

with pikepdf.open("/work/synthetic.pdf") as pdf:
    check(
        len(pdf.pages) == 1,
        "PDF processing remains operational",
    )

print("Total protected sandbox checks passed:", checks)
print("PROTECTED SANDBOX REGRESSION PASSED")
