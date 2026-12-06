import test from "node:test";
import assert from "node:assert/strict";

import {
    createWalletAuthentication
} from "../../src/lib/wallet-auth-core.mjs";

const wallet = "0x" + "12".repeat(20);
const other = "0x" + "34".repeat(20);
const signature = "0x" + "ab".repeat(65);

function fixture() {
    const calls = [];
    const walletCalls = [];

    const state = {
        connected: wallet,
        authenticated: null,
        rejectSignature: false,
        statusFailure: null,
        challengeFailure: null,
        verifyFailure: null,
        changeAfterSignature: false
    };

    const provider = {
        async request(args) {
            walletCalls.push(args);

            if (args.method === "eth_accounts") {
                return state.connected
                    ? [state.connected]
                    : [];
            }

            if (args.method === "personal_sign") {
                if (state.rejectSignature) {
                    throw new Error("Signature rejected");
                }

                if (state.changeAfterSignature) {
                    state.connected = other;
                }

                return signature;
            }

            throw new Error("Unexpected wallet method");
        }
    };

    const auth = createWalletAuthentication({
        getProvider: () => provider,

        async request(path, options) {
            calls.push({ path, options });

            const role = path.includes("/author/")
                ? "author"
                : "reviewer";

            if (path.endsWith("/contract-status")) {
                return {
                    ok: true,
                    status: 200,
                    json: {
                        ok: true,
                        contracts: [{ contract_id: "6" }]
                    }
                };
            }

            if (path.endsWith("/status")) {
                if (state.statusFailure) {
                    return {
                        ok: false,
                        status: state.statusFailure
                    };
                }

                if (state.authenticated) {
                    return {
                        ok: true,
                        status: 200,
                        json: {
                            ok: true,
                            ...state.authenticated
                        }
                    };
                }

                return { ok: false, status: 401 };
            }

            if (path.endsWith("/challenge")) {
                if (state.challengeFailure) {
                    return {
                        ok: false,
                        status: 403,
                        json: {
                            error: state.challengeFailure
                        }
                    };
                }

                return {
                    ok: true,
                    status: 200,
                    json: {
                        ok: true,
                        wallet: options.body.wallet,
                        message: "Alexandria Review — Test"
                    }
                };
            }

            if (path.endsWith("/verify")) {
                if (state.verifyFailure) {
                    return {
                        ok: false,
                        status: 403,
                        json: {
                            error: state.verifyFailure
                        }
                    };
                }

                state.authenticated = {
                    role,
                    wallet: options.body.wallet
                };

                return {
                    ok: true,
                    status: 200,
                    json: {
                        ok: true,
                        ...state.authenticated
                    }
                };
            }

            if (path.endsWith("/logout")) {
                state.authenticated = null;

                return {
                    ok: true,
                    status: 200,
                    json: { ok: true }
                };
            }

            throw new Error("Unexpected API request");
        }
    });

    return { auth, state, calls, walletCalls };
}

test("Existing reviewer wallet authenticates", async () => {
    const f = fixture();

    const result = await f.auth.ensureIdentity(
        "reviewer", wallet
    );

    assert.equal(result.reused, false);
    assert.equal(result.wallet, wallet);
    assert.equal(f.calls.length, 3);
});

test("Existing author wallet authenticates", async () => {
    const f = fixture();

    const result = await f.auth.ensureIdentity(
        "author", wallet
    );

    assert.equal(result.role, "author");
    assert.match(f.calls[0].path, /identity\/author/);
});

test("Authenticated session requires no further signature", async () => {
    const f = fixture();

    await f.auth.ensureIdentity("author", wallet);

    const result = await f.auth.ensureIdentity(
        "author", wallet
    );

    assert.equal(result.reused, true);

    assert.equal(
        f.walletCalls.filter(
            call => call.method === "personal_sign"
        ).length,
        1
    );
});

test("Concurrent requests share one signature challenge", async () => {
    const f = fixture();

    await Promise.all([
        f.auth.ensureIdentity("author", wallet),
        f.auth.ensureIdentity("author", wallet),
        f.auth.ensureIdentity("author", wallet)
    ]);

    assert.equal(
        f.calls.filter(
            call => call.path.endsWith("/challenge")
        ).length,
        1
    );
});

test("Signature message preserves UTF-8 text", async () => {
    const f = fixture();

    await f.auth.ensureIdentity("author", wallet);

    const sign = f.walletCalls.find(
        call => call.method === "personal_sign"
    );

    assert.equal(
        Buffer.from(
            sign.params[0].slice(2), "hex"
        ).toString("utf8"),
        "Alexandria Review — Test"
    );

    assert.equal(sign.params[1], wallet);
});

