import { randomBytes } from "node:crypto";
import { verifyMessage } from "ethers";

const CHALLENGE_LIFETIME = 5 * 60 * 1000;
const POSSESSION_LIFETIME = 30 * 60 * 1000;

export class RegistrationPossessionError extends Error {
    constructor(code, status = 403) {
        super(code);
        this.name = "RegistrationPossessionError";
        this.code = code;
        this.status = status;
    }
}

function reject(code, status = 403) {
    throw new RegistrationPossessionError(code, status);
}

function normalizeWallet(wallet) {
    if (
        typeof wallet !== "string" ||
        !/^0x[0-9a-fA-F]{40}$/.test(wallet)
    ) {
        reject("invalid_wallet", 400);
    }

    return wallet.toLowerCase();
}

function requireRole(role) {
    if (!["author", "reviewer"].includes(role)) {
        reject("invalid_registration_role", 400);
    }

    return role;
}

function requireSession(sessionId) {
    if (
        typeof sessionId !== "string" ||
        sessionId.length === 0 ||
        sessionId.length > 256
    ) {
        reject("registration_session_required", 401);
    }

    return sessionId;
}

export function createRegistrationPossession({
    now = Date.now,
    maximumChallenges = 1000
} = {}) {

    if (
        !Number.isSafeInteger(maximumChallenges) ||
        maximumChallenges < 1
    ) {
        throw new TypeError("Invalid challenge capacity");
    }

    const challenges = new Map();

    function keyFor(sessionId, role) {
        return JSON.stringify([
            requireSession(sessionId),
            requireRole(role)
        ]);
    }

    function prune() {
        const current = now();

        for (const [key, entry] of challenges) {
            if (entry.expiresAt <= current) {
                challenges.delete(key);
            }
        }
    }

    function invalidate(sessionId) {
        for (const role of ["author", "reviewer"]) {
            challenges.delete(keyFor(sessionId, role));
        }
    }

    function challenge({ role, wallet, sessionId }) {
        const key = keyFor(sessionId, role);
        wallet = normalizeWallet(wallet);

        prune();

        if (
            !challenges.has(key) &&
            challenges.size >= maximumChallenges
        ) {
            reject("registration_challenge_capacity", 429);
        }

        const issuedAt = now();
        const expiresAt = issuedAt + CHALLENGE_LIFETIME;
        const nonce = randomBytes(32).toString("hex");

        const message = [
            "Alexandria Review",
            "Domain: www.alexandriareview.org",
            "Purpose: Registration wallet possession",
            `Role: ${role}`,
            `Wallet: ${wallet}`,
            `Nonce: ${nonce}`,
            `Issued: ${new Date(issuedAt).toISOString()}`,
            `Expires: ${new Date(expiresAt).toISOString()}`,
            "",
            "This signature proves wallet possession only.",
            "It does not authorize a blockchain transaction,",
            "payment, withdrawal, contract or account access."
        ].join("\n");

        challenges.set(key, Object.freeze({
            role,
            wallet,
            message,
            expiresAt
        }));

        return {
            role,
            wallet,
            message,
            expiresAt
        };
    }

    function verify({
        role,
        wallet,
        sessionId,
        signature
    }) {
        const key = keyFor(sessionId, role);

        const entry = challenges.get(key);

        // Consume before validation: no signature replay.
        challenges.delete(key);

        if (!entry || entry.expiresAt <= now()) {
            reject("registration_challenge_missing_or_expired");
        }

        wallet = normalizeWallet(wallet);

        if (entry.wallet !== wallet) {
            reject("registration_wallet_mismatch");
        }

        if (
            typeof signature !== "string" ||
            !/^0x(?:[0-9a-fA-F]{128}|[0-9a-fA-F]{130})$/
                .test(signature)
        ) {
            reject("invalid_registration_signature");
        }

        let recovered;

        try {
            recovered = verifyMessage(
                entry.message,
                signature
            ).toLowerCase();
        } catch {
            reject("invalid_registration_signature");
        }

        if (recovered !== wallet) {
            reject("registration_signer_mismatch");
        }

        return Object.freeze({
            version: 1,
            purpose: "registration_possession",
            role,
            wallet,
            sessionId,
            expiresAt: now() + POSSESSION_LIFETIME
        });
    }

    function requirePossession({
        possession,
        role,
        wallet,
        sessionId
    }) {
        requireRole(role);
        requireSession(sessionId);
        wallet = normalizeWallet(wallet);

        if (!possession) {
            reject("registration_possession_required", 401);
        }

        if (
            possession.version !== 1 ||
            possession.purpose !== "registration_possession" ||
            possession.role !== role ||
            possession.wallet !== wallet ||
            possession.sessionId !== sessionId ||
            !Number.isSafeInteger(possession.expiresAt) ||
            possession.expiresAt <= now() ||
            possession.expiresAt > now() + POSSESSION_LIFETIME
        ) {
            reject("invalid_registration_possession");
        }

        return Object.freeze({
            role,
            wallet
        });
    }

    return Object.freeze({
        challenge,
        verify,
        requirePossession,
        invalidate
    });
}
