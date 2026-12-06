import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import session from "express-session";
import { Wallet } from "ethers";
import { randomBytes } from "node:crypto";

import {
    createWalletIdentityService
} from "../../lib/services/wallet-identity.js";

import {
    createWalletAuthorization,
    requireTrustedOrigin
} from "../../lib/services/wallet-authorization.js";

import walletIdentityRouter
    from "../../routes/walletIdentityRoutes.js";

import {
    createWalletAuthentication
} from "../../../src/lib/wallet-auth-core.mjs";

const origin = "https://www.alexandriareview.org";

async function fixture(t) {
    const signer = Wallet.createRandom();
    const stranger = Wallet.createRandom();
    const wallet = signer.address.toLowerCase();

    const accounts = {
        author: {
            id: "14",
            wallet,
            orcidId: "0000-0001-2345-6789",
            active: true,
            emailVerified: true
        },
        reviewer: {
            id: "16",
            wallet,
            orcidId: "0000-0001-2345-6789",
            active: true,
            emailVerified: true
        }
    };

    const service = createWalletIdentityService({
        loadAccount: async (role, address) => {
            const account = accounts[role];

            return account?.wallet === address
                ? account
                : null;
        }
    });

    const authorization = createWalletAuthorization({
        service
    });

    const app = express();

    app.use(express.json());

    app.use(session({
        secret: randomBytes(32).toString("hex"),
        resave: false,
        saveUninitialized: false,
        cookie: {
            httpOnly: true,
            secure: false
        }
    }));

    app.use("/api", walletIdentityRouter(authorization));

    let mutations = 0;

    for (const role of ["author", "reviewer"]) {
        app.get(
            `/api/test/${role}`,
            authorization.requireIdentity(role, {
                walletFrom: req => req.query.wallet
            }),
            (req, res) => res.json({
                ok: true,
                identity: req.walletIdentity
            })
        );

        app.post(
            `/api/test/${role}`,
            requireTrustedOrigin,
            authorization.requireIdentity(role, {
                walletFrom: req => req.body.wallet
            }),
            (req, res) => {
                mutations++;

                res.json({
                    ok: true,
                    actorId: req.walletIdentity.id
                });
            }
        );

        app.get(
            `/api/${role}/contract-status`,
            authorization.requireIdentity(role),
            (req, res) => res.json({
                ok: true,
                contracts: [{
                    contract_id: "6",
                    actor_id: req.walletIdentity.id
                }]
            })
        );
    }

    const server = await new Promise(resolve => {
        const listener = app.listen(
            0,
            "127.0.0.1",
            () => resolve(listener)
        );
    });

    t.after(async () => {
        server.closeAllConnections();

        await new Promise(resolve =>
            server.close(resolve)
        );
    });

    const base = `http://127.0.0.1:${server.address().port}`;

    function client() {
        let cookie = "";

        async function request(path, options = {}) {
            const headers = {
                Origin: options.origin ?? origin
            };

            if (cookie) headers.Cookie = cookie;

            const init = {
                method: options.method || "GET",
                headers
            };

            if (options.body !== undefined) {
                headers["Content-Type"] = "application/json";
                init.body = JSON.stringify(options.body);
            }

            const response = await fetch(base + path, init);

            const received = response.headers.get("set-cookie");

            if (received) {
                cookie = received.split(";")[0];
            }

            return {
                ok: response.ok,
                status: response.status,
                json: await response.json()
            };
        }

        return {
            request,
            getCookie: () => cookie,
            setCookie: value => { cookie = value; }
        };
    }

    const browser = client();

    let signatures = 0;

    const auth = createWalletAuthentication({
        request: browser.request,

        getProvider: () => ({
            async request({ method, params }) {
                if (method === "eth_accounts") {
                    return [wallet];
                }

                if (method === "personal_sign") {
                    signatures++;

                    assert.equal(params[1], wallet);

                    const message = Buffer.from(
                        params[0].slice(2),
                        "hex"
                    );

                    return signer.signMessage(message);
                }

                throw new Error(
                    `Unexpected wallet operation: ${method}`
                );
            }
        })
    });

    return {
        signer,
        stranger,
        wallet,
        accounts,
        auth,
        browser,
        client,
        signatures: () => signatures,
        mutations: () => mutations
    };
}

