import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(
    new URL(path, import.meta.url), "utf8"
);

const author = read("../../routes/authorTermsRoutes.js");
const reviewer = read("../../routes/reviewerRoutes.js");
const server = read("../../server.js");
const funding = read(
    "../../../src/pages/author/AuthorFundingPage.jsx"
);

test("Author terms require authenticated wallet ownership", () => {
    assert.match(
        author,
        /requireIdentity\(\s*"author",\s*\{\s*walletFrom: req => req.params.wallet/
    );
});

test("Author terms read requires identity", () => {
    assert.ok(author.includes(
        'router.get("/api/author/terms/:wallet", requireAuthor,'
    ));
});

test("Author terms write requires origin and identity", () => {
    assert.ok(author.includes(
        'router.post("/api/author/terms/:wallet", requireTrustedOrigin, requireAuthor,'
    ));
});

test("Both author terms handlers verify database identity", () => {
    assert.equal(
        author.split(
            "String(author.id) !== String(req.walletIdentity.id)"
        ).length - 1,
        2
    );
});

test("Author terms router receives authorization dependency", () => {
    const init = server.indexOf(
        "const walletAuthorization = createWalletAuthorization"
    );

    const mount = server.indexOf(
        "app.use(authorTermsRoutes(db, { walletAuthorization }));"
    );

    assert.ok(init >= 0 && mount > init);
    assert.ok(!server.includes("app.use(authorTermsRoutes(db));"));
});

test("Reviewer terms read requires authenticated reviewer", () => {
    assert.ok(reviewer.includes(
        'router.get("/reviewer/terms/:reviewerId", requireReviewer,'
    ));
});

test("Reviewer terms read rejects mismatched reviewer ID", () => {
    const start = reviewer.indexOf(
        'router.get("/reviewer/terms/:reviewerId"'
    );

    const end = reviewer.indexOf(
        'router.post("/reviewer/terms"', start
    );

    assert.ok(start >= 0 && end > start);

    assert.ok(reviewer.slice(start, end).includes(
        "String(reviewerId) !== String(req.walletIdentity.id)"
    ));
});

test("Reviewer terms write retains authorization", () => {
    assert.ok(reviewer.includes(
        'router.post("/reviewer/terms", requireReviewer,'
    ));
});

test("Funding page authenticates before loading account", () => {
    assert.match(
        funding,
        /await ensureWalletIdentity\("author", w\);\s*const dbOrcid = await checkAuthor\(w\)/
    );
});

test("Funding wallet readiness includes authenticated identity", () => {
    assert.match(
        funding,
        /await ensureWalletIdentity\("author", from\);\s*return from;/
    );
});

test("Funding terms retrieval authenticates author", () => {
    assert.match(
        funding,
        /const loadTerms = async \(\) => \{\s*await ensureWalletIdentity\("author", wallet\)/
    );
});

test("Deposit recording renews authentication after preserving evidence", () => {
    const start = funding.indexOf(
        "localStorage.setItem(pendingDepositKey, receipt.hash)"
    );

    const end = funding.indexOf(
        'const recordResp = await api("/api/author/escrow/deposit-record"'
    );

    assert.ok(start >= 0 && end > start);

    assert.ok(funding.slice(start, end).includes(
        'await ensureWalletIdentity("author", from);'
    ));
});

test("Withdrawal recording renews authentication after preserving evidence", () => {
    const start = funding.indexOf(
        "localStorage.setItem(pendingWithdrawalKey, receipt.hash)"
    );

    const end = funding.indexOf(
        'const recordResp = await api("/api/author/escrow/withdraw"'
    );

    assert.ok(start >= 0 && end > start);

    assert.ok(funding.slice(start, end).includes(
        'await ensureWalletIdentity("author", from);'
    ));
});
