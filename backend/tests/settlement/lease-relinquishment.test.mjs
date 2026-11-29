import assert from "node:assert/strict";

import {
    createSettlementRepository
} from "../../lib/settlement/repository.js";

let passed = 0;

async function test(name, fn) {
    await fn();
    passed++;
    console.log("PASS: " + name);
}

function fixture() {
    const reservation = {
        contractId: "6",
        obligationId: "1",
        paymentId: "2",
        chainId: "11155111",
        signerAddress: "0x" + "11".repeat(20),
        nonce: "6",
        token: "12345678-1234-1234-1234-123456789abc"
    };

    const row = {
        active_payment_id: reservation.paymentId,
        reserved_nonce: reservation.nonce,
        lock_token: reservation.token,
        lock_expires_at: "2026-11-30 00:00:00",
        lease_active: 1,
        blocked: 0
    };

    const state = {
        missingSigner: false,
        affectedRows: 1,
        queryError: null,
        updateError: null
    };

    const calls = [];

    const conn = {
        async query(sql, params) {
            const normalized =
                sql.replace(/\s+/g, " ").trim();

            calls.push({
                sql: normalized,
                params
            });

            if (normalized.startsWith("SELECT")) {
                if (state.queryError) {
                    throw state.queryError;
                }

                assert.match(
                    normalized,
                    /FROM settlement_signers/
                );

                assert.match(
                    normalized,
                    /FOR UPDATE/
                );

                assert.deepEqual(params, [
                    reservation.chainId,
                    reservation.signerAddress
                ]);

                return [
                    state.missingSigner
                        ? []
                        : [{ ...row }]
                ];
            }

            if (normalized.startsWith("UPDATE")) {
                if (state.updateError) {
                    throw state.updateError;
                }

                assert.match(
                    normalized,
                    /UPDATE settlement_signers SET lock_token = NULL, lock_expires_at = NULL WHERE/
                );

                assert.match(
                    normalized,
                    /AND active_payment_id = \?/
                );

                assert.match(
                    normalized,
                    /AND reserved_nonce = \?/
                );

                assert.match(
                    normalized,
                    /AND lock_token = \?/
                );

                assert.match(
                    normalized,
                    /AND lock_expires_at > UTC_TIMESTAMP\(\)/
                );

                assert.match(
                    normalized,
                    /AND blocked = 0/
                );

                assert.deepEqual(params, [
                    reservation.chainId,
                    reservation.signerAddress,
                    reservation.paymentId,
                    reservation.nonce,
                    reservation.token
                ]);

                if (state.affectedRows === 1) {
                    row.lock_token = null;
                    row.lock_expires_at = null;
                    row.lease_active = null;
                }

                return [{
                    affectedRows: state.affectedRows
                }];
            }

            throw new Error("Unexpected SQL");
        }
    };

    const repository = createSettlementRepository({
        async getConnection() {
            throw new Error(
                "Unexpected connection acquisition"
            );
        }
    });

    return {
        reservation,
        row,
        state,
        calls,
        repository,

        async execute() {
            return repository.relinquishSignerLease(
                conn,
                reservation
            );
        }
    };
}

await test("Owned worker lease relinquished", async () => {
    const f = fixture();

    const r = await f.execute();

    assert.equal(r.action, "relinquished");

    assert.equal(
        r.reason,
        "signer_worker_lease_relinquished"
    );

    assert.equal(r.contractId, "6");
    assert.equal(r.obligationId, "1");
    assert.equal(r.paymentId, "2");
    assert.equal(r.chainId, "11155111");
    assert.equal(r.nonce, "6");

    assert.equal(
        r.signerAddress,
        f.reservation.signerAddress
    );

    assert.equal(r.reservationPreserved, true);
    assert.equal(f.calls.length, 2);
});

await test("Payment and nonce reservation preserved", async () => {
    const f = fixture();

    await f.execute();

    assert.equal(f.row.active_payment_id, "2");
    assert.equal(f.row.reserved_nonce, "6");
    assert.equal(f.row.blocked, 0);

    assert.equal(f.row.lock_token, null);
    assert.equal(f.row.lock_expires_at, null);
});

await test("Signer row locked before relinquishment", async () => {
    const f = fixture();

    await f.execute();

    assert.match(f.calls[0].sql, /^SELECT/);
    assert.match(f.calls[0].sql, /FOR UPDATE/);
    assert.match(f.calls[1].sql, /^UPDATE/);
});

