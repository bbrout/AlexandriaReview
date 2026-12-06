import test from "node:test";
import assert from "node:assert/strict";
import { Wallet } from "ethers";
import {
    createWalletIdentityService
} from "../../lib/services/wallet-identity.js";

const signer = Wallet.createRandom();
const other = Wallet.createRandom();
const wallet = signer.address.toLowerCase();

function fixture(options = {}) {
    let clock = 1800000000000;

    const account = {
        id: "17",
        wallet,
        active: true,
        emailVerified: true,
        orcidId: "0000-0002-1825-0097"
    };

    const service = createWalletIdentityService({
        now: () => clock,
        loadAccount: async (role, address) =>
            address === wallet ? { ...account } : null,
        ...options
    });

    const request = {
        role: "reviewer",
        wallet,
        sessionId: "session-one"
    };

    async function signedChallenge() {
        const challenge = await service.challenge(request);
        const signature = await signer.signMessage(
            challenge.message
        );
        return { ...request, signature };
    }

    async function authenticate() {
        return service.verify(await signedChallenge());
    }

    return {
        service,
        account,
        request,
        signedChallenge,
        authenticate,
        advance: ms => { clock += ms; }
    };
}

test("valid wallet signature establishes identity", async () => {
    const f = fixture();
    const identity = await f.authenticate();

    const result = await f.service.requireIdentity({
        ...f.request,
        identity
    });

    assert.equal(result.id, "17");
    assert.equal(result.wallet, wallet);
    assert.equal(result.role, "reviewer");
});

test("public wallet address alone is insufficient", async () => {
    const f = fixture();

    await assert.rejects(
        f.service.requireIdentity(f.request),
        { code: "wallet_authentication_required" }
    );
});

test("wrong signer rejected", async () => {
    const f = fixture();
    const c = await f.service.challenge(f.request);

    await assert.rejects(
        f.service.verify({
            ...f.request,
            signature: await other.signMessage(c.message)
        }),
        { code: "wallet_verification_failed" }
    );
});

test("signature replay rejected", async () => {
    const f = fixture();
    const signed = await f.signedChallenge();

    await f.service.verify(signed);

    await assert.rejects(
        f.service.verify(signed),
        { code: "challenge_missing_or_expired" }
    );
});

test("concurrent signature replay permits one verification", async () => {
    const f = fixture();
    const signed = await f.signedChallenge();

    const results = await Promise.allSettled([
        f.service.verify(signed),
        f.service.verify(signed)
    ]);

    assert.equal(
        results.filter(r => r.status === "fulfilled").length,
        1
    );
});

test("expired challenge rejected", async () => {
    const f = fixture();
    const signed = await f.signedChallenge();

    f.advance(300001);

    await assert.rejects(
        f.service.verify(signed),
        { code: "challenge_missing_or_expired" }
    );
});

test("different browser session cannot use challenge", async () => {
    const f = fixture();
    const signed = await f.signedChallenge();

    await assert.rejects(
        f.service.verify({
            ...signed,
            sessionId: "session-two"
        }),
        { code: "challenge_missing_or_expired" }
    );
});

test("reviewer challenge cannot authenticate author", async () => {
    const f = fixture();
    const signed = await f.signedChallenge();

    await assert.rejects(
        f.service.verify({ ...signed, role: "author" }),
        { code: "challenge_missing_or_expired" }
    );
});

test("unverified email rejected", async () => {
    const f = fixture();
    f.account.emailVerified = false;

    await assert.rejects(
        f.service.challenge(f.request),
        { code: "identity_not_verified" }
    );
});

test("missing ORCID rejected", async () => {
    const f = fixture();
    f.account.orcidId = null;

    await assert.rejects(
        f.service.challenge(f.request),
        { code: "identity_not_verified" }
    );
});