test("Real frontend and backend author authentication", async t => {
    const f = await fixture(t);

    const result = await f.auth.ensureIdentity(
        "author", f.wallet
    );

    assert.equal(result.wallet, f.wallet);
    assert.equal(result.reused, false);
    assert.equal(f.signatures(), 1);
});

test("Real frontend and backend reviewer authentication", async t => {
    const f = await fixture(t);

    await f.auth.ensureIdentity("reviewer", f.wallet);

    const result = await f.browser.request(
        `/api/test/reviewer?wallet=${f.wallet}`
    );

    assert.equal(result.status, 200);
    assert.equal(result.json.identity.id, "16");
});

test("Authenticated session reused without another signature", async t => {
    const f = await fixture(t);

    await f.auth.ensureIdentity("author", f.wallet);

    const result = await f.auth.ensureIdentity(
        "author", f.wallet
    );

    assert.equal(result.reused, true);
    assert.equal(f.signatures(), 1);
});

test("Public wallet address cannot establish identity", async t => {
    const f = await fixture(t);

    const result = await f.browser.request(
        `/api/test/author?wallet=${f.wallet}`
    );

    assert.equal(result.status, 401);
});

test("Authenticated identity cannot be used for another wallet", async t => {
    const f = await fixture(t);

    await f.auth.ensureIdentity("author", f.wallet);

    const result = await f.browser.request(
        `/api/test/author?wallet=${f.stranger.address}`
    );

    assert.equal(result.status, 403);
});

test("Author session does not authorize reviewer operations", async t => {
    const f = await fixture(t);

    await f.auth.ensureIdentity("author", f.wallet);

    const result = await f.browser.request(
        `/api/test/reviewer?wallet=${f.wallet}`
    );

    assert.equal(result.status, 401);
});

test("Authenticated mutation uses verified actor identity", async t => {
    const f = await fixture(t);

    await f.auth.ensureIdentity("author", f.wallet);

    const result = await f.browser.request(
        "/api/test/author",
        {
            method: "POST",
            body: {
                wallet: f.wallet,
                actorId: "999"
            }
        }
    );

    assert.equal(result.status, 200);
    assert.equal(result.json.actorId, "14");
    assert.equal(f.mutations(), 1);
});

test("Untrusted origin cannot execute authenticated mutation", async t => {
    const f = await fixture(t);

    await f.auth.ensureIdentity("author", f.wallet);

    const result = await f.browser.request(
        "/api/test/author",
        {
            method: "POST",
            origin: "https://untrusted.example",
            body: { wallet: f.wallet }
        }
    );

    assert.equal(result.status, 403);
    assert.equal(f.mutations(), 0);
});

test("Wrong private key cannot authenticate registered wallet", async t => {
    const f = await fixture(t);

    const challenge = await f.browser.request(
        "/api/identity/author/challenge",
        {
            method: "POST",
            body: { wallet: f.wallet }
        }
    );

    assert.equal(challenge.status, 200);

    const signature = await f.stranger.signMessage(
        challenge.json.message
    );

    const result = await f.browser.request(
        "/api/identity/author/verify",
        {
            method: "POST",
            body: {
                wallet: f.wallet,
                signature
            }
        }
    );

    assert.equal(result.status, 403);
});

test("Challenge cannot be transferred to another browser session", async t => {
    const f = await fixture(t);

    const challenge = await f.browser.request(
        "/api/identity/author/challenge",
        {
            method: "POST",
            body: { wallet: f.wallet }
        }
    );

    assert.equal(challenge.status, 200);

    const signature = await f.signer.signMessage(
        challenge.json.message
    );

    const otherBrowser = f.client();

    const result = await otherBrowser.request(
        "/api/identity/author/verify",
        {
            method: "POST",
            body: {
                wallet: f.wallet,
                signature
            }
        }
    );

    assert.equal(result.status, 403);
});

test("Unverified email invalidates authenticated session", async t => {
    const f = await fixture(t);

    await f.auth.ensureIdentity("author", f.wallet);

    f.accounts.author.emailVerified = false;

    const result = await f.browser.request(
        `/api/test/author?wallet=${f.wallet}`
    );

    assert.equal(result.status, 403);
});