await test("Relinquishment modifies only lease fields", async () => {
    const f = fixture();

    await f.execute();

    const update = f.calls[1].sql;

    const assignments =
        update.split(" SET ")[1].split(" WHERE ")[0];

    assert.equal(
        assignments,
        "lock_token = NULL, lock_expires_at = NULL"
    );
});

await test("Nonce zero supported", async () => {
    const f = fixture();

    f.reservation.nonce = "0";
    f.row.reserved_nonce = "0";

    const r = await f.execute();

    assert.equal(r.nonce, "0");
    assert.equal(f.row.reserved_nonce, "0");
});

for (const [name, mutate, expected] of [
    [
        "missing signer",
        f => f.state.missingSigner = true,
        /signer_not_found/
    ],
    [
        "blocked signer",
        f => f.row.blocked = 1,
        /signer_blocked/
    ],
    [
        "different payment",
        f => f.row.active_payment_id = "999",
        /signer_reservation_mismatch/
    ],
    [
        "different nonce",
        f => f.row.reserved_nonce = "999",
        /signer_reservation_mismatch/
    ],
    [
        "superseded ownership",
        f => f.row.lock_token =
            "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
        /signer_ownership_lost/
    ],
    [
        "expired lease",
        f => f.row.lease_active = 0,
        /signer_lease_expired/
    ],
    [
        "inactive lease",
        f => f.row.lease_active = null,
        /signer_lease_expired/
    ]
]) {
    await test(
        "Relinquishment rejects " + name,
        async () => {
            const f = fixture();

            mutate(f);

            const before = { ...f.row };

            await assert.rejects(
                f.execute(),
                expected
            );

            assert.equal(f.calls.length, 1);
            assert.deepEqual(f.row, before);
        }
    );
}

await test("Malformed ownership token rejected", async () => {
    const f = fixture();

    f.reservation.token = "invalid";

    await assert.rejects(
        f.execute(),
        /invalid_signer_token/
    );

    assert.equal(f.calls.length, 0);
});

await test("Fenced update failure rejected", async () => {
    const f = fixture();

    f.state.affectedRows = 0;

    const before = { ...f.row };

    await assert.rejects(
        f.execute(),
        /signer_lease_relinquishment_failed/
    );

    assert.deepEqual(f.row, before);
});

await test("Unexpected multiple affected rows rejected", async () => {
    const f = fixture();

    f.state.affectedRows = 2;

    await assert.rejects(
        f.execute(),
        /signer_lease_relinquishment_failed/
    );
});

await test("Signer lookup failure propagates", async () => {
    const f = fixture();

    f.state.queryError =
        new Error("signer_lookup_failure");

    await assert.rejects(
        f.execute(),
        /signer_lookup_failure/
    );

    assert.equal(f.calls.length, 1);
});

await test("Lease update failure propagates", async () => {
    const f = fixture();

    f.state.updateError =
        new Error("lease_update_failure");

    const before = { ...f.row };

    await assert.rejects(
        f.execute(),
        /lease_update_failure/
    );

    assert.deepEqual(f.row, before);
});

await test("Repeated relinquishment cannot reuse old token", async () => {
    const f = fixture();

    await f.execute();

    await assert.rejects(
        f.execute(),
        /signer_ownership_lost/
    );

    assert.equal(f.calls.length, 3);

    assert.equal(f.row.active_payment_id, "2");
    assert.equal(f.row.reserved_nonce, "6");
});

await test("Old worker cannot relinquish successor lease", async () => {
    const f = fixture();

    await f.execute();

    f.row.lock_token =
        "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";

    f.row.lease_active = 1;

    const before = { ...f.row };

    await assert.rejects(
        f.execute(),
        /signer_ownership_lost/
    );

    assert.deepEqual(f.row, before);
});

await test("Relinquishment result excludes ownership token", async () => {
    const f = fixture();

    const r = await f.execute();

    assert.equal("token" in r, false);
    assert.equal("lock_token" in r, false);
    assert.equal("reservation" in r, false);

    assert.equal(
        JSON.stringify(r).includes(
            f.reservation.token
        ),
        false
    );
});

await test("Relinquishment result is immutable", async () => {
    const f = fixture();

    const r = await f.execute();

    assert.equal(Object.isFrozen(r), true);
});

console.log(
    "ALL " + passed +
    " LEASE RELINQUISHMENT TESTS PASSED"
);
