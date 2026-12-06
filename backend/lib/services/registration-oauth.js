import { randomBytes } from "node:crypto";

const LIFETIME = 10 * 60 * 1000;

export class RegistrationOAuthError extends Error {
    constructor(code, status = 400) {
        super(code);
        this.code = code;
        this.status = status;
    }
}

export function createRegistrationOAuth({
    now = Date.now,
    maximumFlows = 1000
} = {}) {
    const flows = new Map();

    function key(sessionId, role) {
        if (
            typeof sessionId !== "string" ||
            !sessionId ||
            !["author", "reviewer"].includes(role)
        ) {
            throw new RegistrationOAuthError(
                "invalid_registration_session"
            );
        }

        return JSON.stringify([sessionId, role]);
    }

    function begin({ sessionId, role, wallet, nickname = null }) {
        const k = key(sessionId, role);

        if (!/^0x[0-9a-f]{40}$/.test(wallet)) {
            throw new RegistrationOAuthError("invalid_wallet");
        }

        for (const [id, flow] of flows) {
            if (flow.expiresAt <= now()) {
                flows.delete(id);
            }
        }

        if (!flows.has(k) && flows.size >= maximumFlows) {
            throw new RegistrationOAuthError(
                "registration_capacity", 429
            );
        }

        const state = randomBytes(32).toString("hex");

        flows.set(k, Object.freeze({
            role,
            wallet,
            nickname,
            state,
            expiresAt: now() + LIFETIME
        }));

        return state;
    }

    function consume({ sessionId, role, state, wallet }) {
        const k = key(sessionId, role);
        const flow = flows.get(k);

        if (
            !flow ||
            flow.expiresAt <= now() ||
            typeof state !== "string" ||
            state !== flow.state ||
            wallet !== flow.wallet
        ) {
            throw new RegistrationOAuthError(
                "invalid_or_expired_oauth_state"
            );
        }

        flows.delete(k);

        return flow;
    }

    return Object.freeze({ begin, consume });
}

export const registrationOAuth = createRegistrationOAuth();

export function validOrcid(value) {
    if (
        typeof value !== "string" ||
        !/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(value)
    ) {
        return false;
    }

    const digits = value.replaceAll("-", "");
    let total = 0;

    for (const digit of digits.slice(0, 15)) {
        total = (total + Number(digit)) * 2;
    }

    const remainder = (12 - total % 11) % 11;
    const check = remainder === 10 ? "X" : String(remainder);

    return digits[15] === check;
}
