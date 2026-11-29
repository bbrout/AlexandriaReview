import assert from "node:assert/strict";

import {
    createSettlementRepository
} from "../../lib/settlement/repository.js";

import {
    weiToEthExact
} from "../../lib/settlement/ledger.js";

const clock = "2026-11-29 17:45:00";

const address = byte =>
    "0x" + byte.repeat(20);

const hash = byte =>
    "0x" + byte.repeat(32);

const zero = weiToEthExact(0n);

let passed = 0;

function fixture() {
    const state = {
        begins: 0,
        commits: 0,
        rollbacks: 0,
        releases: 0,
        destroys: 0,
        sqlMode: "NO_ENGINE_SUBSTITUTION",
        failAt: null,
        zeroAt: null,
        commitFailure: false,
        missingAuthor: false,
        writes: [],
        operations: []
    };

    const contract = {
        id: "6",
        author_id: "14",
        reviewer_id: "16",
        submission_id: "20",
        selected_journal_id: "7",
        blacklist_id: "22",
        agreed_eth: "0.07000000",
        reviewer_paid_eth: zero,
        journal_paid_eth: zero,
        ar_paid_eth: zero,
        contract_status: "active",
        settlement_status: "not_started",
        escrow_locked: 1,
        fulfilled_at: null,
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
        escrow_address: address("34"),
        author_wallet: address("56"),
        contract_wei: "70000000000000000",
        ar_fee_wei: "1500000000000000",
        journal_basis_points: 1200,
        reviewer_wei: "60280000000000000",
        journal_wei: "8220000000000000",
        terms_source: "verified_legacy_contract",
        status: "settling",
        settled_at: null
    };

    const payments = [
        {
            id: "2",
            recipient_role: "reviewer",
            recipient_wallet: address("78"),
            amount_wei: obligation.reviewer_wei,
            payment_reason:
                "reviewer_payment_contract_6"
        },
        {
            id: "3",
            recipient_role: "journal",
            recipient_wallet: address("90"),
            amount_wei: obligation.journal_wei,
            payment_reason:
                "journal_payment_contract_6"
        },
        {
            id: "4",
            recipient_role: "ar",
            recipient_wallet: address("ab"),
            amount_wei: obligation.ar_fee_wei,
            payment_reason:
                "ar_fee_contract_6"
        }
    ].map((payment, i) => ({
        ...payment,
        obligation_id: "1",
        status: "paid",
        ledger_transaction_id: String(37 + i),
        paid_at: clock
    }));

    const attempts = payments.map((payment, i) => ({
        payment_id: payment.id,
        tx_hash: hash(["aa", "bb", "cc"][i]),
        status: "finalized",
        chain_id: "11155111",
        receipt_block_number: String(100 + i),
        receipt_block_hash: hash("11"),
        finalized_block_number: "120",
        finalized_block_hash: hash("22"),
        receipt_log_index: 0,
        gas_used: "44434",
        effective_gas_price_wei: "2"
    }));

    const ledger = payments.map((payment, i) => ({
        id: payment.ledger_transaction_id,
        author_id: "14",
        transaction_type:
            payment.recipient_role + "_payment",
        source_table: "author_reviewer_contracts",
        source_id: "6",
        debit_eth: weiToEthExact(
            BigInt(payment.amount_wei)
        ),
        credit_eth: zero,
        gross_eth: weiToEthExact(
            BigInt(payment.amount_wei)
        ),
        gas_eth: weiToEthExact(88868n),
        lock_delta_eth: weiToEthExact(
            -BigInt(payment.amount_wei)
        ),
        tx_hash: attempts[i].tx_hash,
        wallet_address: payment.recipient_wallet
    }));

    const engagement = {
        id: "22",
        author_id: "14",
        reviewer_id: "16",
        submission_id: "20",
        selected_journal_id: "7",
        status: "active",
        is_permanent: 0
    };

    const engagements = [
        engagement,
        {
            ...engagement,
            id: "23",
            submission_id: "21",
            status: "blacklisted",
            is_permanent: 1
        },
        {
            ...engagement,
            id: "24",
            submission_id: "22",
            status: "pending"
        }
    ];

    const journalRelationship = {
        id: "13",
        reviewer_id: "16",
        journal_id: "7",
        status: "active"
    };

    const signers = [];

    const data = {
        contract,
        obligation,
        payments,
        attempts,
        ledger,
        engagements,
        signers,
        journalRelationship
    };

    function write(name, apply) {
        state.writes.push(name);

        if (state.failAt === name) {
            throw new Error(
                "simulated_failure_" + name
            );
        }

        if (state.zeroAt === name) {
            return [{ affectedRows: 0 }];
        }

        apply();

        return [{ affectedRows: 1 }];
    }

    let snapshot;

    const conn = {
        async query(sql, params = []) {
            const q = sql.replace(/\s+/g, " ").trim();

            assert.equal(
                (q.match(/\?/g) || []).length,
                params.length
            );

            if (
                q ===
                "SELECT @@SESSION.sql_mode AS sql_mode"
            ) {
                return [[{
                    sql_mode: state.sqlMode
                }]];
            }

            if (q.startsWith("SET SESSION sql_mode")) {
                state.sqlMode = params[0];
                return [{ affectedRows: 0 }];
            }

            if (q.startsWith("SELECT")) {
                if (
                    q.includes("FROM settlement_obligations") &&
                    !q.includes("FOR UPDATE")
                ) {
                    assert.deepEqual(params, ["6"]);

                    return [[{
                        author_id: obligation.author_id
                    }]];
                }

                assert.match(q, /FOR UPDATE/);

                if (q.includes("FROM authors")) {
                    assert.deepEqual(
                        params,
                        [obligation.author_id]
                    );

                    state.operations.push("author_lock");

                    return [
                        state.missingAuthor
                            ? []
                            : [{ id: 14 }]
                    ];
                }

                if (
                    q.includes(
                        "FROM author_reviewer_contracts"
                    )
                ) {
                    assert.deepEqual(params, ["6"]);

                    state.operations.push("contract_lock");

                    return [[{ ...contract }]];
                }

                if (
                    q.includes("FROM settlement_obligations")
                ) {
                    assert.deepEqual(params, ["6"]);

                    return [[{ ...obligation }]];
                }

                if (
                    q.includes("FROM settlement_payments")
                ) {
                    assert.deepEqual(params, ["1"]);

                    return [
                        payments.map(row => ({ ...row }))
                    ];
                }

                if (
                    q.includes("FROM settlement_signers")
                ) {
                    assert.match(
                        q,
                        /WHERE active_payment_id = \?/
                    );

                    return [
                        signers.filter(row =>
                            row.active_payment_id === params[0]
                        )
                    ];
                }

                if (
                    q.includes(
                        "FROM settlement_transaction_attempts"
                    )
                ) {
                    return [
                        attempts.filter(row =>
                            row.payment_id === params[0]
                        )
                    ];
                }

                if (
                    q.includes(
                        "FROM author_escrow_transactions"
                    )
                ) {
                    assert.match(q, /WHERE tx_hash = \?/);

                    return [
                        ledger.filter(row =>
                            row.tx_hash === params[0]
                        )
                    ];
                }

                if (
                    q.includes(
                        "FROM author_reviewer_blacklist"
                    )
                ) {
                    assert.deepEqual(params, ["22"]);

                    return [
                        engagements.filter(row =>
                            row.id === params[0]
                        )
                    ];
                }
            }

            if (
                q.startsWith(
                    "UPDATE author_reviewer_contracts"
                )
            ) {
                assert.match(
                    q,
                    /contract_status = 'fulfilled'/
                );

                assert.match(
                    q,
                    /settlement_status = 'complete'/
                );

                assert.match(q, /escrow_locked = 0/);

                assert.deepEqual(params, [
                    weiToEthExact(
                        BigInt(obligation.reviewer_wei)
                    ),
                    weiToEthExact(
                        BigInt(obligation.journal_wei)
                    ),
                    weiToEthExact(
                        BigInt(obligation.ar_fee_wei)
                    ),
                    "6"
                ]);

                return write("contract", () => {
                    Object.assign(contract, {
                        contract_status: "fulfilled",
                        settlement_status: "complete",
                        escrow_locked: 0,
                        reviewer_paid_eth: params[0],
                        journal_paid_eth: params[1],
                        ar_paid_eth: params[2],
                        fulfilled_at: clock
                    });
                });
            }

            if (
                q.startsWith(
                    "UPDATE settlement_obligations"
                )
            ) {
                assert.deepEqual(params, ["1"]);
                assert.match(q, /status = 'settled'/);
                assert.match(q, /status = 'settling'/);

                return write("obligation", () => {
                    obligation.status = "settled";
                    obligation.settled_at = clock;
                });
            }

            if (
                q.startsWith(
                    "DELETE FROM author_reviewer_blacklist"
                )
            ) {
                assert.deepEqual(params, [
                    "22", "14", "16", "20"
                ]);

                assert.match(q, /WHERE id = \?/);
                assert.match(q, /status = 'active'/);
                assert.match(q, /is_permanent = 0/);

                return write("engagement", () => {
                    const i = engagements.findIndex(
                        row => row.id === "22"
                    );

                    assert.notEqual(i, -1);
                    engagements.splice(i, 1);
                });
            }

            throw new Error(
                "unexpected_sql: " + q
            );
        },

        async beginTransaction() {
            state.begins++;
            snapshot = structuredClone(data);
        },

        async commit() {
            state.commits++;

            if (state.commitFailure) {
                throw new Error(
                    "simulated_commit_connection_loss"
                );
            }
        },

        async rollback() {
            state.rollbacks++;

            for (const [key, value] of
                Object.entries(snapshot)) {

                if (Array.isArray(data[key])) {
                    data[key].splice(
                        0,
                        data[key].length,
                        ...structuredClone(value)
                    );
                } else {
                    Object.assign(
                        data[key],
                        structuredClone(value)
                    );
                }
            }
        },

        release() {
            state.releases++;
        },

        destroy() {
            state.destroys++;
        }
    };

    const repository = createSettlementRepository({
        async getConnection() {
            return conn;
        }
    });

    return {
        ...data,
        state,
        data,

        async complete(contractId = "6") {
            return repository.withTransaction(conn =>
                repository.completeSettlementObligation(
                    conn,
                    contractId
                )
            );
        }
    };
}

