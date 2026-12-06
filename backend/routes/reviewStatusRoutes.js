import express from "express";

import {
    createReviewStatusService
} from "../lib/services/review-status.js";

export default function reviewStatusRouter(db, authorization) {
    const router = express.Router();
    const service = createReviewStatusService(db);

    for (const role of ["author", "reviewer"]) {
        router.get(
            `/${role}/contract-status`,
            authorization.requireIdentity(role),
            async (req, res) => {
                try {
                    const contracts = await service.list(
                        req.walletIdentity
                    );

                    res.set("Cache-Control", "no-store");

                    return res.json({
                        ok: true,
                        contracts
                    });
                } catch (error) {
                    console.error(
                        "[review-status]",
                        error.code || error.name
                    );

                    return res.status(500).json({
                        ok: false,
                        error: "contract_status_unavailable"
                    });
                }
            }
        );
    }

    return router;
}
