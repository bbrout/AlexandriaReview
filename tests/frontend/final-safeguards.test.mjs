import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(
    new URL(path, import.meta.url), "utf8"
);

for (const [role, file] of [
    ["author", "AuthorLandingPage.jsx"],
    ["reviewer", "ReviewerLandingPage.jsx"]
]) {
    const source = read(
        `../../src/pages/${role}/${file}`
    );

    test(`${role}: explicit logout terminates server session`, () => {
        const start = source.indexOf(
            "const disconnectWallet = async () => {"
        );

        const logout = source.indexOf(
            `await terminateWalletSession("${role}")`,
            start
        );

        const revoke = source.indexOf(
            "wallet_revokePermissions", start
        );

        assert.ok(start >= 0);
        assert.ok(logout > start && revoke > logout);
    });

    test(`${role}: failed server logout is disclosed`, () => {
        assert.ok(source.includes(
            "Server logout could not be confirmed"
        ));
    });
}

const funding = read(
    "../../src/pages/author/AuthorFundingPage.jsx"
);

for (const [action, key] of [
    ["deposit", "pendingDepositKey"],
    ["withdraw", "pendingWithdrawalKey"]
]) {
    test(`${action}: transaction hash preserved before confirmation`, () => {
        const broadcast = funding.indexOf(
            `const tx = await contract.${action}(`
        );

        const persist = funding.indexOf(
            `localStorage.setItem(${key}, tx.hash)`,
            broadcast
        );

        const wait = funding.indexOf(
            "await tx.wait()", broadcast
        );

        assert.ok(broadcast >= 0);
        assert.ok(persist > broadcast);
        assert.ok(wait > persist);
    });

    test(`${action}: confirmed receipt hash retained`, () => {
        assert.ok(funding.includes(
            `localStorage.setItem(${key}, receipt.hash)`
        ));
    });

    test(`${action}: recovery evidence cleared after accounting`, () => {
        const broadcast = funding.indexOf(
            `const tx = await contract.${action}(`
        );

        const record = funding.indexOf(
            "const recordResp = await api(", broadcast
        );

        const clear = funding.indexOf(
            `localStorage.removeItem(${key})`, record
        );

        assert.ok(record > broadcast);
        assert.ok(clear > record);
    });
}

const upload = read(
    "../../src/pages/author/AuthorSubmissionUpload.jsx"
);

test("Initial upload prevents simultaneous requests", () => {
    assert.ok(upload.includes(
        "if (uploadInProgress.current || uploadBlocked.current)"
    ));

    const lock = upload.indexOf(
        "uploadInProgress.current = true"
    );

    const request = upload.indexOf(
        'await api("/api/author/submissions/upload"'
    );

    assert.ok(lock >= 0 && request > lock);
});

test("Initial upload treats server failures as uncertain", () => {
    assert.ok(upload.includes("resp.status >= 500"));
    assert.ok(upload.includes("resp.status === 408"));
    assert.ok(upload.includes(
        'json?.error === "submission_commit_outcome_unknown"'
    ));
});

test("Initial upload validates successful response", () => {
    assert.ok(upload.includes("json?.ok !== true"));
    assert.ok(upload.includes("String(json?.submission_id)"));
});

test("Initial upload locks further attempts after success or uncertainty", () => {
    assert.equal(
        upload.split("uploadBlocked.current = true").length - 1,
        3
    );

    assert.ok(upload.includes(
        "disabled={saving || uploadLocked}"
    ));
});

test("Initial upload always releases in-progress flag", () => {
    assert.match(
        upload,
        /finally\s*\{\s*uploadInProgress.current = false;\s*setSaving\(false\)/
    );
});

test("Initial upload directs uncertain outcomes to reconciliation", () => {
    assert.ok(upload.includes("Check Manage Submissions"));
    assert.ok(upload.includes("before retrying"));
});