async function test(name, fn) {
    await fn();
    passed++;
    console.log("PASS:", name);
}

async function reject(f, pattern) {
    const before = structuredClone(f.data);

    await assert.rejects(
        () => f.complete(),
        pattern
    );

    assert.deepEqual(f.data, before);
    assert.equal(f.state.commits, 0);
    assert.equal(f.state.rollbacks, 1);
}

await test("Complete fully paid contract", async () => {
    const f = fixture();
    const r = await f.complete();

    assert.equal(r.status, "settled");
    assert.equal(r.alreadyCompleted, false);
    assert.equal(r.totalPaidWei, "70000000000000000");
    assert.equal(f.contract.contract_status, "fulfilled");
    assert.equal(f.contract.settlement_status, "complete");
    assert.equal(f.contract.escrow_locked, 0);
    assert.equal(f.obligation.status, "settled");
    assert.equal(f.state.commits, 1);
    assert.equal(f.state.rollbacks, 0);
});

await test("Exact contractual payment summaries", async () => {
    const f = fixture();

    await f.complete();

    assert.equal(
        f.contract.reviewer_paid_eth,
        "0.060280000000000000"
    );

    assert.equal(
        f.contract.journal_paid_eth,
        "0.008220000000000000"
    );

    assert.equal(
        f.contract.ar_paid_eth,
        "0.001500000000000000"
    );
});

