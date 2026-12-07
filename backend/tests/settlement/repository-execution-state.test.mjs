import fs from 'node:fs';

import {
    normalizeClearance
} from '../../lib/publication/security-clearance.js';

const stage = (() => {
        const directory = process.env.AR_SECURITY_TEST_STAGE;
        if (!directory) {
            throw new Error(
                "AR_SECURITY_TEST_STAGE missing: run tests/run-backend-regressions.sh"
            );
        }
        return directory;
    })();

import assert from "node:assert/strict";

import {
    createSettlementRepository
} from "../../lib/settlement/repository.js";

const author = "0x" + "11".repeat(20);
const reviewer = "0x" + "22".repeat(20);
const journal = "0x" + "33".repeat(20);
const ar = "0x" + "44".repeat(20);
const escrow = "0x" + "55".repeat(20);
const signer = "0x" + "66".repeat(20);
const hash = "0x" + "aa".repeat(32);

let passed = 0;

function fixture() {
    const contract = {
        id: "6",
        author_id: "14",
        reviewer_id: "16",
        journal_id: "7",
        submission_id: "10",
        agreed_eth: "0.07000000",
        contract_status: "active",
        settlement_status: "not_started",
        escrow_locked: 1,
        review_outcome: "acceptable"
    };

    const obligation = {
        id: "1",
        contract_id: "6",
        reviewer_journal_contract_id: "13",
        author_id: "14",
        reviewer_id: "16",
        journal_id: "7",
        chain_id: "11155111",
        escrow_address: escrow,
        author_wallet: author,
        contract_wei: "70000000000000000",
        ar_fee_wei: "1500000000000000",
        journal_basis_points: 1200,
        reviewer_wei: "60280000000000000",
        journal_wei: "8220000000000000",
        terms_source: "verified_legacy_contract",
        status: "ready",
        settled_at: null
    };

    function payment(id, role, wallet, amount) {
        return {
            id,
            obligation_id: "1",
            recipient_role: role,
            recipient_wallet: wallet,
            amount_wei: amount,
            payment_reason:
                role === "ar"
                    ? "ar_fee_contract_6"
                    : role + "_payment_contract_6",
            status: "pending",
            ledger_transaction_id: null,
            paid_at: null
        };
    }

    const prepared = JSON.parse(
        fs.readFileSync(
            stage + '/clearance-' + 'clean' +
            '-evidence.json',
            'utf8'
        )
    );

    const wallet = '0x' + '1'.repeat(40);

    const job = {
        id: '123',
        contract_id: '6',
        journal_id: '7',
        submission_id: '10',
        status: 'published',
        milestone: 'publication_verified',
        remote_submission_id: '101',
        remote_publication_id: '201',
        remote_galley_id: '301',
        remote_galley_file_id: '401',
        remote_issue_id: '501',
        remote_publication_url:
            'https://journal.example.org/article/view/101/version/201',
        remote_published_at: '2026-11-01 12:00:00',
        publication_verified_at: '2026-11-01 12:01:00',
        package_sha256:
            prepared.report.original.sha256,
        package_bytes:
            String(prepared.report.original.bytes)
    };

    const normalized = normalizeClearance(
        {
            ...job,
            id: Number(job.id),
            package_bytes: Number(job.package_bytes)
        },
        prepared
    );

    const clearance = {
        publication_job_id: job.id,
        ...normalized,
        original_bytes: String(normalized.original_bytes),
        candidate_bytes: String(normalized.candidate_bytes),
        approved_by_reviewer_id: null,
        approved_at: null
    };

    const evidence = {
        submissionId: job.remote_submission_id,
        publicationId: job.remote_publication_id,
        galleyId: job.remote_galley_id,
        issueId: job.remote_issue_id,
        publicationUrl: job.remote_publication_url,
        publishedAt: '2026-11-01T12:00:00Z',
        sha256: normalized.candidate_sha256,
        bytes: Number(normalized.candidate_bytes),

        publicProofVersion: 1,

        publicProof: {
            verified: true,
            published: true,
            publicationUrl: job.remote_publication_url,
            downloadUrl:
                'https://journal.example.org/article/download/101/version/201/301',
            sha256: normalized.candidate_sha256,
            bytes: Number(normalized.candidate_bytes)
        }
    };


    const state = {
        jobs: [job],
        clearances: [clearance],
        publicationEvents: [{
            event_data: JSON.stringify(evidence)
        }],
        contracts: [contract],
        obligations: [obligation],
        payments: [
            payment(
                "2", "reviewer", reviewer,
                obligation.reviewer_wei
            ),
            payment(
                "3", "journal", journal,
                obligation.journal_wei
            ),
            payment(
                "4", "ar", ar,
                obligation.ar_fee_wei
            )
        ],
        authors: [{ id: "14" }],
        signers: [],
        attempts: [],
        ledger: [],
        queries: []
    };

    const conn = {
        async execute(sql, params = []) {
            return this.query(sql, params);
        },

        async query(sql, params = []) {
            const q = sql.replace(/\s+/g, " ").trim();

            state.queries.push(q);

            if (q.startsWith("INSERT INTO settlement_signers")) {
                const [chainId, address] = params;

                if (!state.signers.some(s =>
                    s.chain_id === chainId &&
                    s.signer_address === address
                )) {
                    state.signers.push({
                        chain_id: chainId,
                        signer_address: address,
                        active_payment_id: null,
                        reserved_nonce: null,
                        lock_token: null,
                        lease_active: 0,
                        blocked: 0
                    });
                }

                return [{ affectedRows: 1 }, []];
            }

            if (q.startsWith("UPDATE settlement_signers")) {
                const [
                    paymentId,
                    nonce,
                    token,
                    leaseSeconds,
                    chainId,
                    address
                ] = params;

                const row = state.signers.find(s =>
                    s.chain_id === chainId &&
                    s.signer_address === address
                );

                assert.ok(row);
                assert.ok(leaseSeconds >= 30);
                assert.ok(leaseSeconds <= 3600);

                Object.assign(row, {
                    active_payment_id: paymentId,
                    reserved_nonce: nonce,
                    lock_token: token,
                    lease_active: 1
                });

                return [{ affectedRows: 1 }, []];
            }

            if (q.startsWith("UPDATE settlement_payments")) {
                const row = state.payments.find(
                    p => p.id === params[0]
                );

                assert.ok(row);
                row.status = "executing";

                return [{ affectedRows: 1 }, []];
            }

            if (q.startsWith("UPDATE settlement_obligations")) {
                const row = state.obligations.find(
                    o => o.id === params[0]
                );

                assert.ok(row);
                row.status = "settling";

                return [{ affectedRows: 1 }, []];
            }

            assert.match(q, /^SELECT /);

            // Nonlocking author discovery precedes
            // acquisition of the author row lock.

            if (
                q.includes("FROM settlement_obligations") &&
                !q.endsWith("FOR UPDATE")
            ) {
                assert.deepEqual(params, ["6"]);

                return [
                    state.obligations.map(o => ({
                        author_id: o.author_id
                    })),
                    []
                ];
            }

            assert.match(q, /FOR UPDATE$/);

            if (q.includes("FROM authors")) {
                return [
                    structuredClone(
                        state.authors.filter(
                            a => a.id === params[0]
                        )
                    ),
                    []
                ];
            }

            let rows;

            if (q.includes(
                "FROM author_reviewer_contracts"
            )) {
                assert.deepEqual(params, ["6"]);
                rows = state.contracts;

            } else if (q.includes(
                "FROM publication_jobs"
            )) {
                assert.deepEqual(params, ["6"]);
                rows = state.jobs;

            } else if (q.includes(
                "FROM publication_security_clearances"
            )) {
                assert.deepEqual(params, [123]);
                rows = state.clearances;

            } else if (q.includes(
                "FROM publication_job_events"
            )) {
                assert.deepEqual(params, [123]);
                assert.match(q, /publication_confirmed/);
                assert.match(q, /publication_verified/);
                rows = state.publicationEvents;

            } else if (q.includes(
                "FROM settlement_obligations"
            )) {
                assert.deepEqual(params, ["6"]);
                rows = state.obligations;

            } else if (q.includes(
                "FROM settlement_payments"
            )) {
                assert.deepEqual(params, ["1"]);
                rows = state.payments;

            } else if (q.includes(
                "FROM settlement_signers"
            )) {
                if (q.includes("WHERE active_payment_id = ?")) {
                    rows = state.signers.filter(
                        s => s.active_payment_id === params[0]
                    );
                } else {
                    assert.equal(params.length, 2);

                    rows = state.signers.filter(s =>
                        s.chain_id === params[0] &&
                        s.signer_address === params[1]
                    );
                }

            } else if (q.includes(
                "FROM author_escrow_transactions"
            )) {
                assert.equal(params.length, 1);

                rows = state.ledger.filter(
                    row => row.tx_hash === params[0]
                );

            } else if (q.includes(
                "FROM settlement_transaction_attempts"
            )) {
                rows = state.attempts.filter(
                    a => a.payment_id === params[0]
                );

            } else {
                throw new Error(
                    "Unexpected query: " + q
                );
            }

            return [structuredClone(rows), []];
        }
    };

    const repository = createSettlementRepository({
        async getConnection() {
            throw new Error(
                "Unexpected real database connection"
            );
        }
    });

    function read() {
        return repository.getSettlementExecutionState(
            conn, "6"
        );
    }

    function executing(index = 0, status = null) {
        const p = state.payments[index];

        obligation.status = "settling";
        p.status = "executing";

        state.signers.push({
            active_payment_id: p.id,
            chain_id: "11155111",
            signer_address: signer,
            reserved_nonce: "6",
            lease_active: 0,
            blocked: 0
        });

        if (status !== null) {
            state.attempts.push({
                id: p.id,
                payment_id: p.id,
                attempt_number: 1,
                chain_id: "11155111",
                signer_address: signer,
                nonce: "6",
                tx_hash: hash,
                status
            });
        }
    }

    function paid(index) {
        const p = state.payments[index];

        obligation.status = "settling";
        p.status = "paid";
        p.ledger_transaction_id =
            String(37 + index);
        p.paid_at = "2026-11-29 18:00:00";

        state.attempts.push({
            id: p.id,
            payment_id: p.id,
            attempt_number: 1,
            chain_id: "11155111",
            signer_address: signer,
            nonce: String(6 + index),
            tx_hash: "0x" +
                ["aa", "bb", "cc"][index].repeat(32),
            status: "finalized",
            receipt_block_number: "100",
            receipt_block_hash: "0x" + "ab".repeat(32),
            finalized_block_number: "120",
            finalized_block_hash: "0x" + "cd".repeat(32),
            receipt_log_index: 0,
            gas_used: "44434",
            effective_gas_price_wei: "971508417"
        });

        const amount = BigInt(p.amount_wei);

        function exactEth(wei) {
            const negative = wei < 0n;
            const absolute = negative ? -wei : wei;

            const digits = absolute
                .toString()
                .padStart(19, "0");

            return (
                (negative ? "-" : "") +
                digits.slice(0, -18) +
                "." +
                digits.slice(-18)
            );
        }

        state.ledger.push({
            id: p.ledger_transaction_id,
            author_id: obligation.author_id,
            transaction_type: {
                reviewer: "reviewer_payment",
                journal: "journal_payment",
                ar: "ar_payment"
            }[p.recipient_role],
            source_table: "author_reviewer_contracts",
            source_id: contract.id,
            debit_eth: exactEth(amount),
            credit_eth: exactEth(0n),
            gross_eth: exactEth(amount),
            gas_eth: exactEth(
                44434n * 971508417n
            ),
            lock_delta_eth: exactEth(-amount),
            tx_hash: state.attempts.at(-1).tx_hash,
            wallet_address: p.recipient_wallet
        });
    }

    function zeroJournal() {
        obligation.journal_basis_points = 0;
        obligation.journal_wei = "0";
        obligation.reviewer_wei =
            "68500000000000000";

        state.payments[0].amount_wei =
            obligation.reviewer_wei;

        state.payments[1].amount_wei = "0";
        state.payments[1].status = "not_required";
    }

    async function reserve(overrides = {}) {
        const input = {
            contractId: "6",
            obligationId: "1",
            paymentId: "2",
            chainId: "11155111",
            signerAddress: signer,
            nonce: "6",
            expectedAction: "reserve",
            leaseSeconds: 300,
            ...overrides
        };

        const snapshot = structuredClone(state);

        try {
            return await repository.reserveExecutionPayment(
                conn,
                input
            );
        } catch (error) {
            // Simulate transactional rollback.
            for (const key of [
                "contracts",
                "obligations",
                "payments",
                "signers",
                "attempts"
            ]) {
                state[key].splice(
                    0,
                    state[key].length,
                    ...snapshot[key]
                );
            }

            throw error;
        }
    }

    return {
        state,
        contract,
        obligation,
        read,
        reserve,
        executing,
        paid,
        zeroJournal
    };
}

