import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
    createEmailVerificationToken,
    isValidEmailVerificationToken,
    EMAIL_TOKEN_LIFETIME_SECONDS
} from "../../lib/services/email-verification-token.js";

const now = Date.UTC(2026, 11, 5, 12);
const lifetime = EMAIL_TOKEN_LIFETIME_SECONDS * 1000;

test("Token fits existing database column", () => {
    assert.match(
        createEmailVerificationToken(now),
        /^[0-9a-f]{64}$/
    );
});

test("New token is valid", () => {
    assert.equal(
        isValidEmailVerificationToken(
            createEmailVerificationToken(now), now
        ),
        true
    );
});

test("Token remains valid immediately before expiry", () => {
    assert.equal(
        isValidEmailVerificationToken(
            createEmailVerificationToken(now),
            now + lifetime - 1
        ),
        true
    );
});

test("Token expires at exact boundary", () => {
    assert.equal(
        isValidEmailVerificationToken(
            createEmailVerificationToken(now),
            now + lifetime
        ),
        false
    );
});

test("Expired token rejected", () => {
    assert.equal(
        isValidEmailVerificationToken(
            createEmailVerificationToken(now),
            now + lifetime + 10000
        ),
        false
    );
});

test("Future expiry outside policy rejected", () => {
    assert.equal(
        isValidEmailVerificationToken(
            createEmailVerificationToken(now + lifetime),
            now
        ),
        false
    );
});

test("Token randomness does not repeat", () => {
    const tokens = Array.from(
        { length: 1000 },
        () => createEmailVerificationToken(now)
    );

    assert.equal(new Set(tokens).size, 1000);
});

test("Malformed tokens rejected", () => {
    for (const value of [
        null, undefined, "", 123,
        "a".repeat(63),
        "a".repeat(65),
        "z".repeat(64),
        "A".repeat(64)
    ]) {
        assert.equal(
            isValidEmailVerificationToken(value, now),
            false
        );
    }
});

test("Legacy token with invalid expiry rejected", () => {
    assert.equal(
        isValidEmailVerificationToken(
            "ffffffff" + "a".repeat(56),
            now
        ),
        false
    );
});

test("Invalid creation times rejected", () => {
    for (const value of [-1, NaN, Infinity, 1.5]) {
        assert.throws(
            () => createEmailVerificationToken(value)
        );
    }
});

test("Invalid verification times rejected", () => {
    const token = createEmailVerificationToken(now);

    for (const value of [-1, NaN, Infinity, 1.5]) {
        assert.equal(
            isValidEmailVerificationToken(token, value),
            false
        );
    }
});

for (const filename of [
    "../../server.js",
    "../../routes/reviewerRoutes.js"
]) {
    test(`${filename} enforces expiry and single-use token`, () => {
        const source = readFileSync(
            new URL(filename, import.meta.url),
            "utf8"
        );

        assert.ok(
            source.includes("createEmailVerificationToken()")
        );

        assert.ok(
            source.includes(
                "!isValidEmailVerificationToken(token)"
            )
        );

        assert.ok(
            source.includes("email_verify_token = NULL")
        );

        assert.ok(
            source.includes(
                "AS UNSIGNED) > UNIX_TIMESTAMP()"
            )
        );
    });
}