await test("Author locked before contract", async () => {
    const f = fixture();

    await f.complete();

    assert.deepEqual(
        f.state.operations.slice(0, 2),
        ["author_lock", "contract_lock"]
    );
});

await test("Only originating engagement removed", async () => {
    const f = fixture();
    const preserved = structuredClone(
        f.engagements.slice(1)
    );

    await f.complete();

    assert.deepEqual(f.engagements, preserved);
});

await test("Reviewer journal relationship preserved", async () => {
    const f = fixture();

    const before = structuredClone(
        f.journalRelationship
    );

    await f.complete();

    assert.deepEqual(f.journalRelationship, before);
});

await test("No additional financial records written", async () => {
    const f = fixture();

    const before = structuredClone({
        ledger: f.ledger,
        attempts: f.attempts,
        payments: f.payments
    });

    await f.complete();

    assert.deepEqual(f.ledger, before.ledger);
    assert.deepEqual(f.attempts, before.attempts);
    assert.deepEqual(f.payments, before.payments);

    assert.deepEqual(f.state.writes, [
        "contract",
        "obligation",
        "engagement"
    ]);
});

await test("Unacceptable review may complete", async () => {
    const f = fixture();

    f.contract.review_outcome = "unacceptable";

    assert.equal(
        (await f.complete()).status,
        "settled"
    );
});

await test("Zero journal commission supported", async () => {
    const f = fixture();

    f.obligation.journal_basis_points = 0;
    f.obligation.journal_wei = "0";
    f.obligation.reviewer_wei = "68500000000000000";

    f.payments[0].amount_wei =
        f.obligation.reviewer_wei;

    f.ledger[0].debit_eth =
        weiToEthExact(68500000000000000n);

    f.ledger[0].gross_eth =
        f.ledger[0].debit_eth;

    f.ledger[0].lock_delta_eth =
        weiToEthExact(-68500000000000000n);

    Object.assign(f.payments[1], {
        amount_wei: "0",
        status: "not_required",
        ledger_transaction_id: null,
        paid_at: null
    });

    f.attempts.splice(1, 1);
    f.ledger.splice(1, 1);

    const r = await f.complete();

    assert.equal(r.journalPaidWei, "0");
    assert.equal(f.contract.journal_paid_eth, zero);
});

