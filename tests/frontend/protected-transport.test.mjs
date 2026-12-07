import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
    createProtectedTransport,
    normalizeOperationalWallet
} from "../../src/lib/protected-transport.mjs";

const A = "0x" + "a".repeat(40);
const B = "0x" + "b".repeat(40);

function fixture() {
    let stored = A;
    let accounts = [A];
    let authFailure = false;
    let onAuthenticate = null;

    const calls = [];

    const transport = createProtectedTransport({
        getStoredWallet: () => stored,

        getProvider: () => ({
            async request({ method }) {
                assert.equal(method, "eth_accounts");
                calls.push("accounts");
                return accounts;
            }
        }),

        async authenticate(role, wallet) {
            calls.push([role, wallet]);

            if (onAuthenticate) {
                await onAuthenticate();
            }

            if (authFailure) {
                throw new Error("authentication_failed");
            }
        }
    });

    return {
        transport,
        calls,
        setStored: value => stored = value,
        setAccounts: value => accounts = value,
        failAuthentication: () => authFailure = true,
        onAuthenticate: callback => onAuthenticate = callback
    };
}

test("Operational wallet normalization", () => {
    assert.equal(
        normalizeOperationalWallet(A.toUpperCase()),
        A
    );
});

test("Invalid operational wallet rejected", () => {
    assert.throws(
        () => normalizeOperationalWallet("invalid")
    );
});

test("Author page authenticates before use", async () => {
    const f = fixture();

    const context = f.transport.activate("author", A);

    await f.transport.authorize(context);

    assert.deepEqual(f.calls, [
        "accounts",
        ["author", A],
        "accounts"
    ]);
});

test("Reviewer page authenticates before use", async () => {
    const f = fixture();

    const context = f.transport.activate("reviewer", A);

    await f.transport.authorize(context);

    assert.deepEqual(f.calls, [
        "accounts",
        ["reviewer", A],
        "accounts"
    ]);
});

test("Protected author request requires operational context", async () => {
    const f = fixture();

    await assert.rejects(
        f.transport.beforeRequest("/api/author/terms/" + A),
        /operational session/
    );

    assert.equal(f.calls.length, 0);
});

test("Protected reviewer request requires operational context", async () => {
    const f = fixture();

    await assert.rejects(
        f.transport.beforeRequest("/api/reviewer/market/view"),
        /operational session/
    );
});

test("Author context cannot authorize reviewer operation", async () => {
    const f = fixture();

    f.transport.activate("author", A);

    await assert.rejects(
        f.transport.beforeRequest("/api/reviewer/terms/1"),
        /operational session/
    );
});

test("Reviewer context cannot authorize author operation", async () => {
    const f = fixture();

    f.transport.activate("reviewer", A);

    await assert.rejects(
        f.transport.beforeRequest("/api/author/terms/" + A),
        /operational session/
    );
});

test("Protected request renews authentication before transport", async () => {
    const f = fixture();

    f.transport.activate("author", A);

    await f.transport.beforeRequest(
        "/api/author/escrow/deposit-record"
    );

    assert.deepEqual(f.calls, [
        "accounts",
        ["author", A],
        "accounts"
    ]);
});

test("Changed connected wallet blocks protected request", async () => {
    const f = fixture();

    f.transport.activate("author", A);
    f.setAccounts([B]);

    await assert.rejects(
        f.transport.beforeRequest("/api/author/submissions/upload"),
        /wallet changed/
    );

    assert.deepEqual(f.calls, ["accounts"]);
});

test("Disconnected wallet blocks protected request", async () => {
    const f = fixture();

    f.transport.activate("reviewer", A);
    f.setAccounts([]);

    await assert.rejects(
        f.transport.beforeRequest("/api/reviewer/market/bid"),
        /disconnected/
    );
});

