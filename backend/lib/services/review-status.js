export function createReviewStatusService(db) {
    const pool =
        typeof db?.promise === "function"
            ? db.promise()
            : db;

    if (typeof pool?.execute !== "function") {
        throw new TypeError("Database execute interface required");
    }

    async function list(identity) {
        if (
            !identity ||
            !["author", "reviewer"].includes(identity.role) ||
            !/^[1-9][0-9]*$/.test(String(identity.id))
        ) {
            throw new TypeError("Authenticated identity required");
        }

        const ownerColumn =
            identity.role === "author"
                ? "c.author_id"
                : "c.reviewer_id";

        const [rows] = await pool.execute(
            `
            SELECT
                CAST(c.id AS CHAR) AS contract_id,
                CAST(c.submission_id AS CHAR) AS submission_id,
                s.paper_original_name,
                c.contract_status,
                c.review_outcome,
                c.settlement_status,
                c.current_revision,
                c.max_revisions,
                c.review_due_at,
                CAST(p.id AS CHAR) AS publication_job_id,
                p.status AS publication_status,
                p.milestone AS publication_milestone,
                p.publication_verified_at,
                CASE
                    WHEN p.publication_verified_at IS NOT NULL
                    THEN p.remote_publication_url
                    ELSE NULL
                END AS publication_url,
                (
                    SELECT e.event_type
                    FROM author_reviewer_contract_events e
                    WHERE e.contract_id = c.id
                    ORDER BY e.id DESC
                    LIMIT 1
                ) AS latest_event
            FROM author_reviewer_contracts c
            JOIN submissions s
                ON s.id = c.submission_id
            LEFT JOIN publication_jobs p
                ON p.contract_id = c.id
            WHERE ${ownerColumn} = ?
            ORDER BY c.id DESC
            `,
            [String(identity.id)]
        );

        const seen = new Set();

        return rows.map(row => {
            if (seen.has(row.contract_id)) {
                throw new Error("duplicate_contract_publication");
            }

            seen.add(row.contract_id);

            const finalReviewRecorded =
                ["acceptable", "unacceptable"].includes(
                    row.review_outcome
                );

            const revisionPending =
                row.latest_event === "revision_requested" &&
                !finalReviewRecorded &&
                row.contract_status === "active";

            const reviewOpen =
                row.contract_status === "active" &&
                row.settlement_status === "not_started" &&
                !finalReviewRecorded &&
                !revisionPending &&
                !row.publication_job_id;

            return {
                ...row,
                final_review_recorded: finalReviewRecorded,
                revision_pending: revisionPending,
                can_submit_final_review:
                    identity.role === "reviewer" &&
                    reviewOpen,
                can_request_revision:
                    identity.role === "reviewer" &&
                    reviewOpen &&
                    row.current_revision !== null &&
                    row.max_revisions !== null &&
                    Number(row.current_revision) <
                        Number(row.max_revisions),
                publication_verified:
                    Boolean(row.publication_verified_at) &&
                    ["published", "settled"].includes(
                        row.publication_status
                    ),
                settlement_completed:
                    row.contract_status === "fulfilled" &&
                    row.settlement_status === "complete"
            };
        });
    }

    return Object.freeze({ list });
}
