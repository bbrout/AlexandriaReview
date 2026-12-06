import express from "express";

import {
    requireTrustedOrigin
} from "../lib/services/wallet-authorization.js";

export default function walletIdentityRouter(authorization) {
    const router = express.Router();

    for (const role of ["author", "reviewer"]) {
        const base = `/identity/${role}`;

        router.post(
            `${base}/challenge`,
            requireTrustedOrigin,
            authorization.challenge(role)
        );

        router.post(
            `${base}/verify`,
            requireTrustedOrigin,
            authorization.verify(role)
        );

        router.get(
            `${base}/status`,
            ...authorization.status(role)
        );

        router.post(
            `${base}/logout`,
            requireTrustedOrigin,
            authorization.logout(role)
        );
    }

    return router;
}
