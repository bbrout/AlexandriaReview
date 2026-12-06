import { randomBytes } from "node:crypto";
import { verifyMessage } from "ethers";

const CHALLENGE_MS = 5 * 60 * 1000;
const IDENTITY_MS = 30 * 60 * 1000;

export class WalletIdentityError extends Error {
    constructor(code, status = 403) {
        super(code);
        this.name = "WalletIdentityError";
        this.code = code;
        this.status = status;
    }
}

function requireRole(role) {
    if (role !== "author" && role !== "reviewer") {
        throw new WalletIdentityError("invalid_identity_role", 400);
    }
    return role;
}

function normalizeWallet(wallet) {
    if (
        typeof wallet !== "string" ||
        !/^0x[0-9a-fA-F]{40}$/.test(wallet)
    ) {
        throw new WalletIdentityError("invalid_wallet", 400);
    }
    return wallet.toLowerCase();
}

function normalizeId(id) {
    const value = String(id ?? "");
    if (!/^[1-9][0-9]*$/.test(value)) {
        throw new WalletIdentityError("invalid_identity_id");
    }
    return value;
}

function requireSessionId(sessionId) {
    if (typeof sessionId !== "string" || !sessionId.length) {
        throw new WalletIdentityError("session_required", 401);
    }
    return sessionId;
}

function validateAccount(account, wallet) {
    if (
        !account ||
        normalizeWallet(account.wallet) !== wallet ||
        account.active !== true ||
        account.emailVerified !== true ||
        typeof account.orcidId !== "string" ||
        !/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(account.orcidId)
    ) {
        throw new WalletIdentityError("identity_not_verified");
    }

    return {
        id: normalizeId(account.id),
        wallet,
        orcidId: account.orcidId
    };
}

export function createWalletIdentityService({
    loadAccount,
    now = Date.now,
    maximumChallenges = 1000
} = {}) {
    if (typeof loadAccount !== "function") {
        throw new TypeError("loadAccount is required");
    }

    if (
        !Number.isSafeInteger(maximumChallenges) ||
        maximumChallenges < 1
    ) {
        throw new TypeError("invalid maximumChallenges");
    }

    // Process-local, bounded, single-use challenges.
    // Restarting the API invalidates outstanding challenges.
    const challenges = new Map();

    function purgeExpired() {
        const current = now();
        for (const [key, challenge] of challenges) {
            if (challenge.expiresAt <= current) {
                challenges.delete(key);
            }
        }
    }

    async function challenge({ role, wallet, sessionId }) {
        requireRole(role);
        wallet = normalizeWallet(wallet);
        requireSessionId(sessionId);

        purgeExpired();

        const account = validateAccount(
            await loadAccount(role, wallet),
            wallet
        );

        purgeExpired();

        const key = `${sessionId}:${role}`;

        if (
            !challenges.has(key) &&
            challenges.size >= maximumChallenges
        ) {
            throw new WalletIdentityError(
                "identity_service_busy", 429
            );
        }

        const nonce = randomBytes(32).toString("hex");
        const issuedAt = now();
        const expiresAt = issuedAt + CHALLENGE_MS;

        const message = [
            "Alexandria Review — Wallet Authentication",
            "Domain: www.alexandriareview.org",
            `Role: ${role}`,
            `Wallet: ${wallet}`,
            `Nonce: ${nonce}`,
            `Issued at: ${new Date(issuedAt).toISOString()}`,
            `Expires at: ${new Date(expiresAt).toISOString()}`,
            "Purpose: Authenticate your existing Alexandria Review account.",
            "This signature does not authorize a payment or blockchain transaction."
        ].join("\n");

        challenges.set(key, {
            role,
            wallet,
            accountId: account.id,
            orcidId: account.orcidId,
            message,
            expiresAt
        });

        return { message, wallet, expiresAt };
    }

    async function verify({
        role,
        wallet,
        sessionId,
        signature
    }) {
        requireRole(role);
        wallet = normalizeWallet(wallet);
        requireSessionId(sessionId);

        const key = `${sessionId}:${role}`;
        const pending = challenges.get(key);

        // Consume synchronously before any asynchronous operation.
        challenges.delete(key);

        if (!pending || pending.expiresAt <= now()) {
            throw new WalletIdentityError(
                "challenge_missing_or_expired"
            );
        }

        if (pending.wallet !== wallet) {
            throw new WalletIdentityError("challenge_wallet_mismatch");
        }

        if (
            typeof signature !== "string" ||
            !/^0x[0-9a-fA-F]{128,130}$/.test(signature) ||
            ![130, 132].includes(signature.length)
        ) {
            throw new WalletIdentityError("invalid_signature", 400);
        }

        let recovered;

        try {
            recovered = verifyMessage(
                pending.message,
                signature
            ).toLowerCase();
        } catch {
            throw new WalletIdentityError("invalid_signature", 400);
        }

        if (recovered !== wallet) {
            throw new WalletIdentityError("wallet_verification_failed");
        }

        const account = validateAccount(
            await loadAccount(role, wallet),
            wallet
        );

        if (
            account.id !== pending.accountId ||
            account.orcidId !== pending.orcidId ||
            pending.expiresAt <= now()
        ) {
            throw new WalletIdentityError("identity_changed");
        }

        return Object.freeze({
            version: 1,
            role,
            id: account.id,
            wallet,
            orcidId: account.orcidId,
            sessionId,
            expiresAt: now() + IDENTITY_MS
        });
    }

    function invalidateChallenges(sessionId) {
        requireSessionId(sessionId);

        for (const role of ["author", "reviewer"]) {
            challenges.delete(`${sessionId}:${role}`);
        }
    }

    async function requireIdentity({
        identity,
        role,
        sessionId,
        wallet = null
    }) {
        requireRole(role);
        requireSessionId(sessionId);

        if (
            !identity ||
            identity.version !== 1 ||
            identity.role !== role ||
            identity.sessionId !== sessionId ||
            !Number.isFinite(identity.expiresAt) ||
            identity.expiresAt <= now()
        ) {
            throw new WalletIdentityError(
                "wallet_authentication_required", 401
            );
        }

        const registeredWallet = normalizeWallet(identity.wallet);

        if (
            wallet !== null &&
            normalizeWallet(wallet) !== registeredWallet
        ) {
            throw new WalletIdentityError("identity_wallet_mismatch");
        }

        const account = validateAccount(
            await loadAccount(role, registeredWallet),
            registeredWallet
        );

        if (
            account.id !== identity.id ||
            account.orcidId !== identity.orcidId ||
            identity.expiresAt <= now()
        ) {
            throw new WalletIdentityError("identity_changed");
        }

        return Object.freeze({
            role,
            id: account.id,
            wallet: account.wallet,
            orcidId: account.orcidId
        });
    }

    return Object.freeze({
        challenge,
        verify,
        requireIdentity,
        invalidateChallenges
    });
}
