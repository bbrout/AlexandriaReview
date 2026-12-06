import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(
    new URL(
        "../../routes/authorSubmissionsRoutes.js",
        import.meta.url
    ),
    "utf8"
);

function route(marker) {
    const start = source.indexOf(marker);
    assert.ok(start >= 0, marker);

    const end = source.indexOf(
        "async (req, res) => {",
        start
    );

    assert.ok(end > start);
    return source.slice(start, end);
}

test("Initial upload requires authentication before multipart parsing", () => {
    const guard = route('"/upload",');

    assert.ok(guard.includes("requireTrustedOrigin"));
    assert.ok(guard.includes('requireIdentity("author")'));

    assert.ok(
        guard.indexOf("requireTrustedOrigin") <
        guard.indexOf("requireIdentity")
    );

    assert.ok(
        guard.indexOf("requireIdentity") <
        guard.indexOf("upload.fields")
    );
});

test("Initial upload binds wallet and ORCID to authenticated identity", () => {
    assert.ok(
        source.includes(
            "wallet !== req.walletIdentity.wallet"
        )
    );

    assert.ok(
        source.includes(
            "orcid_id !== req.walletIdentity.orcidId"
        )
    );
});

test("Initial upload verifies authenticated author ID", () => {
    assert.ok(
        source.includes(
            "String(author.id) !== String(req.walletIdentity.id)"
        )
    );
});

for (const marker of [
    'router.post("/delete/challenge",',
    'router.post("/delete/verify",',
    'router.delete("/:id",'
]) {
    test(`${marker} requires authenticated author`, () => {
        const guard = route(marker);

        assert.ok(guard.includes("requireTrustedOrigin"));
        assert.ok(guard.includes('requireIdentity("author"'));

        assert.ok(
            guard.indexOf("requireTrustedOrigin") <
            guard.indexOf("requireIdentity")
        );
    });
}

test("Deletion challenge binds authenticated wallet", () => {
    const guard = route(
        'router.post("/delete/challenge",'
    );

    assert.ok(
        guard.includes("walletFrom: req => req.body?.wallet")
    );
});

test("Deletion verification binds challenge owner", () => {
    assert.ok(
        source.includes(
            "String(challenge.authorId) !== String(req.walletIdentity.id)"
        )
    );

    assert.ok(
        source.includes(
            "challenge.wallet !== req.walletIdentity.wallet"
        )
    );
});

test("Deletion execution binds verified owner", () => {
    assert.ok(
        source.includes(
            "String(verified.authorId) !== String(req.walletIdentity.id)"
        )
    );

    assert.ok(
        source.includes(
            "verified.wallet !== req.walletIdentity.wallet"
        )
    );
});

test("Deletion retains additional cryptographic authorization", () => {
    assert.ok(source.includes("verifyMessage("));

    assert.ok(
        source.includes(
            "author_submission_delete_authorizations"
        )
    );

    assert.ok(source.includes("consumed_at IS NULL"));
});
