import test from "node:test";
import assert from "node:assert/strict";

import {
    createWalletAuthentication
} from "../../src/lib/wallet-auth-core.mjs";

const wallet = "0x" + "a".repeat(40);
const other = "0x" + "b".repeat(40);

function fixture({
    role = "author",
    existing = false,
    changed = false,
    verifyWallet = wallet
} = {}) {
    const calls = [];
    let account = wallet;
    let signatures = 0;

    const auth = createWalletAuthentication({
        purpose: "registration",

        getProvider: () => ({
            async request({ method }) {
                if (method === "eth_accounts") {
                    return [account];
                }

                if (method === "personal_sign") {
                    signatures++;

                    if (changed) {
                        account = other;
                    }

                    return "0x" + "ab".repeat(65);
                }

                throw new Error("Unexpected provider request");
            }
        }),

        async request(path, options) {
            calls.push({ path, options });

            if (path.endsWith("/status")) {
                return existing
                    ? {
                        ok: true,
                        status: 200,
                        json: { ok: true, role, wallet }
                    }
                    : {
                        ok: false,
                        status: 401,
                        json: { ok: false }
                    };
            }

            if (path.endsWith("/challenge")) {
                return {
                    ok: true,
                    status: 200,
                    json: {
                        ok: true,
                        wallet,
                        message: "Registration wallet possession"
                    }
                };
            }

            if (path.endsWith("/verify")) {
                return {
                    ok: true,
                    status: 200,
                    json: {
                        ok: true,
                        role,
                        wallet: verifyWallet
                    }
                };
            }

            throw new Error("Unexpected API request");
        }
    });

    return {
        auth,
        calls,
        signatures: () => signatures
    };
}

test("Author registration uses registration endpoints", async () => {
    const f = fixture();

    await f.auth.ensureIdentity("author", wallet);

    assert.deepEqual(
        f.calls.map(c => c.path),
        [
            "/api/registration/author/status",
            "/api/registration/author/challenge",
            "/api/registration/author/verify"
        ]
    );

    assert.equal(f.signatures(), 1);
});

test("Reviewer registration uses registration endpoints", async () => {
    const f = fixture({ role: "reviewer" });

    await f.auth.ensureIdentity("reviewer", wallet);

    assert.ok(
        f.calls.every(c =>
            c.path.startsWith("/api/registration/reviewer/")
        )
    );
});

test("Existing registration possession avoids another signature", async () => {
    const f = fixture({ existing: true });

    const result = await f.auth.ensureIdentity("author", wallet);

    assert.equal(result.reused, true);
    assert.equal(f.signatures(), 0);
    assert.equal(f.calls.length, 1);
});

test("Registration possession cannot retrieve contracts", async () => {
    const f = fixture();

    await assert.rejects(
        f.auth.contractStatus("author", wallet),
        error =>
            error.code === "full_account_authentication_required"
    );

    assert.equal(f.calls.length, 0);
});

test("Wallet change during signing prevents verification", async () => {
    const f = fixture({ changed: true });

    await assert.rejects(
        f.auth.ensureIdentity("author", wallet),
        error => error.code === "connected_wallet_changed"
    );

    assert.ok(
        !f.calls.some(c => c.path.endsWith("/verify"))
    );
});

test("Registration verification rejects mismatched wallet", async () => {
    const f = fixture({ verifyWallet: other });

    await assert.rejects(
        f.auth.ensureIdentity("author", wallet),
        error => error.code === "wallet_authentication_failed"
    );
});

test("Unknown authentication purpose rejected", () => {
    assert.throws(
        () => createWalletAuthentication({
            request: async () => {},
            getProvider: () => {},
            purpose: "administrator"
        }),
        /Invalid authentication purpose/
    );
});
