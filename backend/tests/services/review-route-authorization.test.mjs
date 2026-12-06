import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const reviewer = fs.readFileSync(
    new URL(
        "../../routes/reviewerReviewRoutes.js",
        import.meta.url
    ),
    "utf8"
);

const author = fs.readFileSync(
    new URL(
        "../../routes/authorSubmissionsRoutes.js",
        import.meta.url
    ),
    "utf8"
);

function routePrefix(source, method, path) {
    const marker = `router.${method}("${path}"`;
    const start = source.indexOf(marker);

    assert.ok(start >= 0, `Missing route: ${path}`);

    return source.slice(start, start + 900);
}

for (const path of [
    "/reviewer/reviews/active",
    "/reviewer/reviews/:contractId/final-review/context"
]) {
    test(`Authenticated reviewer read: ${path}`, () => {
        const prefix = routePrefix(reviewer, "get", path);

        assert.match(
            prefix,
            /walletAuthorization\.requireIdentity\("reviewer"/
        );

        assert.match(prefix, /walletFrom:\s*req\s*=>\s*req\.query\.wallet/);
    });
}

for (const path of [
    "/reviewer/reviews/:contractId/request-revision",
    "/reviewer/reviews/:contractId/final-review"
]) {
    test(`Authenticated reviewer mutation: ${path}`, () => {
        const prefix = routePrefix(reviewer, "post", path);

        const origin = prefix.indexOf("requireTrustedOrigin");
        const auth = prefix.indexOf(
            'walletAuthorization.requireIdentity("reviewer"'
        );
        const handler = prefix.indexOf("async (req, res)");

        assert.ok(origin >= 0);
        assert.ok(auth > origin);
        assert.ok(handler > auth);
    });
}

for (const path of ["/list", "/revisions/pending"]) {
    test(`Authenticated author read: ${path}`, () => {
        const prefix = routePrefix(author, "get", path);

        assert.match(
            prefix,
            /walletAuthorization\.requireIdentity\("author"/
        );
    });
}

test("Author authenticated before multipart processing", () => {
    const prefix = routePrefix(
        author,
        "post",
        "/revisions/upload"
    );

    const origin = prefix.indexOf("requireTrustedOrigin");
    const auth = prefix.indexOf(
        'walletAuthorization.requireIdentity("author")'
    );
    const upload = prefix.indexOf("upload.fields");

    assert.ok(origin >= 0);
    assert.ok(auth > origin);
    assert.ok(upload > auth);
});

test("Revision upload wallet bound to authenticated wallet", () => {
    assert.match(
        author,
        /wallet\.toLowerCase\(\)\s*!==\s*req\.walletIdentity\.wallet/
    );
});

for (const operation of [
    "request_revision",
    "final_review"
]) {
    test(`Authenticated lifecycle actor: ${operation}`, () => {
        assert.match(
            reviewer,
            new RegExp(
                'actorId:\\s*req\\.walletIdentity\\.id,\\s*' +
                'operation:\\s*"' + operation + '"'
            )
        );
    });
}

test("Authenticated author revision lifecycle actor", () => {
    assert.match(
        author,
        /actorId:\s*req\.walletIdentity\.id,\s*operation:\s*"upload_revision"/
    );
});
