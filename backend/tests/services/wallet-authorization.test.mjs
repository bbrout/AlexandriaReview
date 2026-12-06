import test from "node:test";
import assert from "node:assert/strict";
import { Wallet } from "ethers";

import {
    createWalletAccountLoader
} from "../../lib/services/wallet-account-loader.js";

import {
    createWalletAuthorization,
    requireTrustedOrigin
} from "../../lib/services/wallet-authorization.js";

import walletIdentityRouter
    from "../../routes/walletIdentityRoutes.js";

const signer = Wallet.createRandom();
const wallet = signer.address.toLowerCase();

function accountRow(overrides = {}) {
    return {
        id: 17,
        wallet,
        orcid_id: "0000-0002-1825-0097",
        email_verified: 1,
        account_active: 1,
        ...overrides
    };
}

function database(rows = [accountRow()]) {
    const calls = [];

    return {
        calls,
        async execute(sql, params) {
            calls.push({ sql, params });
            return [rows];
        }
    };
}

function response() {
    return {
        statusCode: 200,
        body: null,
        headers: {},
        status(code) {
            this.statusCode = code;
            return this;
        },
        set(name, value) {
            this.headers[name] = value;
            return this;
        },
        json(body) {
            this.body = body;
            return this;
        }
    };
}

function request(body = {}) {
    let generation = 0;

    const req = {
        body,
        sessionID: "test-session",
        session: null,
        get(name) {
            return name === "Origin"
                ? "https://www.alexandriareview.org"
                : undefined;
        }
    };

    function createSession() {
        return {
            save(callback) {
                callback();
            },

            regenerate(callback) {
                generation++;
                req.sessionID = `test-session-${generation}`;
                req.session = createSession();
                callback();
            },

            destroy(callback) {
                delete req.session;
                callback();
            }
        };
    }

    req.session = createSession();

    return req;
}

async function authenticate(role = "reviewer") {
    const authorization = createWalletAuthorization({
        db: database()
    });

    const req = request({ wallet });

    const challenge = response();

    await authorization.challenge(role)(
        req, challenge
    );

    assert.equal(challenge.body.ok, true);

    req.body.signature = await signer.signMessage(
        challenge.body.message
    );

    const verified = response();

    await authorization.verify(role)(
        req, verified
    );

    assert.equal(
        verified.body.ok,
        true,
        JSON.stringify(verified.body)
    );

    assert.notEqual(req.sessionID, "test-session");

    return { authorization, req };
}

test("author loader uses author wallet column", async () => {
    const db = database();
    const load = createWalletAccountLoader(db);
    const account = await load("author", wallet);

    assert.match(db.calls[0].sql, /FROM authors/);
    assert.deepEqual(db.calls[0].params, [wallet]);
    assert.equal(account.id, "17");
    assert.equal(account.active, true);
    assert.equal(account.emailVerified, true);
});

test("reviewer loader uses reviewer wallet column", async () => {
    const db = database();
    const load = createWalletAccountLoader(db);

    await load("reviewer", wallet);

    assert.match(db.calls[0].sql, /FROM reviewers/);
    assert.match(db.calls[0].sql, /wallet_address/);
    assert.match(db.calls[0].sql, /is_active/);
});

test("callback pool is supported", async () => {
    const load = createWalletAccountLoader({
        promise: () => database()
    });

    assert.equal(
        (await load("author", wallet)).id,
        "17"
    );
});

test("missing account returns null", async () => {
    const load = createWalletAccountLoader(database([]));

    assert.equal(await load("author", wallet), null);
});

test("duplicate wallet accounts fail closed", async () => {
    const load = createWalletAccountLoader(
        database([accountRow(), accountRow({ id: 18 })])
    );

    assert.equal(await load("reviewer", wallet), null);
});

test("unverified email is not promoted", async () => {
    const load = createWalletAccountLoader(
        database([accountRow({ email_verified: 0 })])
    );

    assert.equal(
        (await load("author", wallet)).emailVerified,
        false
    );
});

test("inactive reviewer is not promoted", async () => {
    const load = createWalletAccountLoader(
        database([accountRow({ account_active: 0 })])
    );

    assert.equal(
        (await load("reviewer", wallet)).active,
        false
    );
});