async function test(name, fn) {
    await fn();
    passed++;
    console.log("PASS: " + name);
}

async function expectAction(
    f, action, reason, paymentId
) {
    const r = await f.read();

    assert.equal(r.action, action);
    assert.equal(r.reason, reason);

    if (paymentId !== undefined) {
        assert.equal(r.paymentId, paymentId);
    }

    return r;
}

async function blocked(name, mutate, reason) {
    await test(name, async () => {
        const f = fixture();
        mutate(f);
        await expectAction(f, "blocked", reason);
    });
}

await test("Awaiting publication requires authorization", async () => {
    const f = fixture();
    f.obligation.status = "awaiting_publication";

    await expectAction(
        f, "authorize",
        "execution_awaiting_publication"
    );
});

await test("Reviewer payment selected first", async () => {
    await expectAction(
        fixture(), "reserve",
        "execution_next_pending_payment", "2"
    );
});

await test("Payment priority independent of row order", async () => {
    const f = fixture();
    f.state.payments.reverse();

    await expectAction(
        f, "reserve",
        "execution_next_pending_payment", "2"
    );
});

await test("Journal follows paid reviewer", async () => {
    const f = fixture();
    f.paid(0);

    await expectAction(
        f, "reserve",
        "execution_next_pending_payment", "3"
    );
});

