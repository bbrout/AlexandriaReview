import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
    PROPOSAL_DECISION_PATHS,
    proposalConfirmation,
    requireProposalConfirmation
} from "../../lib/services/proposal-confirmation.js";

function response() {
    return {
        statusCode: 200,
        headers: {},
        body: "",
        set(headers) {
            Object.assign(this.headers, headers);
            return this;
        },
        status(code) {
            this.statusCode = code;
            return this;
        },
        type() {
            return this;
        },
        send(body) {
            this.body = body;
            return this;
        }
    };
}

const source = readFileSync(
    new URL("../../routes/proposalsRoutes.js", import.meta.url),
    "utf8"
);

for (const path of PROPOSAL_DECISION_PATHS) {
    test(`${path}: GET displays confirmation without mutation`, () => {
        const res = response();

        proposalConfirmation(path)(
            { query: { token: "test-token" } },
            res
        );

        assert.equal(res.statusCode, 200);
        assert.ok(res.body.includes('method="post"'));
        assert.ok(res.body.includes("No decision has been recorded"));
        assert.ok(res.body.includes(`action="/api/proposals${path}"`));
        assert.ok(res.body.includes('value="test-token"'));
        assert.equal(res.headers["Cache-Control"], "no-store");
        assert.equal(res.headers["Referrer-Policy"], "no-referrer");

        assert.ok(source.includes(
            `router.get("${path}", proposalConfirmation("${path}"));`
        ));
    });

    test(`${path}: POST requires confirmation middleware`, () => {
        const start = source.indexOf(`router.post("${path}",`);
        assert.ok(start >= 0);

        const section = source.slice(start, start + 350);

        assert.ok(section.includes("express.urlencoded"));
        assert.ok(section.includes("requireProposalConfirmation"));
    });
}

function request({
    method = "POST",
    origin = "https://ar-api.alexandriareview.org",
    token = "test-token",
    confirmed = "yes"
} = {}) {
    return {
        method,
        get: name => name === "origin" ? origin : undefined,
        body: { token, confirmed }
    };
}

test("Valid confirmed same-origin POST proceeds", () => {
    const res = response();
    let calls = 0;

    requireProposalConfirmation(
        request(),
        res,
        () => calls++
    );

    assert.equal(calls, 1);
});

for (const [name, options, expected] of [
    ["GET", { method: "GET" }, 405],
    ["Foreign origin", { origin: "https://example.org" }, 403],
    ["Missing origin", { origin: "" }, 403],
    ["Missing confirmation", { confirmed: "" }, 400],
    ["Missing token", { token: "" }, 400],
    ["Oversized token", { token: "x".repeat(257) }, 400],
    ["Array token", { token: ["x", "y"] }, 400],
    ["Control character", { token: "abc\nxyz" }, 400]
]) {
    test(`${name} cannot authorize a decision`, () => {
        const res = response();
        let calls = 0;

        requireProposalConfirmation(
            request(options),
            res,
            () => calls++
        );

        assert.equal(calls, 0);
        assert.equal(res.statusCode, expected);
    });
}

test("Confirmation page escapes token HTML", () => {
    const res = response();

    proposalConfirmation("/reviewer/accept")(
        { query: { token: '"><script>alert(1)</script>' } },
        res
    );

    assert.ok(!res.body.includes("<script>"));
    assert.ok(res.body.includes("&lt;script&gt;"));
});

test("Confirmation page rejects missing token", () => {
    const res = response();

    proposalConfirmation("/reviewer/accept")(
        { query: {} },
        res
    );

    assert.equal(res.statusCode, 400);
});

test("Unknown decision route rejected", () => {
    assert.throws(
        () => proposalConfirmation("/unknown")
    );
});

for (const handler of [
    "handleReviewerDecision",
    "handleJournalDecision",
    "handleAuthorReviewerAuthorDecision",
    "handleAuthorReviewerReviewerDecision"
]) {
    test(`${handler} consumes confirmed body token`, () => {
        const start = source.indexOf(`async function ${handler}(`);
        assert.ok(start >= 0);

        const section = source.slice(start, start + 500);

        assert.ok(section.includes(
            'String(req.body.token || "").trim()'
        ));

        assert.ok(!section.includes("req.query.token"));
    });
}
