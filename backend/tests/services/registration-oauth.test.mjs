import test from "node:test";
import assert from "node:assert/strict";

import {
    createRegistrationOAuth,
    validOrcid
} from "../../lib/services/registration-oauth.js";

function fixture() {
    let time = 1800000000000;

    const service = createRegistrationOAuth({
        now: () => time
    });

    const input = {
        sessionId: "browser-A",
        role: "author",
        wallet: "0x" + "a".repeat(40)
    };

    const state = service.begin(input);

    return {
        service,
        input,
        state,
        advance(ms) {
            time += ms;
        }
    };
}

test("OAuth state binds signed wallet", () => {
    const f = fixture();

    const flow = f.service.consume({
        ...f.input,
        state: f.state
    });

    assert.equal(flow.wallet, f.input.wallet);
});

test("OAuth state is single use", () => {
    const f = fixture();
    const input = { ...f.input, state: f.state };

    f.service.consume(input);

    assert.throws(() => f.service.consume(input));
});

test("OAuth state expires", () => {
    const f = fixture();

    f.advance(600000);

    assert.throws(() => f.service.consume({
        ...f.input,
        state: f.state
    }));
});

for (const [field, value] of [
    ["sessionId", "browser-B"],
    ["role", "reviewer"],
    ["wallet", "0x" + "b".repeat(40)],
    ["state", "forged-state"]
]) {
    test(`OAuth rejects substituted ${field}`, () => {
        const f = fixture();

        assert.throws(() => f.service.consume({
            ...f.input,
            state: f.state,
            [field]: value
        }));
    });
}

test("New OAuth state replaces old state", () => {
    const f = fixture();
    const state = f.service.begin(f.input);

    assert.notEqual(state, f.state);

    assert.throws(() => f.service.consume({
        ...f.input,
        state: f.state
    }));

    assert.ok(f.service.consume({
        ...f.input,
        state
    }));
});

test("Reviewer nickname is bound to OAuth flow", () => {
    const f = fixture();

    const input = {
        ...f.input,
        role: "reviewer",
        nickname: "reviewer-test"
    };

    const state = f.service.begin(input);

    assert.equal(
        f.service.consume({ ...input, state }).nickname,
        "reviewer-test"
    );
});

test("OAuth state contains no wallet address", () => {
    const f = fixture();

    assert.match(f.state, /^[0-9a-f]{64}$/);
    assert.ok(!f.state.includes(f.input.wallet));
});

test("Valid ORCID checksum accepted", () => {
    assert.equal(validOrcid("0000-0002-1825-0097"), true);
    assert.equal(validOrcid("0000-0002-1694-233X"), true);
});

test("Invalid ORCID identities rejected", () => {
    for (const value of [
        null,
        undefined,
        "",
        "0000-0002-1825-0098",
        "https://orcid.org/0000-0002-1825-0097"
    ]) {
        assert.equal(validOrcid(value), false);
    }
});