test("invalid role rejected before SQL", async () => {
    const db = database();
    const load = createWalletAccountLoader(db);

    await assert.rejects(load("admin", wallet));

    assert.equal(db.calls.length, 0);
});

test("invalid wallet rejected before SQL", async () => {
    const db = database();
    const load = createWalletAccountLoader(db);

    await assert.rejects(load("author", "' OR 1=1"));

    assert.equal(db.calls.length, 0);
});

test("reviewer authentication establishes protected identity", async () => {
    const { authorization, req } = await authenticate();

    let passed = false;

    await authorization.requireIdentity("reviewer")(
        req,
        response(),
        () => { passed = true; }
    );

    assert.equal(passed, true);
    assert.equal(req.walletIdentity.id, "17");
});

test("author authentication establishes protected identity", async () => {
    const { authorization, req } = await authenticate("author");

    let passed = false;

    await authorization.requireIdentity("author")(
        req,
        response(),
        () => { passed = true; }
    );

    assert.equal(passed, true);
});

test("legacy reviewer session cannot authorize protected route", async () => {
    const authorization = createWalletAuthorization({
        db: database()
    });

    const req = request({ wallet });
    req.session.reviewerId = 17;

    const res = response();

    await authorization.requireIdentity("reviewer")(
        req, res,
        () => assert.fail("Unauthorized access")
    );

    assert.equal(res.statusCode, 401);
});

test("legacy author session cannot authorize protected route", async () => {
    const authorization = createWalletAuthorization({
        db: database()
    });

    const req = request({ wallet });
    req.session.authorId = 17;

    const res = response();

    await authorization.requireIdentity("author")(
        req, res,
        () => assert.fail("Unauthorized access")
    );

    assert.equal(res.statusCode, 401);
});

test("authenticated reviewer cannot act as author", async () => {
    const { authorization, req } = await authenticate();

    const res = response();

    await authorization.requireIdentity("author")(
        req, res,
        () => assert.fail("Cross-role access")
    );

    assert.equal(res.statusCode, 401);
});

test("authenticated account cannot substitute another wallet", async () => {
    const { authorization, req } = await authenticate();

    req.body.wallet = Wallet.createRandom().address;

    const res = response();

    await authorization.requireIdentity("reviewer", {
        walletFrom: r => r.body.wallet
    })(
        req, res,
        () => assert.fail("Wallet substitution")
    );

    assert.equal(res.statusCode, 403);
});

test("logout removes protected identity", async () => {
    const { authorization, req } = await authenticate();

    await authorization.logout("reviewer")(
        req, response()
    );

    const res = response();

    await authorization.requireIdentity("reviewer")(
        req, res,
        () => assert.fail("Identity survived logout")
    );

    assert.equal(res.statusCode, 401);
});

test("identity response excludes session identifier", async () => {
    const { authorization, req } = await authenticate();

    const [middleware, handler] =
        authorization.status("reviewer");

    const res = response();

    await middleware(req, res, () => handler(req, res));

    assert.equal(res.body.ok, true);
    assert.equal(res.body.wallet, wallet);
    assert.equal(res.body.sessionId, undefined);
    assert.equal(res.body.orcidId, undefined);
});

test("trusted production origins accepted", () => {
    for (const origin of [
        "https://www.alexandriareview.org",
        "https://alexandriareview.org"
    ]) {
        let passed = false;

        requireTrustedOrigin(
            { get: () => origin },
            response(),
            () => { passed = true; }
        );

        assert.equal(passed, true);
    }
});

test("untrusted and missing origins rejected", () => {
    for (const origin of [
        undefined,
        "null",
        "http://www.alexandriareview.org",
        "https://attacker.example",
        "https://www.alexandriareview.org.attacker.example"
    ]) {
        const res = response();

        requireTrustedOrigin(
            { get: () => origin },
            res,
            () => assert.fail("Untrusted origin accepted")
        );

        assert.equal(res.statusCode, 403);
    }
});

test("router registers all eight identity endpoints", () => {
    const authorization = createWalletAuthorization({
        db: database()
    });

    const router = walletIdentityRouter(authorization);

    assert.equal(
        router.stack.filter(layer => layer.route).length,
        8
    );
});