await test("AR follows paid reviewer and journal", async () => {
    const f = fixture();
    f.paid(0);
    f.paid(1);

    await expectAction(
        f, "reserve",
        "execution_next_pending_payment", "4"
    );
});

await test("All payments recorded requires completion", async () => {
    const f = fixture();
    f.paid(0);
    f.paid(1);
    f.paid(2);

    await expectAction(
        f, "complete",
        "execution_all_payments_recorded"
    );
});

await test("Settled contract requires completion verification", async () => {
    const f = fixture();
    f.paid(0);
    f.paid(1);
    f.paid(2);

    f.obligation.status = "settled";
    f.obligation.settled_at =
        "2026-11-29 18:00:00";

    f.contract.contract_status = "fulfilled";
    f.contract.settlement_status = "complete";
    f.contract.escrow_locked = 0;

    await expectAction(
        f, "verify_completion",
        "execution_already_settled"
    );
});

await test("Reservation without transaction recovered", async () => {
    const f = fixture();
    f.executing();

    const r = await expectAction(
        f, "recover",
        "execution_reserved_without_transaction", "2"
    );

    assert.equal(r.nonce, "6");
    assert.equal(r.signerAddress, signer);
    assert.equal(r.attemptId, null);
    assert.equal(r.txHash, null);
});

for (const status of [
    "signed", "broadcast", "confirmed"
]) {
    await test(
        "Recover persisted " + status + " transaction",
        async () => {
            const f = fixture();
            f.executing(0, status);

            const r = await expectAction(
                f, "recover",
                "execution_persisted_transaction", "2"
            );

            assert.equal(r.attemptStatus, status);
            assert.equal(r.txHash, hash);
            assert.equal(r.nonce, "6");
        }
    );
}

await test("Active lease prevents worker takeover", async () => {
    const f = fixture();
    f.executing(0, "signed");
    f.state.signers[0].lease_active = 1;

    await expectAction(
        f, "wait",
        "execution_signer_lease_active", "2"
    );
});