test("Authentication performs no blockchain transactions", async () => {
    const f = fixture();

    await f.auth.ensureIdentity("author", wallet);

    assert.ok(
        f.walletCalls.every(call =>
            ["eth_accounts", "personal_sign"]
                .includes(call.method)
        )
    );
});

test("Disconnected wallet rejected", async () => {
    const f = fixture();
    f.state.connected = null;

    await assert.rejects(
        f.auth.ensureIdentity("author", wallet),
        { code: "wallet_not_connected" }
    );

    assert.equal(f.calls.length, 0);
});

test("Different connected wallet rejected", async () => {
    const f = fixture();
    f.state.connected = other;

    await assert.rejects(
        f.auth.ensureIdentity("author", wallet),
        { code: "connected_wallet_changed" }
    );
});

test("Wallet change during signing prevents verification", async () => {
    const f = fixture();
    f.state.changeAfterSignature = true;

    await assert.rejects(
        f.auth.ensureIdentity("author", wallet),
        { code: "connected_wallet_changed" }
    );

    assert.equal(
        f.calls.some(call =>
            call.path.endsWith("/verify")
        ),
        false
    );
});

test("Rejected signature does not submit verification", async () => {
    const f = fixture();
    f.state.rejectSignature = true;

    await assert.rejects(
        f.auth.ensureIdentity("author", wallet),
        /Signature rejected/
    );

    assert.equal(f.calls.length, 2);
});

test("Rejected signature permits a later explicit retry", async () => {
    const f = fixture();
    f.state.rejectSignature = true;

    await assert.rejects(
        f.auth.ensureIdentity("author", wallet)
    );

    f.state.rejectSignature = false;

    const result = await f.auth.ensureIdentity(
        "author", wallet
    );

    assert.equal(result.reused, false);
});

test("Unavailable server does not trigger wallet signing", async () => {
    const f = fixture();
    f.state.statusFailure = 503;

    await assert.rejects(
        f.auth.ensureIdentity("author", wallet),
        { code: "identity_service_unavailable" }
    );

    assert.equal(f.calls.length, 1);
});

test("Unverified account does not trigger wallet signing", async () => {
    const f = fixture();
    f.state.challengeFailure = "identity_not_verified";

    await assert.rejects(
        f.auth.ensureIdentity("author", wallet),
        { code: "identity_not_verified" }
    );

    assert.equal(
        f.walletCalls.some(
            call => call.method === "personal_sign"
        ),
        false
    );
});

test("Failed server verification is reported", async () => {
    const f = fixture();
    f.state.verifyFailure = "wallet_verification_failed";

    await assert.rejects(
        f.auth.ensureIdentity("author", wallet),
        { code: "wallet_verification_failed" }
    );
});

test("Expired session requires renewed authentication", async () => {
    const f = fixture();

    await f.auth.ensureIdentity("author", wallet);

    f.state.authenticated = null;

    await f.auth.ensureIdentity("author", wallet);

    assert.equal(
        f.walletCalls.filter(
            call => call.method === "personal_sign"
        ).length,
        2
    );
});

test("Different role requires its own authentication", async () => {
    const f = fixture();

    await f.auth.ensureIdentity("author", wallet);

    const result = await f.auth.ensureIdentity(
        "reviewer", wallet
    );

    assert.equal(result.reused, false);
    assert.equal(result.role, "reviewer");
});

test("Logout clears authenticated session", async () => {
    const f = fixture();

    await f.auth.ensureIdentity("author", wallet);
    await f.auth.logout("author");

    assert.equal(f.state.authenticated, null);
});

test("Contract status uses authenticated role endpoint", async () => {
    const f = fixture();

    const rows = await f.auth.contractStatus(
        "reviewer", wallet
    );

    assert.equal(rows[0].contract_id, "6");

    assert.equal(
        f.calls.at(-1).path,
        "/api/reviewer/contract-status"
    );
});

test("Invalid identity role rejected", () => {
    const f = fixture();

    assert.throws(
        () => f.auth.ensureIdentity("admin", wallet),
        { code: "invalid_identity_role" }
    );
});

test("Invalid wallet rejected", () => {
    const f = fixture();

    assert.throws(
        () => f.auth.ensureIdentity("author", "invalid"),
        { code: "invalid_wallet" }
    );
});
