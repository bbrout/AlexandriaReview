import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import express from "express";
import cors from "cors";

import {
    PROPOSAL_DECISION_PATHS,
    proposalConfirmation,
    requireProposalConfirmation
} from "../../lib/services/proposal-confirmation.js";

const source = readFileSync(
    new URL("../../server.js", import.meta.url),
    "utf8"
);

const start = source.indexOf("const corsOptions = {");
const end = source.indexOf(
    "app.use(cors(corsOptions));",
    start
);

assert.ok(start >= 0 && end > start);

const corsOptions = new Function(
    source.slice(start, end) +
    "\nreturn corsOptions;"
)();

test("Production CORS and confirmation middleware interoperate",
async () => {
    const app = express();
    let decisions = 0;

    app.use(cors(corsOptions));

    for (const path of PROPOSAL_DECISION_PATHS) {
        const url = "/api/proposals" + path;

        app.get(url, proposalConfirmation(path));

        app.post(
            url,
            express.urlencoded({extended:false}),
            requireProposalConfirmation,
            (_req,res) => {
                decisions++;
                res.sendStatus(204);
            }
        );
    }

    app.use((err,_req,res,_next) => {
        res.status(403).send("Blocked");
    });

    const server = await new Promise(resolve => {
        const s = app.listen(
            0,"127.0.0.1",() => resolve(s)
        );
    });

    const base =
        `http://127.0.0.1:${server.address().port}`;

    const trusted =
        "https://ar-api.alexandriareview.org";

    async function post(path,origin,token,confirmed) {
        const headers = {
            "Content-Type":
                "application/x-www-form-urlencoded"
        };

        if (origin !== undefined) {
            headers.Origin = origin;
        }

        return fetch(
            base + "/api/proposals" + path,
            {
                method:"POST",
                headers,
                body:new URLSearchParams({
                    token,confirmed
                })
            }
        );
    }

    try {
        for (const path of PROPOSAL_DECISION_PATHS) {
            const before = decisions;

            const page = await fetch(
                base + "/api/proposals" +
                path + "?token=test-token"
            );

            assert.equal(page.status,200);

            assert.equal(
                page.headers.get("referrer-policy"),
                "same-origin"
            );

            await page.text();

            assert.equal(decisions,before);

            for (const origin of [
                "null",
                "https://example.org",
                "https://www.alexandriareview.org",
                undefined
            ]) {
                const r = await post(
                    path,origin,"test-token","yes"
                );

                assert.equal(r.status,403);
                await r.text();
            }

            const missingToken = await post(
                path,trusted,"","yes"
            );

            assert.equal(missingToken.status,400);
            await missingToken.text();

            const missingConfirmation = await post(
                path,trusted,"test-token",""
            );

            assert.equal(missingConfirmation.status,400);
            await missingConfirmation.text();

            assert.equal(decisions,before);

            const valid = await post(
                path,trusted,"test-token","yes"
            );

            assert.equal(valid.status,204);
            assert.equal(decisions,before+1);

            console.log("PASS:",path);
        }
    } finally {
        server.closeAllConnections();

        await new Promise(resolve =>
            server.close(resolve)
        );
    }
});
