import test from "node:test";
import assert from "node:assert/strict";
import { Wallet } from "ethers";

import {
    createRegistrationAuthorization
} from "../../lib/services/registration-authorization.js";

import registrationIdentityRouter
    from "../../routes/registrationIdentityRoutes.js";

const signer = Wallet.createRandom();
const other = Wallet.createRandom();
const wallet = signer.address.toLowerCase();

function fixture() {
    const authorization = createRegistrationAuthorization();

    const req = {
        sessionID: "registration-test-session",
        body: { wallet },
        query: { wallet },
        session: {
            save(callback) {
                callback();
            }
        }
    };

    function response() {
        return {
            statusCode: 200,
            headers: {},
            body: null,
            status(code) {
                this.statusCode = code;
                return this;
            },
            setHeader(key, value) {
                this.headers[key] = value;
            },
            json(body) {
                this.body = body;
                return this;
            }
        };
    }

    async function authenticate(role = "author") {
        const challenge = response();

        await authorization.challenge(role)(req, challenge);

        assert.equal(challenge.statusCode, 200);
        assert.equal(challenge.body.ok, true);

        req.body.signature = await signer.signMessage(
            challenge.body.message
        );

        const verified = response();

        await authorization.verify(role)(req, verified);

        assert.equal(verified.statusCode, 200);
        assert.equal(verified.body.ok, true);

        return verified;
    }

    return {
        authorization,
        req,
        response,
        authenticate
    };
}

test("Author registration possession stored server-side", async () => {
    const f = fixture();

    await f.authenticate();

    assert.equal(
        f.req.session.authorRegistrationPossession.wallet,
        wallet
    );
});

test("Reviewer registration possession stored server-side", async () => {
    const f = fixture();

    await f.authenticate("reviewer");

    assert.equal(
        f.req.session.reviewerRegistrationPossession.wallet,
        wallet
    );
});

test("Registration cannot establish full author identity", async () => {
    const f = fixture();

    await f.authenticate();

    assert.equal(f.req.session.verifiedAuthorIdentity, undefined);
    assert.equal(f.req.session.authorId, undefined);
});

test("Registration cannot establish full reviewer identity", async () => {
    const f = fixture();

    await f.authenticate("reviewer");

    assert.equal(f.req.session.verifiedReviewerIdentity, undefined);
    assert.equal(f.req.session.reviewerId, undefined);
});

test("Verification response excludes session identifier", async () => {
    const f = fixture();
    const result = await f.authenticate();

    assert.equal(result.body.sessionId, undefined);
    assert.equal(result.body.signature, undefined);
    assert.equal(result.body.id, undefined);
});

test("Registration status returns verified wallet", async () => {
    const f = fixture();

    await f.authenticate();

    const res = f.response();

    f.authorization.status("author")(f.req, res);

    assert.equal(res.body.ok, true);
    assert.equal(res.body.wallet, wallet);
    assert.equal(res.body.sessionId, undefined);
});

test("Unauthenticated registration status rejected", () => {
    const f = fixture();
    const res = f.response();

    f.authorization.status("author")(f.req, res);

    assert.equal(res.statusCode, 401);
});

test("Protected registration action succeeds", async () => {
    const f = fixture();

    await f.authenticate();

    let called = false;

    f.authorization.requirePossession("author")(
        f.req,
        f.response(),
        () => { called = true; }
    );

    assert.equal(called, true);
    assert.equal(f.req.registrationPossession.wallet, wallet);
    assert.equal(f.req.walletIdentity, undefined);
});

test("Wallet substitution rejected before registration action", async () => {
    const f = fixture();

    await f.authenticate();

    f.req.body.wallet = other.address;

    const res = f.response();

    f.authorization.requirePossession("author")(
        f.req,
        res,
        () => assert.fail("Unauthorized action")
    );

    assert.equal(res.statusCode, 403);
});

