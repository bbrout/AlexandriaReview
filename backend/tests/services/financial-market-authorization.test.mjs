import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path =>
    readFileSync(new URL(path, import.meta.url), "utf8");

const escrow = read("../../routes/authorEscrowRoutes.js");
const market = read("../../routes/authorMarketRoutes.js");
const server = read("../../server.js");
const reviewer = read("../../routes/reviewerRoutes.js");

const cases = [
    [escrow, "get", "/api/author/escrow/summary/:wallet", "params"],
    [escrow, "get", "/api/author/escrow/transactions/:wallet", "params"],
    [escrow, "post", "/api/author/escrow/deposit-record", "body"],
    [escrow, "post", "/api/author/escrow/withdraw", "body"],
    [market, "get", "/reviewer-market/bid", "query"],
    [market, "post", "/reviewer-market/bid", "body"],
    [market, "put", "/reviewer-market/bid", "body"],
    [market, "delete", "/reviewer-market/bid", "query"],
    [market, "get", "/reviewer-market/view", "query"],
    [market, "get", "/market/eligible-journals", "query"],
    [market, "get", "/market/engagement", "query"],
    [market, "get", "/market/journal-selection", "query"],
    [market, "post", "/market/journal-selection", "body"]
];

for (const [source, method, path, location] of cases) {
    test(`${method.toUpperCase()} ${path} requires identity`, () => {
        const marker = `router.${method}("${path}",`;
        const start = source.indexOf(marker);

        assert.ok(start >= 0);

        const end = source.indexOf(
            "async (req, res) => {",
            start
        );

        assert.ok(end > start);

        const guard = source.slice(start, end);

        assert.ok(
            guard.includes('requireIdentity("author"')
        );

        assert.ok(
            guard.includes(`walletFrom: req => req.${location}`)
        );

        if (method !== "get") {
            assert.ok(guard.includes("requireTrustedOrigin"));

            assert.ok(
                guard.indexOf("requireTrustedOrigin") <
                guard.indexOf("requireIdentity")
            );
        }
    });
}

test("Escrow router receives initialized wallet authorization", () => {
    const init = server.indexOf(
        "const walletAuthorization ="
    );

    const mount = server.indexOf(
        "app.use(authorEscrowRoutes(db, { walletAuthorization }));"
    );

    assert.ok(init >= 0);
    assert.ok(mount > init);
});

test("Author market router receives wallet authorization", () => {
    assert.ok(
        server.includes(
            "authorMarketRouter(db, { sendMail, BASE_URL, walletAuthorization })"
        )
    );
});

test("Reviewer guards no longer trust legacy session IDs", () => {
    assert.doesNotMatch(
        reviewer,
        /req\.session\??\.(reviewerId|reviewer_id)\b/
    );

    assert.ok(
        reviewer.includes(
            "req.reviewerId = req.walletIdentity.id"
        )
    );
});

test("Reviewer profile requires matching authenticated wallet", () => {
    const start = reviewer.indexOf(
        'router.get("/reviewer/profile/:wallet",'
    );

    assert.ok(start >= 0);

    const end = reviewer.indexOf(
        "async (req, res) => {",
        start
    );

    const guard = reviewer.slice(start, end);

    assert.ok(
        guard.includes('requireIdentity("reviewer"')
    );

    assert.ok(
        guard.includes("walletFrom: req => req.params.wallet")
    );
});
