import test from "node:test";
import assert from "node:assert/strict";

import {
    createReviewStatusService
} from "../../lib/services/review-status.js";

function fixture(overrides = {}, duplicate = false) {
    const row = {
        contract_id: "6",
        submission_id: "10",
        contract_status: "active",
        review_outcome: null,
        settlement_status: "not_started",
        current_revision: 0,
        max_revisions: 2,
        publication_job_id: null,
        publication_status: null,
        publication_verified_at: null,
        latest_event: null,
        ...overrides
    };

    const calls = [];

    const service = createReviewStatusService({
        async execute(sql, params) {
            calls.push({ sql, params });
            return [duplicate ? [row, row] : [row]];
        }
    });

    return { service, calls };
}

const reviewer = { role: "reviewer", id: "16" };
const author = { role: "author", id: "14" };

test("reviewer status restricted to authenticated reviewer", async () => {
    const f = fixture();
    await f.service.list(reviewer);

    assert.match(f.calls[0].sql, /WHERE c.reviewer_id = \?/);
    assert.deepEqual(f.calls[0].params, ["16"]);
});

test("author status restricted to authenticated author", async () => {
    const f = fixture();
    await f.service.list(author);

    assert.match(f.calls[0].sql, /WHERE c.author_id = \?/);
    assert.deepEqual(f.calls[0].params, ["14"]);
});

test("missing identity rejected", async () => {
    const f = fixture();
    await assert.rejects(f.service.list(null));
    assert.equal(f.calls.length, 0);
});

test("invalid role rejected", async () => {
    const f = fixture();
    await assert.rejects(
        f.service.list({ role: "admin", id: "1" })
    );
});

test("invalid account identifier rejected", async () => {
    const f = fixture();
    await assert.rejects(
        f.service.list({ role: "author", id: "1 OR 1=1" })
    );
});

test("open reviewer contract permits final review", async () => {
    const f = fixture();
    const [row] = await f.service.list(reviewer);

    assert.equal(row.can_submit_final_review, true);
    assert.equal(row.can_request_revision, true);
});

test("author cannot submit reviewer actions", async () => {
    const f = fixture();
    const [row] = await f.service.list(author);

    assert.equal(row.can_submit_final_review, false);
    assert.equal(row.can_request_revision, false);
});

test("pending revision prevents final review", async () => {
    const f = fixture({
        latest_event: "revision_requested"
    });

    const [row] = await f.service.list(reviewer);

    assert.equal(row.revision_pending, true);
    assert.equal(row.can_submit_final_review, false);
    assert.equal(row.can_request_revision, false);
});

test("revision limit prevents another revision request", async () => {
    const f = fixture({ current_revision: 2 });
    const [row] = await f.service.list(reviewer);

    assert.equal(row.can_request_revision, false);
    assert.equal(row.can_submit_final_review, true);
});

for (const outcome of ["acceptable", "unacceptable"]) {
    test(`${outcome} final review prevents resubmission`, async () => {
        const f = fixture({
            review_outcome: outcome,
            publication_job_id: "2",
            publication_status: "queued"
        });

        const [row] = await f.service.list(reviewer);

        assert.equal(row.final_review_recorded, true);
        assert.equal(row.can_submit_final_review, false);
        assert.equal(row.can_request_revision, false);
        assert.equal(row.publication_verified, false);
        assert.equal(row.settlement_completed, false);
    });
}

test("existing publication job prevents another final review", async () => {
    const f = fixture({ publication_job_id: "2" });
    const [row] = await f.service.list(reviewer);

    assert.equal(row.can_submit_final_review, false);
});

test("published contract is not necessarily settled", async () => {
    const f = fixture({
        review_outcome: "acceptable",
        publication_status: "published",
        publication_verified_at: "2026-12-01 12:00:00"
    });

    const [row] = await f.service.list(reviewer);

    assert.equal(row.publication_verified, true);
    assert.equal(row.settlement_completed, false);
});

test("publication without verification timestamp is not verified", async () => {
    const f = fixture({
        publication_status: "published"
    });

    const [row] = await f.service.list(reviewer);

    assert.equal(row.publication_verified, false);
});

test("fulfilled contract reports completed settlement", async () => {
    const f = fixture({
        contract_status: "fulfilled",
        settlement_status: "complete",
        review_outcome: "acceptable",
        publication_status: "settled",
        publication_verified_at: "2026-12-01 12:00:00"
    });

    const [row] = await f.service.list(author);

    assert.equal(row.publication_verified, true);
    assert.equal(row.settlement_completed, true);
    assert.equal(row.can_submit_final_review, false);
});

test("duplicate publication rows fail closed", async () => {
    const f = fixture({}, true);

    await assert.rejects(
        f.service.list(reviewer),
        /duplicate_contract_publication/
    );
});