await test("Executing payment takes priority over pending", async () => {
    const f = fixture();
    f.executing(1, "broadcast");

    await expectAction(
        f, "recover",
        "execution_persisted_transaction", "3"
    );
});

await test("Zero commission skipped", async () => {
    const f = fixture();
    f.zeroJournal();
    f.paid(0);

    await expectAction(
        f, "reserve",
        "execution_next_pending_payment", "4"
    );
});

await test("Zero commission permits completion", async () => {
    const f = fixture();
    f.zeroJournal();
    f.paid(0);
    f.paid(2);

    await expectAction(
        f, "complete",
        "execution_all_payments_recorded"
    );
});

await test("Unacceptable review permits settlement", async () => {
    const f = fixture();
    f.contract.review_outcome = "unacceptable";

    await expectAction(
        f, "reserve",
        "execution_next_pending_payment", "2"
    );
});

await blocked(
    "Missing contract blocked",
    f => f.state.contracts = [],
    "execution_contract_missing"
);

await blocked(
    "Missing obligation blocked",
    f => f.state.obligations = [],
    "execution_obligation_missing"
);

await blocked(
    "Wrong author blocked",
    f => f.contract.author_id = "99",
    "execution_contract_identity_mismatch"
);

await blocked(
    "Wrong reviewer blocked",
    f => f.contract.reviewer_id = "99",
    "execution_contract_identity_mismatch"
);

await blocked(
    "Wrong journal blocked",
    f => f.contract.journal_id = "99",
    "execution_contract_identity_mismatch"
);

await blocked(
    "Wrong contract amount blocked",
    f => f.contract.agreed_eth = "0.08000000",
    "execution_contract_identity_mismatch"
);

await blocked(
    "Cancelled contract blocked",
    f => f.contract.contract_status = "cancelled",
    "execution_contract_not_reserved"
);

await blocked(
    "Unlocked escrow blocked",
    f => f.contract.escrow_locked = 0,
    "execution_contract_not_reserved"
);

await blocked(
    "Legacy partial settlement blocked",
    f => f.contract.settlement_status =
        "journal_pending",
    "execution_contract_not_reserved"
);

await blocked(
    "Missing review outcome blocked",
    f => f.contract.review_outcome = null,
    "execution_review_not_completed"
);

await blocked(
    "Blocked obligation rejected",
    f => f.obligation.status = "blocked",
    "execution_obligation_not_executable"
);

await blocked(
    "Premature executing payment blocked",
    f => {
        f.executing();
        f.obligation.status = "awaiting_publication";
    },
    "execution_premature_payment_state"
);

await blocked(
    "Blocked payment rejected",
    f => f.state.payments[0].status = "blocked",
    "execution_payment_blocked"
);

await blocked(
    "Pending payment with reservation blocked",
    f => {
        f.executing();
        f.state.payments[0].status = "pending";
    },
    "execution_pending_state_inconsistent"
);

await blocked(
    "Pending payment with transaction blocked",
    f => {
        f.executing(0, "signed");
        f.state.signers = [];
        f.state.payments[0].status = "pending";
    },
    "execution_pending_state_inconsistent"
);

await blocked(
    "Executing payment without reservation blocked",
    f => {
        f.executing();
        f.state.signers = [];
    },
    "execution_reservation_missing"
);

await blocked(
    "Blocked signer rejected",
    f => {
        f.executing();
        f.state.signers[0].blocked = 1;
    },
    "execution_reservation_invalid"
);

await blocked(
    "Wrong signer chain blocked",
    f => {
        f.executing();
        f.state.signers[0].chain_id = "1";
    },
    "execution_reservation_invalid"
);

await blocked(
    "Invalid reserved nonce blocked",
    f => {
        f.executing();
        f.state.signers[0].reserved_nonce = "-1";
    },
    "execution_reservation_invalid"
);

await blocked(
    "Wrong attempt nonce blocked",
    f => {
        f.executing(0, "signed");
        f.state.attempts[0].nonce = "7";
    },
    "execution_attempt_inconsistent"
);

await blocked(
    "Wrong attempt signer blocked",
    f => {
        f.executing(0, "signed");
        f.state.attempts[0].signer_address = author;
    },
    "execution_attempt_inconsistent"
);

await blocked(
    "Wrong attempt chain blocked",
    f => {
        f.executing(0, "signed");
        f.state.attempts[0].chain_id = "1";
    },
    "execution_attempt_inconsistent"
);

await blocked(
    "Malformed transaction hash blocked",
    f => {
        f.executing(0, "signed");
        f.state.attempts[0].tx_hash = "invalid";
    },
    "execution_attempt_inconsistent"
);

await blocked(
    "Unexpected attempt number blocked",
    f => {
        f.executing(0, "signed");
        f.state.attempts[0].attempt_number = 2;
    },
    "execution_attempt_inconsistent"
);

for (const status of [
    "reverted", "superseded", "blocked", "finalized"
]) {
    await blocked(
        "Executing payment with " + status + " attempt blocked",
        f => f.executing(0, status),
        "execution_attempt_inconsistent"
    );
}

await blocked(
    "Multiple attempts blocked",
    f => {
        f.executing(0, "signed");
        f.state.attempts.push({
            ...f.state.attempts[0],
            id: "99"
        });
    },
    "execution_multiple_reservations_or_attempts"
);

await blocked(
    "Multiple signer reservations blocked",
    f => {
        f.executing();
        f.state.signers.push({
            ...f.state.signers[0]
        });
    },
    "execution_multiple_reservations_or_attempts"
);