test("Registration authorization accepts explicit query extractor", async () => {
    const f = fixture();

    await f.authenticate();

    let called = false;

    f.authorization.requirePossession("author", {
        walletFrom: req => req.query.wallet
    })(
        f.req,
        f.response(),
        () => { called = true; }
    );

    assert.equal(called, true);
});

test("Author possession cannot authorize reviewer registration", async () => {
    const f = fixture();

    await f.authenticate();

    const res = f.response();

    f.authorization.requirePossession("reviewer")(
        f.req,
        res,
        () => assert.fail("Cross-role authorization")
    );

    assert.equal(res.statusCode, 401);
});

test("Possession cannot transfer to another session", async () => {
    const f = fixture();

    await f.authenticate();

    f.req.sessionID = "different-session";

    const res = f.response();

    f.authorization.status("author")(f.req, res);

    assert.equal(res.statusCode, 403);
});

test("Invalidation clears possession and ORCID state", async () => {
    const f = fixture();

    await f.authenticate();

    f.req.session.orcidState = "reviewer-state";
    f.req.session.orcidFlow = {};
    f.req.session.authorOrcidState = "author-state";
    f.req.session.authorOrcidFlow = {};

    f.authorization.invalidate(f.req);

    for (const key of [
        "authorRegistrationPossession",
        "reviewerRegistrationPossession",
        "registrationAuthenticationStarted",
        "orcidState",
        "orcidFlow",
        "authorOrcidState",
        "authorOrcidFlow"
    ]) {
        assert.equal(f.req.session[key], undefined);
    }
});

test("Invalidation consumes outstanding challenge", async () => {
    const f = fixture();
    const res = f.response();

    await f.authorization.challenge("author")(f.req, res);

    f.req.body.signature = await signer.signMessage(
        res.body.message
    );

    f.authorization.invalidate(f.req);

    const result = f.response();

    await f.authorization.verify("author")(f.req, result);

    assert.equal(result.statusCode, 401);
});

test("New challenge revokes previous possession", async () => {
    const f = fixture();

    await f.authenticate();

    await f.authorization.challenge("author")(
        f.req,
        f.response()
    );

    assert.equal(
        f.req.session.authorRegistrationPossession,
        undefined
    );
});

test("Session save failure prevents challenge issuance", async () => {
    const f = fixture();

    f.req.session.save = callback => {
        callback(new Error("Storage failure"));
    };

    const res = f.response();

    await f.authorization.challenge("author")(f.req, res);

    assert.equal(res.statusCode, 500);
    assert.equal(res.body.message, undefined);
});

test("Verification save failure removes possession", async () => {
    const f = fixture();
    const challenge = f.response();

    await f.authorization.challenge("author")(f.req, challenge);

    f.req.body.signature = await signer.signMessage(
        challenge.body.message
    );

    f.req.session.save = callback => {
        callback(new Error("Storage failure"));
    };

    const res = f.response();

    await f.authorization.verify("author")(f.req, res);

    assert.equal(res.statusCode, 500);

    assert.equal(
        f.req.session.authorRegistrationPossession,
        undefined
    );
});

test("All registration endpoints registered", () => {
    const authorization = createRegistrationAuthorization();
    const router = registrationIdentityRouter(authorization);

    const routes = router.stack
        .filter(layer => layer.route)
        .map(layer => layer.route.path);

    assert.deepEqual(routes, [
        "/registration/author/challenge",
        "/registration/author/verify",
        "/registration/author/status",
        "/registration/reviewer/challenge",
        "/registration/reviewer/verify",
        "/registration/reviewer/status"
    ]);
});

test("All registration mutations require trusted origin", () => {
    const router = registrationIdentityRouter(
        createRegistrationAuthorization()
    );

    const mutations = router.stack.filter(
        layer => layer.route?.methods.post
    );

    assert.equal(mutations.length, 4);

    for (const layer of mutations) {
        assert.equal(
            layer.route.stack[0].handle.name,
            "requireTrustedOrigin"
        );
    }
});