const rejectionCases = [
    [
        "Missing author",
        f => f.state.missingAuthor = true,
        /completion_author_missing/
    ],
    [
        "Wrong contract author",
        f => f.contract.author_id = "15",
        /completion_contract_identity_mismatch/
    ],
    [
        "Wrong contract reviewer",
        f => f.contract.reviewer_id = "17",
        /completion_contract_identity_mismatch/
    ],
    [
        "Wrong contract journal",
        f => f.contract.selected_journal_id = "8",
        /completion_contract_identity_mismatch/
    ],
    [
        "Wrong contractual amount",
        f => f.contract.agreed_eth = "0.08000000",
        /completion_contract_identity_mismatch/
    ],
    [
        "Missing review outcome",
        f => f.contract.review_outcome = null,
        /completion_review_outcome_missing/
    ],
    [
        "Awaiting publication",
        f => f.obligation.status = "awaiting_publication",
        /completion_obligation_not_ready/
    ],
    [
        "Unauthorized ready obligation",
        f => f.obligation.status = "ready",
        /completion_obligation_not_ready/
    ],
    [
        "Blocked obligation",
        f => f.obligation.status = "blocked",
        /completion_obligation_not_ready/
    ],
    [
        "Pending payment",
        f => f.payments[0].status = "pending",
        /completion_payment_not_finalized/
    ],
    [
        "Executing payment",
        f => f.payments[1].status = "executing",
        /completion_payment_not_finalized/
    ],
    [
        "Blocked payment",
        f => f.payments[2].status = "blocked",
        /completion_payment_not_finalized/
    ],
    [
        "One wei payment discrepancy",
        f => f.payments[0].amount_wei =
            "60280000000000001",
        /payment_amount_mismatch/
    ],
    [
        "Incorrect commission",
        f => f.obligation.journal_basis_points = 1201,
        /stored_commission_mismatch/
    ],
    [
        "Missing payment",
        f => f.payments.pop(),
        /settlement_payment_count_mismatch/
    ],
    [
        "Missing paid timestamp",
        f => f.payments[0].paid_at = null,
        /completion_payment_not_finalized/
    ],
    [
        "Missing ledger association",
        f => f.payments[0].ledger_transaction_id = null,
        /completion_payment_not_finalized/
    ],
    [
        "Signer reservation remains",
        f => f.signers.push({
            active_payment_id: "2"
        }),
        /completion_signer_still_reserved/
    ],
    [
        "Missing transaction attempt",
        f => f.attempts.shift(),
        /completion_attempt_count_mismatch/
    ],
    [
        "Duplicate transaction attempt",
        f => f.attempts.push({ ...f.attempts[0] }),
        /completion_attempt_count_mismatch/
    ],
    [
        "Unfinalized transaction",
        f => f.attempts[0].status = "confirmed",
        /completion_finality_evidence_invalid/
    ],
    [
        "Wrong blockchain",
        f => f.attempts[0].chain_id = "1",
        /completion_finality_evidence_invalid/
    ],
    [
        "Missing finality anchor",
        f => f.attempts[0].finalized_block_hash = null,
        /completion_finality_evidence_invalid/
    ],
    [
        "Finality precedes receipt",
        f => f.attempts[0].finalized_block_number = "99",
        /completion_finality_evidence_invalid/
    ],
    [
        "Conflicting same-height finality",
        f => f.attempts[0].finalized_block_number = "100",
        /completion_finality_evidence_invalid/
    ],
    [
        "Invalid gas evidence",
        f => f.attempts[0].gas_used = "0",
        /completion_finality_evidence_invalid/
    ],
    [
        "Missing ledger row",
        f => f.ledger.shift(),
        /completion_ledger_count_mismatch/
    ],
    [
        "Duplicate ledger row",
        f => f.ledger.push({ ...f.ledger[0] }),
        /completion_ledger_count_mismatch/
    ],
    [
        "Wrong ledger association",
        f => f.ledger[0].id = "99",
        /completion_ledger_integrity_mismatch/
    ],
    [
        "Wrong ledger author",
        f => f.ledger[0].author_id = "15",
        /completion_ledger_integrity_mismatch/
    ],
    [
        "Wrong ledger transaction type",
        f => f.ledger[0].transaction_type =
            "journal_payment",
        /completion_ledger_integrity_mismatch/
    ],
    [
        "Wrong ledger contract",
        f => f.ledger[0].source_id = "5",
        /completion_ledger_integrity_mismatch/
    ],
    [
        "Wrong recipient wallet",
        f => f.ledger[0].wallet_address = address("99"),
        /completion_ledger_integrity_mismatch/
    ],
    [
        "One wei ledger debit discrepancy",
        f => f.ledger[0].debit_eth =
            "0.060280000000000001",
        /completion_ledger_integrity_mismatch/
    ],
    [
        "Wrong ledger gas amount",
        f => f.ledger[0].gas_eth = zero,
        /completion_ledger_integrity_mismatch/
    ],
    [
        "Wrong ledger lock reduction",
        f => f.ledger[0].lock_delta_eth = zero,
        /completion_ledger_integrity_mismatch/
    ],
    [
        "Missing engagement",
        f => f.engagements.shift(),
        /completion_engagement_missing/
    ],
    [
        "Wrong engagement submission",
        f => f.engagements[0].submission_id = "99",
        /completion_engagement_identity_mismatch/
    ],
    [
        "Permanent engagement restriction preserved",
        f => f.engagements[0].is_permanent = 1,
        /completion_engagement_identity_mismatch/
    ],
    [
        "Inactive engagement",
        f => f.engagements[0].status = "pending",
        /completion_engagement_identity_mismatch/
    ],
    [
        "Legacy partial settlement rejected",
        f => f.contract.reviewer_paid_eth =
            "0.010000000000000000",
        /completion_active_state_inconsistent/
    ],
    [
        "Cancelled contract rejected",
        f => f.contract.contract_status = "cancelled",
        /completion_active_state_inconsistent/
    ],
    [
        "Unlocked active contract rejected",
        f => f.contract.escrow_locked = 0,
        /completion_active_state_inconsistent/
    ]
];