await blocked(
    "Multiple executing payments blocked",
    f => {
        f.executing(0);
        f.executing(1);
    },
    "execution_multiple_active_payments"
);

await blocked(
    "Paid payment without attempt blocked",
    f => {
        f.paid(0);
        f.state.attempts = [];
    },
    "execution_paid_state_inconsistent"
);

await blocked(
    "Paid payment without finality blocked",
    f => {
        f.paid(0);
        f.state.attempts[0].status = "broadcast";
    },
    "execution_paid_state_inconsistent"
);

await blocked(
    "Paid payment retaining signer blocked",
    f => {
        f.executing();
        f.paid(0);
    },
    "execution_paid_state_inconsistent"
);

await blocked(
    "Zero payment with transaction blocked",
    f => {
        f.zeroJournal();
        f.state.attempts.push({
            id: "99",
            payment_id: "3",
            status: "signed"
        });
    },
    "execution_zero_payment_inconsistent"
);

await blocked(
    "Contradictory settled contract blocked",
    f => {
        f.paid(0);
        f.paid(1);
        f.paid(2);
        f.obligation.status = "settled";
    },
    "execution_settled_state_inconsistent"
);

await test("Execution reader is read-only", async () => {
    const f = fixture();

    const snapshot = structuredClone({
        ...f.state,
        queries: []
    });

    await f.read();

    assert.deepEqual(
        { ...f.state, queries: [] },
        snapshot
    );

    assert.ok(
        f.state.queries.every(
            q => q.startsWith("SELECT ")
        )
    );
});

await test("Author locked before contract, obligation, payment and signer", async () => {
    const f = fixture();
    await f.read();

    // Distinguish nonlocking discovery from
    // actual database row-lock acquisition.

    const lockedQueries = f.state.queries.filter(
        q => q.endsWith("FOR UPDATE")
    );

    const lockPosition = table =>
        lockedQueries.findIndex(
            q => q.includes("FROM " + table)
        );

    const authorLock = lockPosition("authors");

    const contractLock =
        lockPosition("author_reviewer_contracts");

    const obligationLock =
        lockPosition("settlement_obligations");

    const paymentLock =
        lockPosition("settlement_payments");

    const signerLock =
        lockPosition("settlement_signers");

    for (const index of [
        authorLock,
        contractLock,
        obligationLock,
        paymentLock,
        signerLock
    ]) {
        assert.ok(index >= 0);
    }

    assert.ok(authorLock < contractLock);
    assert.ok(contractLock < obligationLock);
    assert.ok(obligationLock < paymentLock);
    assert.ok(paymentLock < signerLock);

    assert.ok(
        lockPosition("settlement_obligations") <
        lockPosition("settlement_payments")
    );

    assert.ok(
        lockPosition("settlement_payments") <
        lockPosition("settlement_signers")
    );

    assert.ok(
        lockPosition("settlement_signers") <
        lockPosition("settlement_transaction_attempts")
    );
});

await test("Execution result immutable", async () => {
    const r = await fixture().read();
    assert.equal(Object.isFrozen(r), true);
});

await test("Repeated reads produce identical results", async () => {
    const f = fixture();
    f.executing(0, "broadcast");

    assert.deepEqual(
        await f.read(),
        await f.read()
    );
});

await test("Recovery result excludes sensitive transaction data", async () => {
    const f = fixture();
    f.executing(0, "signed");

    f.state.signers[0].lock_token = "private-token";
    f.state.attempts[0].signed_transaction =
        "private-signed-transaction";

    const r = await f.read();
    const serialized = JSON.stringify(r);

    assert.equal("token" in r, false);
    assert.equal("signedTransaction" in r, false);
    assert.equal(
        serialized.includes("private-token"), false
    );
    assert.equal(
        serialized.includes("private-signed-transaction"),
        false
    );
});


// GUARDED RESERVATION TESTS

function financialSnapshot(f) {
    return structuredClone({
        contracts: f.state.contracts,
        obligations: f.state.obligations,
        payments: f.state.payments,
        signers: f.state.signers,
        attempts: f.state.attempts
    });
}

async function expectReservationRetry(f, overrides = {}) {
    const before = financialSnapshot(f);

    const r = await f.reserve(overrides);

    assert.equal(r.action, "retry");
    assert.equal(r.reason, "execution_state_changed");
    assert.deepEqual(financialSnapshot(f), before);

    assert.ok(
        f.state.queries.every(
            q => q.startsWith("SELECT ")
        )
    );

    return r;
}

await test("Guarded reservation selects reviewer", async () => {
    const f = fixture();
    const r = await f.reserve();

    assert.equal(r.action, "reserved");
    assert.equal(r.reason, "execution_payment_reserved");

    const reservation = r.reservation;

    assert.equal(reservation.contractId, "6");
    assert.equal(reservation.obligationId, "1");
    assert.equal(reservation.paymentId, "2");
    assert.equal(reservation.chainId, "11155111");
    assert.equal(reservation.signerAddress, signer);
    assert.equal(reservation.nonce, "6");
    assert.equal(reservation.recoveryRequired, false);

    assert.match(
        reservation.token,
        /^[a-f0-9-]{36}$/
    );

    assert.equal(
        f.state.payments[0].status,
        "executing"
    );

    assert.equal(
        f.state.obligations[0].status,
        "settling"
    );

    assert.equal(
        f.state.signers[0].active_payment_id,
        "2"
    );

    assert.equal(f.state.attempts.length, 0);
});

