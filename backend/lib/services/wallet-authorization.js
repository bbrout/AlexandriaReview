import {
    createWalletIdentityService,
    WalletIdentityError
} from "./wallet-identity.js";

import {
    createWalletAccountLoader
} from "./wallet-account-loader.js";

const ALLOWED_ORIGINS = new Set([
    "https://www.alexandriareview.org",
    "https://alexandriareview.org"
]);

export function requireTrustedOrigin(req, res, next) {
    if (!ALLOWED_ORIGINS.has(req.get("Origin"))) {
        return res.status(403).json({
            ok: false,
            error: "untrusted_request_origin"
        });
    }

    next();
}

function identityKey(role) {
    if (role === "author") return "verifiedAuthorIdentity";
    if (role === "reviewer") return "verifiedReviewerIdentity";
    throw new TypeError("Invalid identity role");
}

function respondError(res, error) {
    if (error instanceof WalletIdentityError) {
        return res.status(error.status).json({
            ok: false,
            error: error.code
        });
    }

    console.error(
        "[wallet-authorization]",
        error.code || error.name || "unknown_error"
    );

    return res.status(500).json({
        ok: false,
        error: "identity_service_error"
    });
}

function saveSession(req) {
    return new Promise((resolve, reject) => {
        req.session.save(error =>
            error ? reject(error) : resolve()
        );
    });
}

function regenerateSession(req) {
    return new Promise((resolve, reject) => {
        req.session.regenerate(error =>
            error ? reject(error) : resolve()
        );
    });
}

export function createWalletAuthorization({
    db,
    service = createWalletIdentityService({
        loadAccount: createWalletAccountLoader(db)
    })
} = {}) {

    function challenge(role) {
        const key = identityKey(role);

        return async function issueChallenge(req, res) {
            try {
                if (!req.session) {
                    throw new WalletIdentityError(
                        "session_required", 401
                    );
                }

                delete req.session[key];

                // Persist the session before issuing its challenge.
                req.session.walletAuthenticationStarted = true;
                await saveSession(req);

                const result = await service.challenge({
                    role,
                    wallet: req.body?.wallet,
                    sessionId: req.sessionID
                });

                res.set("Cache-Control", "no-store");

                return res.json({
                    ok: true,
                    ...result
                });
            } catch (error) {
                return respondError(res, error);
            }
        };
    }

    function verify(role) {
        const key = identityKey(role);

        return async function verifyChallenge(req, res) {
            try {
                if (!req.session) {
                    throw new WalletIdentityError(
                        "session_required", 401
                    );
                }

                const identity = await service.verify({
                    role,
                    wallet: req.body?.wallet,
                    signature: req.body?.signature,
                    sessionId: req.sessionID
                });

                const previousSessionId = req.sessionID;

                service.invalidateChallenges(previousSessionId);

                await regenerateSession(req);

                if (
                    !req.sessionID ||
                    req.sessionID === previousSessionId
                ) {
                    throw new WalletIdentityError(
                        "session_regeneration_failed", 500
                    );
                }

                req.session[key] = {
                    ...identity,
                    sessionId: req.sessionID
                };

                await saveSession(req);

                res.set("Cache-Control", "no-store");

                return res.json({
                    ok: true,
                    role,
                    wallet: identity.wallet,
                    expiresAt: identity.expiresAt
                });
            } catch (error) {
                return respondError(res, error);
            }
        };
    }

    function requireIdentity(role, {
        walletFrom = null
    } = {}) {
        const key = identityKey(role);

        return async function authorize(req, res, next) {
            try {
                const wallet = walletFrom
                    ? walletFrom(req)
                    : null;

                if (walletFrom && typeof wallet !== "string") {
                    throw new WalletIdentityError(
                        "wallet_required", 400
                    );
                }

                const identity = await service.requireIdentity({
                    identity: req.session?.[key],
                    role,
                    sessionId: req.sessionID,
                    wallet
                });

                req.walletIdentity = identity;

                res.set("Cache-Control", "no-store");

                return next();
            } catch (error) {
                return respondError(res, error);
            }
        };
    }

    function status(role) {
        return [
            requireIdentity(role),
            (req, res) => res.json({
                ok: true,
                role,
                wallet: req.walletIdentity.wallet
            })
        ];
    }

    function logout(role) {
        const key = identityKey(role);

        return async function clearIdentity(req, res) {
            try {
                if (req.session) {
                    service.invalidateChallenges(req.sessionID);

                    await new Promise((resolve, reject) => {
                        req.session.destroy(error =>
                            error ? reject(error) : resolve()
                        );
                    });
                }

                res.set("Cache-Control", "no-store");

                return res.json({ ok: true });
            } catch (error) {
                return respondError(res, error);
            }
        };
    }

    return Object.freeze({
        challenge,
        verify,
        requireIdentity,
        status,
        logout
    });
}
