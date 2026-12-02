#!/bin/bash

set -e
set -o pipefail

if [ "$(id -u)" -ne 0 ]; then
    echo "Root execution required" >&2
    exit 1
fi

cd "$(dirname "$0")/../.."

SECURITY="$PWD/lib/publication/security"
BASE=/var/lib/ar-pdf-security
LAUNCHER="$SECURITY/run-protected-sandbox.sh"

INSPECTION_JOB=""

for TEST in \
    pdf-inspection-regression.py \
    pdf-sanitization-regression.py \
    pdf-fidelity-regression.py
do
    NAME="${TEST%.py}"

    JOB=$(mktemp -d "$BASE/jobs/$NAME.XXXXXX")

    install -d -o root -g root -m 0755 \
        "$JOB/input" \
        "$JOB/code"

    install -d \
        -o ar-pdf-security \
        -g ar-pdf-security \
        -m 0700 \
        "$JOB/output"

    install -m 0444 \
        "$SECURITY/inspect-pdf.py" \
        "$SECURITY/sanitize-pdf.py" \
        "$SECURITY/verify-fidelity.py" \
        "tests/publication/$TEST" \
        "$JOB/code/"

    echo
    if [ "$TEST" = pdf-sanitization-regression.py ]; then
        test -n "$INSPECTION_JOB"

        /usr/bin/python3 \
            tests/publication/stage-pdf-fixtures.py \
            "$INSPECTION_JOB/output" \
            "$JOB/input"
    fi

    echo "=== Execute $TEST ==="
    echo "Workspace: $JOB"

    "$LAUNCHER" \
        "$JOB" \
        /usr/bin/python3 -I \
        "/code/$TEST"

    test "$(systemctl show \
        ar-pdf-security-worker.service \
        --property=ActiveState \
        --value)" = inactive

    echo "PASS: Worker terminated after $TEST"

    if [ "$TEST" = pdf-inspection-regression.py ]; then
        INSPECTION_JOB="$JOB"
    fi

done

echo
echo "ALL CORE PDF REGRESSION SUITES PASSED"
