import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
    withSubmissionTransaction,
    SubmissionCommitUnknown
} from "../../lib/services/submission-transaction.js";

function fixture(failure = "") {
    const calls = [];

    const connection = {
        async beginTransaction() {
            calls.push("begin");
            if (failure === "begin") throw new Error("begin");
        },
        async commit() {
            calls.push("commit");
            if (failure === "commit") throw new Error("commit");
        },
        async rollback() {
            calls.push("rollback");
            if (failure === "rollback") throw new Error("rollback");
        },
        release() {
            calls.push("release");
        },
        destroy() {
            calls.push("destroy");
        }
    };

    const pool = {
        async getConnection() {
            calls.push("connect");
            if (failure === "connect") throw new Error("connect");
            return connection;
        }
    };

    const cleanup = async () => {
        calls.push("cleanup");
        if (failure === "cleanup") throw new Error("cleanup");
    };

    const operation = async conn => {
        assert.equal(conn, connection);
        calls.push("operation");

        if (["operation", "rollback", "cleanup"].includes(failure)) {
            throw new Error("operation");
        }

        return { submissionId: 42 };
    };

    return {
        calls,
        run: () => withSubmissionTransaction(
            pool, operation, cleanup
        )
    };
}

test("Successful submission commits before returning", async () => {
    const f = fixture();

    assert.deepEqual(await f.run(), { submissionId: 42 });

    assert.deepEqual(f.calls, [
        "connect", "begin", "operation", "commit", "release"
    ]);
});

test("Operation failure rolls back before file cleanup", async () => {
    const f = fixture("operation");

    await assert.rejects(f.run(), /operation/);

    assert.deepEqual(f.calls, [
        "connect", "begin", "operation",
        "rollback", "cleanup", "release"
    ]);
});

test("Uncertain commit preserves files and destroys connection", async () => {
    const f = fixture("commit");

    await assert.rejects(f.run(), SubmissionCommitUnknown);

    assert.deepEqual(f.calls, [
        "connect", "begin", "operation", "commit", "destroy"
    ]);
});

test("Uncertain rollback preserves files", async () => {
    const f = fixture("rollback");

    await assert.rejects(f.run(), SubmissionCommitUnknown);

    assert.deepEqual(f.calls, [
        "connect", "begin", "operation", "rollback", "destroy"
    ]);
});

test("Connection failure cannot execute submission operation", async () => {
    const f = fixture("connect");

    await assert.rejects(f.run(), /connect/);

    assert.deepEqual(f.calls, ["connect", "cleanup"]);
});

test("Transaction start failure cannot execute submission operation", async () => {
    const f = fixture("begin");

    await assert.rejects(f.run(), /begin/);

    assert.deepEqual(f.calls, [
        "connect", "begin", "cleanup", "release"
    ]);
});

test("Cleanup failure preserves original operation error", async () => {
    const f = fixture("cleanup");

    await assert.rejects(f.run(), /operation/);

    assert.deepEqual(f.calls, [
        "connect", "begin", "operation",
        "rollback", "cleanup", "release"
    ]);
});

const source = readFileSync(
    new URL("../../routes/authorSubmissionsRoutes.js", import.meta.url),
    "utf8"
);

const start = source.indexOf('"/upload",');
const end = source.indexOf('router.get("/revisions/pending"', start);
const upload = source.slice(start, end);

test("Initial upload locks author before active-submission check", () => {
    const lock = upload.indexOf("LIMIT 1 FOR UPDATE");
    const check = upload.indexOf("const existing = await q(");

    assert.ok(lock >= 0 && check > lock);
});

test("Active submission check uses locking read", () => {
    assert.match(
        upload,
        /status <> 'published'\s+LIMIT 1 FOR UPDATE/
    );
});

test("Initial upload uses one transactional connection", () => {
    assert.ok(upload.includes("withSubmissionTransaction("));
    assert.ok(upload.includes("await connection.query(sql, params)"));
});

test("Initial upload never overwrites existing submission directory", () => {
    assert.ok(upload.includes(
        "fs.mkdirSync(subDir, { mode: 0o750 })"
    ));

    assert.ok(!upload.includes("ensureDir(subDir)"));
});

test("Uploaded files use exclusive creation", () => {
    assert.equal(
        upload.split('flag: "wx"').length - 1,
        2
    );
});

test("Generated PDFs use exclusive creation", () => {
    assert.ok(source.includes('flags: "wx"'));
});

test("Files and directory entries are flushed before metadata update", () => {
    const flush = upload.indexOf("fs.fsyncSync(fd)");
    const update = upload.indexOf("const updated = await q(");

    assert.ok(flush >= 0 && update > flush);
});

test("Metadata update requires exactly one affected row", () => {
    assert.ok(upload.includes("updated.affectedRows !== 1"));
});

test("Uncertain commit returns HTTP 503", () => {
    assert.match(
        upload,
        /err instanceof SubmissionCommitUnknown[\s\S]*?res.status\(503\)/
    );
});

const proposals = readFileSync(
    new URL("../../routes/proposalsRoutes.js", import.meta.url),
    "utf8"
);

test("Journal selection form includes explicit confirmation", () => {
    assert.match(
        proposals,
        /action="\/api\/proposals\/author-reviewer\/author\/accept-journal">[\s\S]*?name="confirmed" value="yes"/
    );
});

test("Journal selection POST requires trusted confirmation", () => {
    assert.match(
        proposals,
        /"\/author-reviewer\/author\/accept-journal",\s*express.urlencoded\([^\n]+\),\s*requireProposalConfirmation/
    );
});