await test("Guarded reservation preserves other payments", async () => {
    const f = fixture();

    const before = structuredClone(
        f.state.payments.slice(1)
    );

    await f.reserve();

    assert.deepEqual(
        f.state.payments.slice(1),
        before
    );
});

await test("Guarded reservation rechecks state before writes", async () => {
    const f = fixture();
    await f.reserve();

    const queries = f.state.queries;

    const firstWrite = queries.findIndex(
        q => !q.startsWith("SELECT ")
    );

    assert.ok(firstWrite > 0);

    assert.ok(
        queries.slice(0, firstWrite).some(
            q => q.includes(
                "FROM settlement_transaction_attempts"
            )
        )
    );

    // Author discovery must precede row locking.
    assert.match(
        queries[0],
        /FROM settlement_obligations/
    );

    assert.ok(
        !queries[0].endsWith("FOR UPDATE")
    );

    const locksBeforeWrite = queries
        .slice(0, firstWrite)
        .filter(q => q.endsWith("FOR UPDATE"));

    assert.ok(locksBeforeWrite.length >= 6);

    assert.match(
        locksBeforeWrite[0],
        /FROM authors WHERE/
    );

    assert.match(
        locksBeforeWrite[1],
        /FROM author_reviewer_contracts/
    );

    const expectedTables = [
        "authors",
        "author_reviewer_contracts",
        "settlement_obligations",
        "settlement_payments",
        "settlement_signers",
        "settlement_transaction_attempts"
    ];

    let previous = -1;

    for (const table of expectedTables) {
        const current = locksBeforeWrite.findIndex(
            q => q.includes("FROM " + table + " ")
        );

        assert.ok(
            current > previous,
            "Incorrect pre-write lock order: " + table
        );

        previous = current;
    }
});

await test("Repeated reservation returns retry", async () => {
    const f = fixture();
    await f.reserve();

    const before = financialSnapshot(f);
    const r = await f.reserve();

    assert.equal(r.action, "retry");
    assert.deepEqual(financialSnapshot(f), before);
});

await test("Guarded recovery preserves original nonce", async () => {
    const f = fixture();
    f.executing(0, "signed");

    f.state.signers[0].lock_token = "old-token";

    const originalAttempt = structuredClone(
        f.state.attempts[0]
    );

    const r = await f.reserve({
        expectedAction: "recover"
    });

    assert.equal(r.action, "reserved");

    assert.equal(
        r.reason,
        "execution_reservation_recovered"
    );

    assert.equal(
        r.reservation.recoveryRequired,
        true
    );

    assert.equal(r.reservation.nonce, "6");

    assert.notEqual(
        r.reservation.token,
        "old-token"
    );

    assert.deepEqual(
        f.state.attempts[0],
        originalAttempt
    );
});

await test("Reservation without signed transaction recovered", async () => {
    const f = fixture();
    f.executing();

    const r = await f.reserve({
        expectedAction: "recover"
    });

    assert.equal(r.action, "reserved");
    assert.equal(r.reservation.recoveryRequired, true);
    assert.equal(f.state.attempts.length, 0);
});

await test("Stale pending selection returns retry", async () => {
    const f = fixture();
    f.paid(0);

    await expectReservationRetry(f);
});

await test("Wrong selected payment returns retry", async () => {
    await expectReservationRetry(
        fixture(),
        { paymentId: "3" }
    );
});

await test("Wrong obligation returns retry", async () => {
    await expectReservationRetry(
        fixture(),
        { obligationId: "99" }
    );
});

await test("Wrong chain returns retry", async () => {
    await expectReservationRetry(
        fixture(),
        { chainId: "1" }
    );
});

await test("Premature reservation returns retry", async () => {
    const f = fixture();
    f.obligation.status = "awaiting_publication";

    await expectReservationRetry(f);
});

await test("Blocked obligation prevents reservation", async () => {
    const f = fixture();
    f.obligation.status = "blocked";

    await expectReservationRetry(f);
});

await test("Active lease prevents recovery takeover", async () => {
    const f = fixture();
    f.executing(0, "broadcast");

    f.state.signers[0].lease_active = 1;

    await expectReservationRetry(f, {
        expectedAction: "recover"
    });
});

await test("Stale recovery request returns retry", async () => {
    const f = fixture();
    f.paid(0);

    await expectReservationRetry(f, {
        expectedAction: "recover"
    });
});

await test("Recovery with wrong signer rejected", async () => {
    const f = fixture();
    f.executing(0, "signed");

    const before = financialSnapshot(f);

    await assert.rejects(
        f.reserve({
            expectedAction: "recover",
            signerAddress: author
        }),
        /execution_recovery_identity_mismatch/
    );

    assert.deepEqual(financialSnapshot(f), before);
});

await test("Recovery with wrong nonce rejected", async () => {
    const f = fixture();
    f.executing(0, "signed");

    const before = financialSnapshot(f);

    await assert.rejects(
        f.reserve({
            expectedAction: "recover",
            nonce: "7"
        }),
        /execution_recovery_identity_mismatch/
    );

    assert.deepEqual(financialSnapshot(f), before);
});

await test("Invalid reservation action rejected", async () => {
    const f = fixture();

    await assert.rejects(
        f.reserve({
            expectedAction: "complete"
        }),
        /invalid_expected_execution_action/
    );

    assert.deepEqual(f.state.queries, []);
});

await test("Invalid new nonce rejected", async () => {
    const f = fixture();
    const before = financialSnapshot(f);

    await assert.rejects(
        f.reserve({ nonce: "-1" }),
        /invalid_signer_nonce/
    );

    assert.deepEqual(financialSnapshot(f), before);
});

