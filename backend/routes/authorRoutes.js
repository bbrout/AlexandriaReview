import express from "express";

export default function authorRoutes() {
    const router = express.Router();

    for (const path of [
        "/api/orcid-exchange",
        "/api/register-author"
    ]) {
        router.post(path, (_req, res) => {
            return res.status(410).json({
                ok: false,
                error: "use_verified_registration"
            });
        });
    }

    return router;
}