test("inactive account rejected", async () => {
    const f = fixture();
    f.account.active = false;

    await assert.rejects(
        f.service.challenge(f.request),
        { code: "identity_not_verified" }
    );
});

test("expired identity rejected", async () => {
    const f = fixture();
    const identity = await f.authenticate();

    f.advance(1800001);

    await assert.rejects(
        f.service.requireIdentity({
            ...f.request,
            identity
        }),
        { code: "wallet_authentication_required" }
    );
});

test("identity cannot cross sessions", async () => {
    const f = fixture();
    const identity = await f.authenticate();

    await assert.rejects(
        f.service.requireIdentity({
            ...f.request,
            identity,
            sessionId: "session-two"
        }),
        { code: "wallet_authentication_required" }
    );
});

test("identity cannot cross roles", async () => {
    const f = fixture();
    const identity = await f.authenticate();

    await assert.rejects(
        f.service.requireIdentity({
            ...f.request,
            identity,
            role: "author"
        }),
        { code: "wallet_authentication_required" }
    );
});

test("identity cannot authorize another wallet", async () => {
    const f = fixture();
    const identity = await f.authenticate();

    await assert.rejects(
        f.service.requireIdentity({
            ...f.request,
            identity,
            wallet: other.address
        }),
        { code: "identity_wallet_mismatch" }
    );
});

test("account deactivation invalidates identity", async () => {
    const f = fixture();
    const identity = await f.authenticate();

    f.account.active = false;

    await assert.rejects(
        f.service.requireIdentity({
            ...f.request,
            identity
        }),
        { code: "identity_not_verified" }
    );
});

test("changed account ID invalidates identity", async () => {
    const f = fixture();
    const identity = await f.authenticate();

    f.account.id = "18";

    await assert.rejects(
        f.service.requireIdentity({
            ...f.request,
            identity
        }),
        { code: "identity_changed" }
    );
});

test("changed ORCID invalidates identity", async () => {
    const f = fixture();
    const identity = await f.authenticate();

    f.account.orcidId = "0000-0001-1234-567X";

    await assert.rejects(
        f.service.requireIdentity({
            ...f.request,
            identity
        }),
        { code: "identity_changed" }
    );
});

test("changed account during challenge rejected", async () => {
    const f = fixture();
    const signed = await f.signedChallenge();

    f.account.id = "18";

    await assert.rejects(
        f.service.verify(signed),
        { code: "identity_changed" }
    );
});

test("failed signature consumes challenge", async () => {
    const f = fixture();
    const signed = await f.signedChallenge();

    await assert.rejects(
        f.service.verify({
            ...signed,
            signature: "invalid"
        }),
        { code: "invalid_signature" }
    );

    await assert.rejects(
        f.service.verify(signed),
        { code: "challenge_missing_or_expired" }
    );
});

test("new challenge supersedes old challenge", async () => {
    const f = fixture();
    const signed = await f.signedChallenge();

    await f.service.challenge(f.request);

    await assert.rejects(
        f.service.verify(signed),
        { code: "wallet_verification_failed" }
    );
});

test("challenge capacity is bounded", async () => {
    const f = fixture({ maximumChallenges: 1 });

    await f.service.challenge(f.request);

    await assert.rejects(
        f.service.challenge({
            ...f.request,
            sessionId: "session-two"
        }),
        { code: "identity_service_busy" }
    );
});

test("expired challenges release capacity", async () => {
    const f = fixture({ maximumChallenges: 1 });

    await f.service.challenge(f.request);
    f.advance(300001);

    const result = await f.service.challenge({
        ...f.request,
        sessionId: "session-two"
    });

    assert.ok(result.message);
});

test("author identity supported", async () => {
    const f = fixture();
    const request = {
        ...f.request,
        role: "author"
    };

    const c = await f.service.challenge(request);

    const identity = await f.service.verify({
        ...request,
        signature: await signer.signMessage(c.message)
    });

    assert.equal(identity.role, "author");
});