await test("Invalid lease duration rejected", async () => {
    const f = fixture();
    const before = financialSnapshot(f);

    await assert.rejects(
        f.reserve({ leaseSeconds: 10 }),
        /invalid_signer_lease/
    );

    assert.deepEqual(financialSnapshot(f), before);
});

await test("Signer reserved by another contract rejected", async () => {
    const f = fixture();

    f.state.signers.push({
        chain_id: "11155111",
        signer_address: signer,
        active_payment_id: "99",
        reserved_nonce: "5",
        lease_active: 0,
        blocked: 0
    });

    const before = financialSnapshot(f);

    await assert.rejects(
        f.reserve(),
        /signer_payment_unresolved/
    );

    assert.deepEqual(financialSnapshot(f), before);
});

await test("Globally blocked signer rejected", async () => {
    const f = fixture();

    f.state.signers.push({
        chain_id: "11155111",
        signer_address: signer,
        active_payment_id: null,
        reserved_nonce: null,
        lease_active: 0,
        blocked: 1
    });

    const before = financialSnapshot(f);

    await assert.rejects(
        f.reserve(),
        /signer_blocked/
    );

    assert.deepEqual(financialSnapshot(f), before);
});

await test("Guarded reservation result immutable", async () => {
    const r = await fixture().reserve();

    assert.equal(Object.isFrozen(r), true);
    assert.equal(
        Object.isFrozen(r.reservation),
        true
    );
});

await test("Guarded retry result immutable", async () => {
    const r = await fixture().reserve({
        paymentId: "3"
    });

    assert.equal(Object.isFrozen(r), true);
});


// DURABLE RESTART INTEGRITY TESTS

const restartCorruptions = [
    [
        "Missing ledger record",
        f => { f.state.ledger = []; }
    ],
    [
        "Duplicate ledger record",
        f => {
            f.state.ledger.push(
                structuredClone(f.state.ledger[0])
            );
        }
    ],
    [
        "Wrong ledger identifier",
        f => { f.state.ledger[0].id = "999"; }
    ],
    [
        "Wrong ledger author",
        f => { f.state.ledger[0].author_id = "999"; }
    ],
    [
        "Wrong ledger transaction type",
        f => {
            f.state.ledger[0].transaction_type =
                "journal_payment";
        }
    ],
    [
        "Wrong ledger source table",
        f => {
            f.state.ledger[0].source_table = "authors";
        }
    ],
    [
        "Wrong ledger contract",
        f => { f.state.ledger[0].source_id = "999"; }
    ],
    [
        "Wrong ledger recipient",
        f => { f.state.ledger[0].wallet_address = ar; }
    ],
    [
        "Wrong ledger transaction hash",
        f => {
            f.state.ledger[0].tx_hash =
                "0x" + "ff".repeat(32);
        }
    ],
    [
        "One wei debit discrepancy",
        f => {
            f.state.ledger[0].debit_eth =
                "0.060280000000000001";
        }
    ],
    [
        "Unexpected ledger credit",
        f => {
            f.state.ledger[0].credit_eth =
                "0.000000000000000001";
        }
    ],
    [
        "One wei gross discrepancy",
        f => {
            f.state.ledger[0].gross_eth =
                "0.060279999999999999";
        }
    ],
    [
        "Wrong lock reduction",
        f => {
            f.state.ledger[0].lock_delta_eth =
                "-0.060279999999999999";
        }
    ],
    [
        "Wrong gas expenditure",
        f => {
            f.state.ledger[0].gas_eth =
                "0.000000000000000001";
        }
    ],
    [
        "Missing receipt block",
        f => {
            f.state.attempts[0].receipt_block_number =
                null;
        }
    ],
    [
        "Malformed receipt hash",
        f => {
            f.state.attempts[0].receipt_block_hash =
                "invalid";
        }
    ],
    [
        "Missing finality anchor",
        f => {
            f.state.attempts[0].finalized_block_number =
                null;
        }
    ],
    [
        "Finality precedes receipt",
        f => {
            f.state.attempts[0].finalized_block_number =
                "99";
        }
    ],
    [
        "Conflicting same-height finality",
        f => {
            f.state.attempts[0].finalized_block_number =
                "100";
        }
    ],
    [
        "Invalid receipt log index",
        f => {
            f.state.attempts[0].receipt_log_index = -1;
        }
    ],
    [
        "Zero gas consumption",
        f => { f.state.attempts[0].gas_used = "0"; }
    ],
    [
        "Malformed effective gas price",
        f => {
            f.state.attempts[0].effective_gas_price_wei =
                "invalid";
        }
    ]
];

for (const [label, corrupt] of restartCorruptions) {
    await test(
        "Restart integrity: " + label,
        async () => {
            const f = fixture();

            f.paid(0);
            corrupt(f);

            const before = structuredClone({
                ...f.state,
                queries: []
            });

            await assert.rejects(
                f.read(),
                /completion_(finality_evidence_invalid|ledger_count_mismatch|ledger_integrity_mismatch)/
            );

            assert.deepEqual(
                { ...f.state, queries: [] },
                before
            );

            assert.ok(
                f.state.queries.every(
                    q => q.startsWith("SELECT ")
                )
            );

            // Even a caller supplying the expected
            // next payment cannot bypass verification.

            await assert.rejects(
                f.reserve({
                    paymentId: "3"
                }),
                /completion_(finality_evidence_invalid|ledger_count_mismatch|ledger_integrity_mismatch)/
            );

            assert.deepEqual(
                { ...f.state, queries: [] },
                before
            );

            assert.ok(
                f.state.queries.every(
                    q => q.startsWith("SELECT ")
                )
            );
        }
    );
}