test("Changed ORCID association invalidates authenticated session", async t => {
    const f = await fixture(t);

    await f.auth.ensureIdentity("author", f.wallet);

    f.accounts.author.orcidId = "0000-0002-9876-5432";

    const result = await f.browser.request(
        `/api/test/author?wallet=${f.wallet}`
    );

    assert.equal(result.status, 403);
});

test("Logout prevents further protected requests", async t => {
    const f = await fixture(t);

    await f.auth.ensureIdentity("author", f.wallet);
    await f.auth.logout("author");

    const result = await f.browser.request(
        `/api/test/author?wallet=${f.wallet}`
    );

    assert.equal(result.status, 401);
});

test("Frontend retrieves authenticated contract status", async t => {
    const f = await fixture(t);

    const rows = await f.auth.contractStatus(
        "reviewer", f.wallet
    );

    assert.equal(rows.length, 1);
    assert.equal(rows[0].contract_id, "6");
    assert.equal(rows[0].actor_id, "16");
});

test("Unregistered wallet cannot authenticate existing account", async t => {
    const f = await fixture(t);

    const result = await f.browser.request(
        "/api/identity/author/challenge",
        {
            method: "POST",
            body: {
                wallet: f.stranger.address
            }
        }
    );

    assert.equal(result.status, 403);
});


test("Successful authentication regenerates session identifier", async t => {
    const f = await fixture(t);

    const challenge = await f.browser.request(
        "/api/identity/author/challenge",
        {
            method: "POST",
            body: { wallet: f.wallet }
        }
    );

    assert.equal(challenge.status, 200);

    const previousCookie = f.browser.getCookie();
    assert.ok(previousCookie);

    const signature = await f.signer.signMessage(
        challenge.json.message
    );

    const result = await f.browser.request(
        "/api/identity/author/verify",
        {
            method: "POST",
            body: {
                wallet: f.wallet,
                signature
            }
        }
    );

    assert.equal(result.status, 200);
    assert.notEqual(
        f.browser.getCookie(),
        previousCookie
    );

    const staleBrowser = f.client();
    staleBrowser.setCookie(previousCookie);

    const stale = await staleBrowser.request(
        `/api/test/author?wallet=${f.wallet}`
    );

    assert.equal(stale.status, 401);

    const current = await f.browser.request(
        `/api/test/author?wallet=${f.wallet}`
    );

    assert.equal(current.status, 200);
});

test("Logout invalidates an outstanding signed challenge", async t => {
    const f = await fixture(t);

    const challenge = await f.browser.request(
        "/api/identity/author/challenge",
        {
            method: "POST",
            body: { wallet: f.wallet }
        }
    );

    assert.equal(challenge.status, 200);

    const signature = await f.signer.signMessage(
        challenge.json.message
    );

    const previousCookie = f.browser.getCookie();

    const logout = await f.browser.request(
        "/api/identity/author/logout",
        { method: "POST" }
    );

    assert.equal(logout.status, 200);

    f.browser.setCookie(previousCookie);

    const result = await f.browser.request(
        "/api/identity/author/verify",
        {
            method: "POST",
            body: {
                wallet: f.wallet,
                signature
            }
        }
    );

    assert.equal(result.status, 403);
});

test("Old authenticated cookie cannot be reused after logout", async t => {
    const f = await fixture(t);

    await f.auth.ensureIdentity("author", f.wallet);

    const previousCookie = f.browser.getCookie();

    await f.auth.logout("author");

    const staleBrowser = f.client();
    staleBrowser.setCookie(previousCookie);

    const result = await staleBrowser.request(
        `/api/test/author?wallet=${f.wallet}`
    );

    assert.equal(result.status, 401);
});

test("Changing authenticated role retires the previous session", async t => {
    const f = await fixture(t);

    await f.auth.ensureIdentity("author", f.wallet);

    const previousCookie = f.browser.getCookie();

    await f.auth.ensureIdentity("reviewer", f.wallet);

    assert.notEqual(
        f.browser.getCookie(),
        previousCookie
    );

    const author = await f.browser.request(
        `/api/test/author?wallet=${f.wallet}`
    );

    const reviewer = await f.browser.request(
        `/api/test/reviewer?wallet=${f.wallet}`
    );

    assert.equal(author.status, 401);
    assert.equal(reviewer.status, 200);
});

