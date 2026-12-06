import { randomBytes } from "node:crypto";

export const EMAIL_TOKEN_LIFETIME_SECONDS = 86400;

export function createEmailVerificationToken(now = Date.now()) {
    if (!Number.isSafeInteger(now) || now < 0) {
        throw new TypeError("Invalid token creation time");
    }

    const expires =
        Math.floor(now / 1000) +
        EMAIL_TOKEN_LIFETIME_SECONDS;

    if (expires > 0xffffffff) {
        throw new RangeError("Token expiry exceeds supported range");
    }

    return (
        expires.toString(16).padStart(8, "0") +
        randomBytes(28).toString("hex")
    );
}

export function isValidEmailVerificationToken(
    token,
    now = Date.now()
) {
    if (
        typeof token !== "string" ||
        !/^[0-9a-f]{64}$/.test(token) ||
        !Number.isSafeInteger(now) ||
        now < 0
    ) {
        return false;
    }

    const expires = Number.parseInt(token.slice(0, 8), 16);
    const current = Math.floor(now / 1000);

    return (
        expires > current &&
        expires <= current + EMAIL_TOKEN_LIFETIME_SECONDS
    );
}