await test(
    "Restart integrity: valid reviewer permits journal",
    async () => {
        const f = fixture();

        f.paid(0);

        const r = await f.read();

        assert.equal(r.action, "reserve");
        assert.equal(r.paymentId, "3");

        assert.ok(
            f.state.queries.some(
                q => q.includes(
                    "FROM author_escrow_transactions"
                )
            )
        );
    }
);

await test(
    "Restart integrity: valid reviewer and journal permit AR",
    async () => {
        const f = fixture();

        f.paid(0);
        f.paid(1);

        const r = await f.read();

        assert.equal(r.action, "reserve");
        assert.equal(r.paymentId, "4");

        assert.equal(
            f.state.queries.filter(
                q => q.includes(
                    "FROM author_escrow_transactions"
                )
            ).length,
            2
        );
    }
);

await test(
    "Restart integrity: corrupt journal prevents AR payment",
    async () => {
        const f = fixture();

        f.paid(0);
        f.paid(1);

        f.state.ledger[1].gas_eth =
            "0.000000000000000001";

        await assert.rejects(
            f.read(),
            /completion_ledger_integrity_mismatch/
        );

        assert.ok(
            f.state.queries.every(
                q => q.startsWith("SELECT ")
            )
        );
    }
);

await test(
    "Restart integrity: all valid payments permit completion",
    async () => {
        const f = fixture();

        f.paid(0);
        f.paid(1);
        f.paid(2);

        const r = await f.read();

        assert.equal(r.action, "complete");

        assert.equal(
            f.state.queries.filter(
                q => q.includes(
                    "FROM author_escrow_transactions"
                )
            ).length,
            3
        );
    }
);

await test(
    "Restart integrity: missing author prevents execution",
    async () => {
        const f = fixture();

        f.state.authors = [];

        const r = await f.read();

        assert.equal(r.action, "blocked");
        assert.equal(r.reason, "execution_author_missing");

        assert.ok(
            f.state.queries.every(
                q => q.startsWith("SELECT ")
            )
        );
    }
);

// Publication evidence must be enforced by the actual
// guarded reservation path, not just by a standalone test.

for (const [name, corrupt, expected] of [
    [
        "Missing publication",
        f => { f.state.jobs = []; },
        /payment_publication_missing/
    ],
    [
        "Missing security clearance",
        f => { f.state.clearances = []; },
        /security_clearance_missing/
    ],
    [
        "Missing publication confirmation",
        f => { f.state.publicationEvents = []; },
        /publication_confirmation_evidence_missing_or_duplicate/
    ],
    [
        "Duplicate publication confirmation",
        f => {
            f.state.publicationEvents.push(
                structuredClone(f.state.publicationEvents[0])
            );
        },
        /publication_confirmation_evidence_missing_or_duplicate/
    ],
    [
        "Corrupted publication checksum",
        f => {
            const event = JSON.parse(
                f.state.publicationEvents[0].event_data
            );

            event.sha256 = "f".repeat(64);

            f.state.publicationEvents[0].event_data =
                JSON.stringify(event);
        },
        /published_candidate_checksum_mismatch/
    ],
    [
        "Missing public proof",
        f => {
            const event = JSON.parse(
                f.state.publicationEvents[0].event_data
            );

            delete event.publicProof;

            f.state.publicationEvents[0].event_data =
                JSON.stringify(event);
        },
        /publication_public_proof_missing/
    ]
]) {
    await test(
        name + " prevents new reservation",
        async () => {
            const f = fixture();

            corrupt(f);

            const before = financialSnapshot(f);

            await assert.rejects(
                f.reserve(),
                expected
            );

            assert.deepEqual(
                financialSnapshot(f),
                before
            );

            assert.ok(
                f.state.queries.every(
                    q => q.startsWith("SELECT ")
                )
            );
        }
    );
}

await test(
    "Existing signed transaction remains recoverable",
    async () => {
        const f = fixture();

        f.executing(0, "signed");

        f.state.clearances = [];
        f.state.publicationEvents = [];

        const before = structuredClone(f.state.attempts);

        const result = await f.reserve({
            expectedAction: "recover"
        });

        assert.equal(result.action, "reserved");

        assert.equal(
            result.reservation.recoveryRequired,
            true
        );

        assert.deepEqual(f.state.attempts, before);
    }
);

await test(
    "Later journal payment requires publication evidence",
    async () => {
        const f = fixture();

        f.paid(0);
        f.state.clearances = [];

        const before = financialSnapshot(f);

        await assert.rejects(
            f.reserve({
                paymentId: "3"
            }),
            /security_clearance_missing/
        );

        assert.deepEqual(financialSnapshot(f), before);
    }
);

await test(
    "Later AR payment requires publication evidence",
    async () => {
        const f = fixture();

        f.paid(0);
        f.paid(1);
        f.state.publicationEvents = [];

        const before = financialSnapshot(f);

        await assert.rejects(
            f.reserve({
                paymentId: "4"
            }),
            /publication_confirmation_evidence_missing_or_duplicate/
        );

        assert.deepEqual(financialSnapshot(f), before);
    }
);

console.log(
    "ALL " + passed +
    " EXECUTION-STATE AND GUARDED RESERVATION TESTS PASSED"
);

