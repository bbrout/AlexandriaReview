import test from "node:test";
import assert from "node:assert/strict";
import { Wallet } from "ethers";

import {
    createRegistrationPossession
} from "../../lib/services/registration-possession.js";

const signer = Wallet.createRandom();
const other = Wallet.createRandom();

function fixture(options = {}) {
    let time = 1800000000000;

    const service = createRegistrationPossession({
        now: () => time,
        ...options
    });

    const input = {
        role: "author",
        wallet: signer.address.toLowerCase(),
        sessionId: "registration-browser-A"
    };

    return {
        service,
        input,
        advance(ms) {
            time += ms;
        }
    };
}

async function signed(f) {
    const challenge = f.service.challenge(f.input);

    return {
        ...f.input,
        signature: await signer.signMessage(challenge.message)
    };
}

async function authenticated(f) {
    return f.service.verify(await signed(f));
}

function expectCode(fn, code) {
    assert.throws(fn, error => error.code === code);
}

test("Unregistered wallet can prove possession", async () => {
    const f = fixture();
    const possession = await authenticated(f);

    assert.equal(possession.wallet, f.input.wallet);
    assert.equal(possession.purpose, "registration_possession");
    assert.equal(possession.id, undefined);
    assert.equal(possession.orcidId, undefined);

    assert.deepEqual(
        f.service.requirePossession({
            ...f.input,
            possession
        }),
        {
            role: "author",
            wallet: f.input.wallet
        }
    );
});

test("Reviewer possession uses independent role", async () => {
    const f = fixture();
    f.input.role = "reviewer";

    const possession = await authenticated(f);

    assert.equal(possession.role, "reviewer");
});

test("Wrong private key rejected", async () => {
    const f = fixture();
    const c = f.service.challenge(f.input);

    const signature = await other.signMessage(c.message);

    expectCode(
        () => f.service.verify({ ...f.input, signature }),
        "registration_signer_mismatch"
    );
});

test("Public wallet alone cannot prove possession", () => {
    const f = fixture();
    f.service.challenge(f.input);

    expectCode(
        () => f.service.verify(f.input),
        "invalid_registration_signature"
    );
});

test("Signed challenge cannot be replayed", async () => {
    const f = fixture();
    const input = await signed(f);

    f.service.verify(input);

    expectCode(
        () => f.service.verify(input),
        "registration_challenge_missing_or_expired"
    );
});

test("Challenge cannot transfer between browsers", async () => {
    const f = fixture();
    const input = await signed(f);

    expectCode(
        () => f.service.verify({
            ...input,
            sessionId: "registration-browser-B"
        }),
        "registration_challenge_missing_or_expired"
    );

    assert.ok(f.service.verify(input));
});

test("Challenge cannot transfer between roles", async () => {
    const f = fixture();
    const input = await signed(f);

    expectCode(
        () => f.service.verify({
            ...input,
            role: "reviewer"
        }),
        "registration_challenge_missing_or_expired"
    );
});

test("Challenge rejects wallet substitution", async () => {
    const f = fixture();
    const input = await signed(f);

    expectCode(
        () => f.service.verify({
            ...input,
            wallet: other.address
        }),
        "registration_wallet_mismatch"
    );
});

test("Expired challenge rejected", async () => {
    const f = fixture();
    const input = await signed(f);

    f.advance(300000);

    expectCode(
        () => f.service.verify(input),
        "registration_challenge_missing_or_expired"
    );
});

test("Expired possession rejected", async () => {
    const f = fixture();
    const possession = await authenticated(f);

    f.advance(1800000);

    expectCode(
        () => f.service.requirePossession({
            ...f.input,
            possession
        }),
        "invalid_registration_possession"
    );
});

test("Possession cannot transfer between browsers", async () => {
    const f = fixture();
    const possession = await authenticated(f);

    expectCode(
        () => f.service.requirePossession({
            ...f.input,
            possession,
            sessionId: "another-browser"
        }),
        "invalid_registration_possession"
    );
});

test("Possession cannot transfer between roles", async () => {
    const f = fixture();
    const possession = await authenticated(f);

    expectCode(
        () => f.service.requirePossession({
            ...f.input,
            possession,
            role: "reviewer"
        }),
        "invalid_registration_possession"
    );
});

test("Possession cannot authorize another wallet", async () => {
    const f = fixture();
    const possession = await authenticated(f);

    expectCode(
        () => f.service.requirePossession({
            ...f.input,
            possession,
            wallet: other.address
        }),
        "invalid_registration_possession"
    );
});

test("Missing possession rejected", () => {
    const f = fixture();

    expectCode(
        () => f.service.requirePossession(f.input),
        "registration_possession_required"
    );
});

test("New challenge replaces previous challenge", async () => {
    const f = fixture();
    const old = await signed(f);

    f.service.challenge(f.input);

    expectCode(
        () => f.service.verify(old),
        "registration_signer_mismatch"
    );
});

test("Session invalidation removes pending challenges", async () => {
    const f = fixture();
    const input = await signed(f);

    f.service.invalidate(f.input.sessionId);

    expectCode(
        () => f.service.verify(input),
        "registration_challenge_missing_or_expired"
    );
});

test("Invalid signature consumes challenge", async () => {
    const f = fixture();
    const input = await signed(f);

    expectCode(
        () => f.service.verify({
            ...input,
            signature: "invalid"
        }),
        "invalid_registration_signature"
    );

    expectCode(
        () => f.service.verify(input),
        "registration_challenge_missing_or_expired"
    );
});

test("Invalid wallet rejected", () => {
    const f = fixture();

    expectCode(
        () => f.service.challenge({
            ...f.input,
            wallet: "invalid"
        }),
        "invalid_wallet"
    );
});

test("Invalid role rejected", () => {
    const f = fixture();

    expectCode(
        () => f.service.challenge({
            ...f.input,
            role: "admin"
        }),
        "invalid_registration_role"
    );
});

test("Missing session rejected", () => {
    const f = fixture();

    expectCode(
        () => f.service.challenge({
            ...f.input,
            sessionId: ""
        }),
        "registration_session_required"
    );
});

test("Challenge capacity is bounded", () => {
    const f = fixture({ maximumChallenges: 1 });

    f.service.challenge(f.input);

    expectCode(
        () => f.service.challenge({
            ...f.input,
            sessionId: "another-browser"
        }),
        "registration_challenge_capacity"
    );
});

test("Expired challenges release capacity", () => {
    const f = fixture({ maximumChallenges: 1 });

    f.service.challenge(f.input);
    f.advance(300000);

    assert.ok(
        f.service.challenge({
            ...f.input,
            sessionId: "another-browser"
        })
    );
});

test("Registration challenge has distinct purpose", () => {
    const f = fixture();
    const c = f.service.challenge(f.input);

    assert.match(c.message, /Registration wallet possession/);
    assert.match(c.message, /does not authorize a blockchain transaction/);
});

test("Malformed possession expiration rejected", async () => {
    const f = fixture();
    const possession = await authenticated(f);

    for (const expiresAt of [
        Infinity,
        NaN,
        "9999999999999",
        Number.MAX_SAFE_INTEGER
    ]) {
        expectCode(
            () => f.service.requirePossession({
                ...f.input,
                possession: {
                    ...possession,
                    expiresAt
                }
            }),
            "invalid_registration_possession"
        );
    }
});
