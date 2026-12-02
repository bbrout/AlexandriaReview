import pathlib
import sys

text = pathlib.Path(sys.argv[1]).read_text(
    encoding="utf-8"
)

# Ignore layout whitespace, but preserve all
# mathematical characters and Unicode distinctions.
normalized = "".join(text.split())

expected = [
    "E = mc²",
    "∇ · E = ρ / ε₀",
    "∫ f(x) dx",
    "α + β = γ",
    "λ = 21 cm",
    "Σ xᵢ²",
    "√(a² + b²)",
    "Δν = 1420 MHz",
    "Unicode: café, Ångström, μ, Ω, ±, ≤, ≥, ∞",
    "Reference frequency: 1420 MHz",
    "v = c Δν / ν₀",
]

checks = 0

for expression in expected:
    candidate = "".join(expression.split())

    if candidate not in normalized:
        raise RuntimeError(
            "FAIL: Missing or altered expression: "
            + expression
        )

    checks += 1
    print("PASS: Complete expression:", expression)

for symbol, count in [
    ("²", 4),
    ("₀", 2),
    ("ᵢ", 1),
]:
    actual = text.count(symbol)

    if actual != count:
        raise RuntimeError(
            f"FAIL: {symbol}: expected {count}, "
            f"observed {actual}"
        )

    checks += 1

    print(
        "PASS: Exact symbol count:",
        symbol,
        actual
    )

if "\ufffd" in text or "\x00" in text:
    raise RuntimeError(
        "FAIL: Replacement or null character detected"
    )

checks += 1

print("PASS: No replacement or null characters")
print("Mathematical text checks passed:", checks)
