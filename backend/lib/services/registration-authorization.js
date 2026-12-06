import {
    createRegistrationPossession,
    RegistrationPossessionError
} from "./registration-possession.js";

function sessionKey(role) {
    if (!["author", "reviewer"].includes(role)) {
        throw new TypeError("Invalid registration role");
    }

    return role === "author"
        ? "authorRegistrationPossession"
        : "reviewerRegistrationPossession";
}

function saveSession(req) {
    return new Promise((resolve, reject) => {
        req.session.save(error => {
            if (error) reject(error);
            else resolve();
        });
    });
}

function respondError(res, error) {
    if (error instanceof RegistrationPossessionError) {
        return res.status(error.status).json({
            ok: false,
            error: error.code
        });
    }

    return res.status(500).json({
        ok: false,
        error: "registration_authorization_failed"
    });
}

export function createRegistrationAuthorization({
    service = createRegistrationPossession()
} = {}) {

    function challenge(role) {
        const key = sessionKey(role);

        return async (req, res) => {
            res.setHeader("Cache-Control", "no-store");

            try {
                if (!req.session || !req.sessionID) {
                    throw new RegistrationPossessionError(
                        "registration_session_required", 401
                    );
                }

                delete req.session[key];

                req.session.registrationAuthenticationStarted = true;

                await saveSession(req);

                const result = service.challenge({
                    role,
                    wallet: req.body?.wallet,
                    sessionId: req.sessionID
                });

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
        const key = sessionKey(role);

        return async (req, res) => {
            res.setHeader("Cache-Control", "no-store");

            try {
                if (
                    !req.session ||
                    !req.session.registrationAuthenticationStarted
                ) {
                    throw new RegistrationPossessionError(
                        "registration_session_required", 401
                    );
                }

                const possession = service.verify({
                    role,
                    wallet: req.body?.wallet,
                    signature: req.body?.signature,
                    sessionId: req.sessionID
                });

                req.session[key] = possession;

                try {
                    await saveSession(req);
                } catch (error) {
                    delete req.session[key];
                    throw error;
                }

                return res.json({
                    ok: true,
                    role,
                    wallet: possession.wallet,
                    expiresAt: possession.expiresAt
                });
            } catch (error) {
                return respondError(res, error);
            }
        };
    }

    function requirePossession(role, {
        walletFrom = req => req.body?.wallet
    } = {}) {
        const key = sessionKey(role);

        if (typeof walletFrom !== "function") {
            throw new TypeError("walletFrom must be a function");
        }

        return (req, res, next) => {
            res.setHeader("Cache-Control", "no-store");

            try {
                req.registrationPossession =
                    service.requirePossession({
                        possession: req.session?.[key],
                        role,
                        wallet: walletFrom(req),
                        sessionId: req.sessionID
                    });
            } catch (error) {
                return respondError(res, error);
            }

            return next();
        };
    }

    function status(role) {
        const key = sessionKey(role);

        return (req, res) => {
            res.setHeader("Cache-Control", "no-store");

            try {
                const possession = req.session?.[key];

                if (!possession) {
                    throw new RegistrationPossessionError(
                        "registration_possession_required", 401
                    );
                }

                const verified = service.requirePossession({
                    possession,
                    role,
                    wallet: possession.wallet,
                    sessionId: req.sessionID
                });

                return res.json({
                    ok: true,
                    ...verified,
                    expiresAt: possession.expiresAt
                });
            } catch (error) {
                return respondError(res, error);
            }
        };
    }

    function invalidate(req) {
        if (req.sessionID) {
            service.invalidate(req.sessionID);
        }

        if (req.session) {
            delete req.session.authorRegistrationPossession;
            delete req.session.reviewerRegistrationPossession;
            delete req.session.registrationAuthenticationStarted;
            delete req.session.orcidState;
            delete req.session.orcidFlow;
            delete req.session.authorOrcidState;
            delete req.session.authorOrcidFlow;
        }
    }

    return Object.freeze({
        challenge,
        verify,
        requirePossession,
        status,
        invalidate
    });
}
