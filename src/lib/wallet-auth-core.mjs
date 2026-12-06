export class WalletAuthenticationError extends Error {
    constructor(code) {
        super(code);
        this.name = "WalletAuthenticationError";
        this.code = code;
    }
}

function normalizeWallet(value) {
    if (
        typeof value !== "string" ||
        !/^0x[0-9a-fA-F]{40}$/.test(value)
    ) {
        throw new WalletAuthenticationError("invalid_wallet");
    }

    return value.toLowerCase();
}

function requireRole(role) {
    if (!["author", "reviewer"].includes(role)) {
        throw new WalletAuthenticationError(
            "invalid_identity_role"
        );
    }
}

export function createWalletAuthentication({
    request,
    getProvider,
    purpose = "identity"
}) {
    if (
        typeof request !== "function" ||
        typeof getProvider !== "function"
    ) {
        throw new TypeError(
            "Authentication dependencies required"
        );
    }

    if (!["identity", "registration"].includes(purpose)) {
        throw new TypeError("Invalid authentication purpose");
    }

    const pending = new Map();

    async function connectedWallet(expected) {
        const provider = getProvider();

        if (typeof provider?.request !== "function") {
            throw new WalletAuthenticationError(
                "wallet_provider_unavailable"
            );
        }

        const accounts = await provider.request({
            method: "eth_accounts"
        });

        if (!Array.isArray(accounts) || !accounts.length) {
            throw new WalletAuthenticationError(
                "wallet_not_connected"
            );
        }

        const actual = normalizeWallet(accounts[0]);

        if (actual !== expected) {
            throw new WalletAuthenticationError(
                "connected_wallet_changed"
            );
        }

        return provider;
    }

    async function authenticate(role, wallet) {
        const provider = await connectedWallet(wallet);

        const base = `/api/${purpose}/${role}`;

        const status = await request(`${base}/status`, {
            method: "GET",
            cache: "no-store"
        });

        if (
            status.ok &&
            status.json?.ok === true &&
            status.json?.role === role &&
            status.json?.wallet?.toLowerCase() === wallet
        ) {
            await connectedWallet(wallet);

            return {
                role,
                wallet,
                reused: true
            };
        }

        if (
            !status.ok &&
            ![401, 403].includes(status.status)
        ) {
            throw new WalletAuthenticationError(
                "identity_service_unavailable"
            );
        }

        const challenge = await request(
            `${base}/challenge`,
            {
                method: "POST",
                body: { wallet }
            }
        );

        if (
            !challenge.ok ||
            challenge.json?.ok !== true ||
            challenge.json?.wallet?.toLowerCase() !== wallet ||
            typeof challenge.json?.message !== "string" ||
            !challenge.json.message.length ||
            challenge.json.message.length > 4096
        ) {
            throw new WalletAuthenticationError(
                challenge.json?.error ||
                "identity_challenge_failed"
            );
        }

        await connectedWallet(wallet);

        const bytes = new TextEncoder().encode(
            challenge.json.message
        );

        const hexMessage =
            "0x" +
            Array.from(bytes, byte =>
                byte.toString(16).padStart(2, "0")
            ).join("");

        const signature = await provider.request({
            method: "personal_sign",
            params: [hexMessage, wallet]
        });

        if (
            typeof signature !== "string" ||
            !/^0x[0-9a-fA-F]+$/.test(signature)
        ) {
            throw new WalletAuthenticationError(
                "invalid_wallet_signature"
            );
        }

        await connectedWallet(wallet);

        const verified = await request(
            `${base}/verify`,
            {
                method: "POST",
                body: { wallet, signature }
            }
        );

        if (
            !verified.ok ||
            verified.json?.ok !== true ||
            verified.json?.role !== role ||
            verified.json?.wallet?.toLowerCase() !== wallet
        ) {
            throw new WalletAuthenticationError(
                verified.json?.error ||
                "wallet_authentication_failed"
            );
        }

        await connectedWallet(wallet);

        return {
            role,
            wallet,
            reused: false
        };
    }

    function ensureIdentity(role, address) {
        requireRole(role);

        const wallet = normalizeWallet(address);
        const existing = pending.get(role);

        if (existing) {
            if (existing.wallet !== wallet) {
                return Promise.reject(
                    new WalletAuthenticationError(
                        "authentication_already_in_progress"
                    )
                );
            }

            return existing.promise;
        }

        const promise = authenticate(role, wallet)
            .finally(() => {
                if (pending.get(role)?.promise === promise) {
                    pending.delete(role);
                }
            });

        pending.set(role, { wallet, promise });

        return promise;
    }

    async function logout(role) {
        requireRole(role);

        if (pending.has(role)) {
            throw new WalletAuthenticationError(
                "authentication_already_in_progress"
            );
        }

        const result = await request(
            `/api/identity/${role}/logout`,
            { method: "POST", body: {} }
        );

        if (!result.ok || result.json?.ok !== true) {
            throw new WalletAuthenticationError(
                "identity_logout_failed"
            );
        }
    }

    async function contractStatus(role, wallet) {
        if (purpose !== "identity") {
            throw new WalletAuthenticationError(
                "full_account_authentication_required"
            );
        }

        await ensureIdentity(role, wallet);

        const result = await request(
            `/api/${role}/contract-status`,
            {
                method: "GET",
                cache: "no-store"
            }
        );

        if (
            !result.ok ||
            result.json?.ok !== true ||
            !Array.isArray(result.json?.contracts)
        ) {
            throw new WalletAuthenticationError(
                result.json?.error ||
                "contract_status_unavailable"
            );
        }

        return result.json.contracts;
    }

    return Object.freeze({
        ensureIdentity,
        logout,
        contractStatus
    });
}