for (const [name, mutate, pattern] of rejectionCases) {
    await test(name, async () => {
        const f = fixture();

        mutate(f);

        await reject(f, pattern);

        assert.equal(f.state.writes.length, 0);
    });
}

for (const stage of [
    "contract",
    "obligation",
    "engagement"
]) {
    await test(
        `Rollback after ${stage} write failure`,
        async () => {
            const f = fixture();

            f.state.failAt = stage;

            await reject(
                f,
                new RegExp("simulated_failure_" + stage)
            );
        }
    );

    await test(
        `Rollback after ${stage} zero affected rows`,
        async () => {
            const f = fixture();

            f.state.zeroAt = stage;

            await reject(
                f,
                /completion_.*_failed/
            );
        }
    );
}

await test("Repeated completion is idempotent", async () => {
    const f = fixture();

    await f.complete();

    const before = structuredClone(f.data);
    const writes = f.state.writes.length;

    const r = await f.complete();

    assert.equal(r.alreadyCompleted, true);
    assert.deepEqual(f.data, before);
    assert.equal(f.state.writes.length, writes);
});

await test("Lost commit acknowledgement recovered", async () => {
    const f = fixture();

    f.state.commitFailure = true;

    await assert.rejects(
        () => f.complete(),
        /settlement_commit_outcome_unknown/
    );

    assert.equal(f.state.rollbacks, 0);
    assert.equal(f.state.destroys, 1);

    f.state.commitFailure = false;

    const before = structuredClone(f.data);
    const writes = f.state.writes.length;

    const r = await f.complete();

    assert.equal(r.alreadyCompleted, true);
    assert.deepEqual(f.data, before);
    assert.equal(f.state.writes.length, writes);
});

await test("Contradictory completed contract rejected", async () => {
    const f = fixture();

    await f.complete();

    f.contract.settlement_status = "not_started";

    await assert.rejects(
        () => f.complete(),
        /completion_existing_state_inconsistent/
    );
});

await test("Completed amount discrepancy rejected", async () => {
    const f = fixture();

    await f.complete();

    f.contract.ar_paid_eth = zero;

    await assert.rejects(
        () => f.complete(),
        /completion_existing_state_inconsistent/
    );
});

await test("Completion result immutable", async () => {
    const f = fixture();
    const r = await f.complete();

    assert.ok(Object.isFrozen(r));

    assert.throws(() => {
        r.status = "active";
    }, TypeError);
});

await test("Session SQL mode restored", async () => {
    const f = fixture();

    await f.complete();

    assert.equal(
        f.state.sqlMode,
        "NO_ENGINE_SUBSTITUTION"
    );

    assert.equal(f.state.releases, 1);
});

assert.equal(
    passed,
    8 + rejectionCases.length + 6 + 6
);

console.log();
console.log(
    `ALL ${passed} CONTRACT COMPLETION TESTS PASSED`
);
