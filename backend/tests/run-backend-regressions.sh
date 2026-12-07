#!/bin/bash
set -e
set -o pipefail
umask 077

cd "$(dirname "$0")/.."

if [ "$(id -u)" -ne 0 ]; then
    echo "Root execution required for protected PDF tests"
    exit 1
fi

STAGE=$(mktemp -d /tmp/ar-regression.XXXXXX)
export AR_SECURITY_TEST_STAGE="$STAGE"

echo "Regression workspace: $STAGE"

cleanup() {
    rc=$?
    trap - EXIT

    if [ "$rc" -eq 0 ]; then
        rm -rf -- "$STAGE"
    else
        echo "Failed test workspace retained: $STAGE"
    fi

    exit "$rc"
}

trap cleanup EXIT

echo "=== GENERATE SCIENTIFIC PDF ==="

node tests/publication/pdf-scientific-fixture.cjs \
    "$STAGE/clean.pdf"

echo "=== GENERATE CORRECTABLE SYNTHETIC PDF ==="

/usr/bin/python3 - "$STAGE" <<'PY'
import pathlib
import sys
import pikepdf

stage = pathlib.Path(sys.argv[1])

with pikepdf.open(stage / "clean.pdf") as pdf:
    pdf.Root["/OpenAction"] = pikepdf.Array([
        pdf.pages[0].obj,
        pikepdf.Name("/Fit")
    ])
    pdf.save(stage / "corrected.pdf")

print("PASS: Synthetic document-open action added")
PY

echo "=== GENERATE GENUINE CLEARANCE EVIDENCE ==="

node tests/publication/generate-security-evidence.mjs \
    "$STAGE"

echo "=== SECURITY CLEARANCE REGRESSION ==="

node tests/publication/security-clearance.mjs \
    "$STAGE"

echo "=== SECURITY GATEWAY REGRESSION ==="

node tests/publication/security-gateway.mjs \
    "$STAGE"

echo "=== INTEGRATED SECURITY GATEWAY REGRESSION ==="

node tests/publication/security-gateway-integration.mjs \
    "$STAGE"

echo "=== COMPLETE BACKEND REGRESSION ==="

if ! node --test > "$STAGE/backend-tests.log" 2>&1
then
    grep -n -A 30 -B 10 '^not ok ' \
        "$STAGE/backend-tests.log" || true

    tail -n 12 "$STAGE/backend-tests.log"
    exit 1
fi

tail -n 12 "$STAGE/backend-tests.log"

echo "ALL BACKEND REGRESSIONS PASSED"
