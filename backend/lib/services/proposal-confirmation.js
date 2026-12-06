export const PROPOSAL_DECISION_PATHS = Object.freeze([
    "/reviewer/accept",
    "/reviewer/reject",
    "/journal/accept",
    "/journal/reject",
    "/author-reviewer/author/accept",
    "/author-reviewer/author/reject",
    "/author-reviewer/reviewer/accept",
    "/author-reviewer/reviewer/reject"
]);

function validToken(token) {
    return (
        typeof token === "string" &&
        token.length > 0 &&
        token.length <= 256 &&
        token === token.trim() &&
        !/[\x00-\x1f\x7f]/.test(token)
    );
}

function escapeHtml(value) {
    return String(value)
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#39;");
}

function securityHeaders(res) {
    res.set({
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Content-Security-Policy":
            "default-src 'none'; " +
            "style-src 'unsafe-inline'; " +
            "form-action 'self'; " +
            "frame-ancestors 'none'; base-uri 'none'"
    });
}

export function proposalConfirmation(path) {
    if (!PROPOSAL_DECISION_PATHS.includes(path)) {
        throw new Error("Unknown proposal decision path");
    }

    const accepting = path.endsWith("/accept");
    const action = accepting ? "Accept" : "Reject";

    return (req, res) => {
        securityHeaders(res);

        const token = req.query.token;

        if (!validToken(token)) {
            return res.status(400).send(
                "Missing or invalid proposal token."
            );
        }

        return res.type("html").send(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Alexandria Review - Confirm decision</title>
<style>
body {
    font-family: system-ui, sans-serif;
    max-width: 620px;
    margin: 60px auto;
    padding: 24px;
    line-height: 1.6;
    color: #202020;
}
button {
    font: inherit;
    padding: 12px 24px;
    cursor: pointer;
}
</style>
</head>
<body>
<h1>Alexandria Review</h1>
<h2>Confirm proposal decision</h2>
<p>You have selected to ${action.toLowerCase()} this proposal.</p>
<p>No decision has been recorded yet.</p>
<p>To proceed, confirm your decision below.
Otherwise, close this page.</p>
<form method="post" action="/api/proposals${path}">
<input type="hidden" name="token"
 value="${escapeHtml(token)}">
<input type="hidden" name="confirmed" value="yes">
<button type="submit">Confirm ${action.toLowerCase()}</button>
</form>
</body>
</html>`);
    };
}

export function requireProposalConfirmation(req, res, next) {
    securityHeaders(res);

    if (req.method !== "POST") {
        return res.status(405).send("POST required.");
    }

    if (
        req.get("origin") !==
        "https://ar-api.alexandriareview.org"
    ) {
        return res.status(403).send("Untrusted request origin.");
    }

    if (
        req.body?.confirmed !== "yes" ||
        !validToken(req.body?.token)
    ) {
        return res.status(400).send(
            "Explicit proposal confirmation required."
        );
    }

    return next();
}