test("Changed stored wallet blocks protected request", async () => {
    const f = fixture();

    f.transport.activate("author", A);
    f.setStored(B);

    await assert.rejects(
        f.transport.beforeRequest("/api/author/terms/" + A),
        /Stored wallet changed/
    );

    assert.equal(f.calls.length, 0);
});

test("Wallet change during authentication blocks operation", async () => {
    const f = fixture();

    f.transport.activate("author", A);

    f.onAuthenticate(() => {
        f.setAccounts([B]);
    });

    await assert.rejects(
        f.transport.beforeRequest("/api/author/terms/" + A),
        /wallet changed/
    );
});

test("Invalidation during authentication blocks operation", async () => {
    const f = fixture();

    const context = f.transport.activate("reviewer", A);

    f.onAuthenticate(() => {
        f.transport.invalidate(context);
    });

    await assert.rejects(
        f.transport.beforeRequest("/api/reviewer/market/bid"),
        /session changed/
    );
});

test("Failed authentication is not automatically repeated", async () => {
    const f = fixture();

    f.transport.activate("author", A);
    f.failAuthentication();

    await assert.rejects(
        f.transport.beforeRequest("/api/author/escrow/withdraw"),
        /authentication_failed/
    );

    assert.deepEqual(f.calls, [
        "accounts",
        ["author", A]
    ]);
});

test("Obsolete context cannot invalidate replacement context", async () => {
    const f = fixture();

    const first = f.transport.activate("author", A);
    const second = f.transport.activate("author", A);

    f.transport.invalidate(first);

    await f.transport.authorize(second);
});

test("Invalidated context cannot authorize operations", async () => {
    const f = fixture();

    const context = f.transport.activate("author", A);

    f.transport.invalidate(context);

    await assert.rejects(
        f.transport.authorize(context),
        /session changed/
    );
});

test("Library, journal and public requests remain independent", async () => {
    const f = fixture();

    for (const path of [
        "/api/library/login",
        "/api/journals",
        "/api/dewey/classes",
        "/api/check-author/" + A,
        "/api/check-reviewer/" + A,
        "/api/health"
    ]) {
        await f.transport.beforeRequest(path);
    }

    assert.equal(f.calls.length, 0);
});

test("Registration endpoints remain independent", async () => {
    const f = fixture();

    for (const path of [
        "/api/author/orcid/login",
        "/api/author/orcid/exchange",
        "/api/author/email/request-verification",
        "/api/author/register",
        "/api/reviewer/orcid/login",
        "/api/reviewer/orcid/exchange",
        "/api/reviewer/email/request-verification",
        "/api/registration/author/challenge",
        "/api/registration/reviewer/verify"
    ]) {
        await f.transport.beforeRequest(path);
    }

    assert.equal(f.calls.length, 0);
});

test("All nineteen operational pages are protected", () => {
    const app = readFileSync(
        new URL("../../src/App.jsx", import.meta.url),
        "utf8"
    );

    assert.equal(
        app.split("<ProtectedWalletPage ").length - 1,
        19
    );
});

test("Registration and landing routes remain outside full identity gate", () => {
    const app = readFileSync(
        new URL("../../src/App.jsx", import.meta.url),
        "utf8"
    );

    for (const page of [
        "AuthorLandingPage",
        "AuthorOrcidCallback",
        "ReviewerLandingPage",
        "ReviewerRegistrationPage",
        "ReviewerOrcidCallback"
    ]) {
        assert.ok(
            app.includes(`element={<${page} />}`)
        );
    }
});

test("Wallet authentication uses raw nonrecursive transport", () => {
    const source = readFileSync(
        new URL("../../src/lib/wallet-auth.js", import.meta.url),
        "utf8"
    );

    assert.equal(
        source.split("request: rawApiJson,").length - 1,
        2
    );
});

test("All three shared operational transports authorize before sending", () => {
    const source = readFileSync(
        new URL("../../src/lib/api.js", import.meta.url),
        "utf8"
    );

    assert.equal(
        source.split(
            "await authorizeOperationalRequest(path);"
        ).length - 1,
        3
    );
});
