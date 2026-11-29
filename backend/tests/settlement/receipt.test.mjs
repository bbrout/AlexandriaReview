import assert from "node:assert/strict";

import {
    Wallet,
    Interface,
    Transaction
} from "ethers";

import {
    verifySettlementReceipt
} from "../../lib/settlement/blockchain.js";

const wallet = Wallet.createRandom();

const signer = wallet.address.toLowerCase();
const escrow = "0x" + "34".repeat(20);
const author = "0x" + "56".repeat(20);
const recipient = "0x" + "78".repeat(20);

const blockHash = "0x" + "11".repeat(32);
const finalizedHash = "0x" + "22".repeat(32);
const wrongHash = "0x" + "ff".repeat(32);

const amount = 60280000000000000n;
const reason = "reviewer_payment_contract_6";

const abi = new Interface([
    "function releaseFromAuthor(address author, address recipient, uint256 amount, string reason)",
    "event Released(address indexed author, address indexed recipient, uint256 amount, string reason)"
]);

const signedTransaction = await wallet.signTransaction({
    type: 2,
    chainId: 11155111n,
    nonce: 6,
    to: escrow,
    value: 0n,
    gasLimit: 100000n,
    maxFeePerGas: 2000000000n,
    maxPriorityFeePerGas: 1000000000n,
    data: abi.encodeFunctionData(
        "releaseFromAuthor",
        [author, recipient, amount, reason]
    )
});

const txHash = Transaction.from(
    signedTransaction
).hash;

const event = abi.encodeEventLog(
    abi.getEvent("Released"),
    [author, recipient, amount, reason]
);

function fixture() {
    const reservation = {
        contractId: "6",
        obligationId: "1",
        paymentId: "2",
        chainId: "11155111",
        signerAddress: signer,
        nonce: "6"
    };

    const obligation = {
        id: "1",
        contract_id: "6",
        chain_id: "11155111",
        escrow_address: escrow,
        author_wallet: author,
        status: "settling"
    };

    const payment = {
        id: "2",
        obligation_id: "1",
        recipient_wallet: recipient,
        amount_wei: amount.toString(),
        payment_reason: reason,
        status: "executing"
    };

    const persisted = {
        attemptId: "1",
        paymentId: "2",
        txHash,
        signedTransaction,
        chainId: "11155111",
        signerAddress: signer,
        nonce: "6",
        status: "broadcast"
    };

    const receipt = {
        hash: txHash,
        from: signer,
        to: escrow,
        status: 1,
        blockNumber: 100,
        blockHash,
        gasUsed: 44434n,
        gasPrice: 971508417n,
        logs: [{
            address: escrow,
            topics: [...event.topics],
            data: event.data,
            transactionHash: txHash,
            blockHash,
            blockNumber: 100,
            index: 0,
            removed: false
        }]
    };

    const state = {
        chainId: 11155111n,
        receiptCalls: 0,
        canonicalCalls: 0,
        missingReceipt: false,
        missingFinalized: false,
        finalizedNumber: 120,
        canonicalHash: blockHash,
        anchorHash: finalizedHash,
        receiptChange: null,
        canonicalChange: false
    };

    const provider = {
        async getNetwork() {
            return {
                chainId: state.chainId
            };
        },

        async getTransactionReceipt(hash) {
            assert.equal(hash, txHash);

            state.receiptCalls++;

            if (state.missingReceipt) {
                return null;
            }

            const copy = {
                ...receipt,
                logs: receipt.logs.map(log => ({
                    ...log,
                    topics: [...log.topics]
                }))
            };

            if (
                state.receiptCalls > 1 &&
                state.receiptChange
            ) {
                state.receiptChange(copy);
            }

            return copy;
        },

        async getBlock(tag) {
            if (tag === "finalized") {
                if (state.missingFinalized) {
                    return null;
                }

                return {
                    number: state.finalizedNumber,
                    hash: finalizedHash
                };
            }

            if (tag === 100) {
                state.canonicalCalls++;

                return {
                    number: 100,
                    hash:
                        state.canonicalChange &&
                        state.canonicalCalls > 1
                            ? wrongHash
                            : state.canonicalHash
                };
            }

            if (tag === state.finalizedNumber) {
                return {
                    number: state.finalizedNumber,
                    hash: state.anchorHash
                };
            }

            throw new Error(
                "Unexpected block request: " + tag
            );
        }
    };

    function verify() {
        return verifySettlementReceipt({
            provider,
            persisted,
            reservation,
            obligation,
            payment
        });
    }

    return {
        state,
        receipt,
        persisted,
        reservation,
        obligation,
        payment,
        verify
    };
}

let passed = 0;

async function test(name, fn) {
    await fn();
    passed++;
    console.log("PASS:", name);
}

async function expectResult(f, action, reason) {
    const result = await f.verify();

    assert.equal(result.action, action);
    assert.equal(result.reason, reason);

    return result;
}

await test("Valid finalized payment", async () => {
    const f = fixture();

    const r = await expectResult(
        f,
        "finalized",
        "settlement_receipt_verified"
    );

    assert.equal(r.amountWei, amount.toString());
    assert.equal(r.txHash, txHash);
    assert.equal(r.author, author);
    assert.equal(r.recipient, recipient);
    assert.equal(r.paymentReason, reason);
    assert.equal(r.blockNumber, 100);
    assert.equal(r.finalizedBlockNumber, 120);
});

await test("Exact gas evidence returned", async () => {
    const r = await fixture().verify();

    assert.equal(r.gasUsed, "44434");

    assert.equal(
        r.effectiveGasPriceWei,
        "971508417"
    );

    assert.equal(
        r.gasCostWei,
        "43168005000978"
    );
});

await test("Missing gas consumption rejected", async () => {
    const f = fixture();

    delete f.receipt.gasUsed;

    await expectResult(
        f,
        "blocked",
        "invalid_receipt_gas_evidence"
    );
});

await test("Missing gas price rejected", async () => {
    const f = fixture();

    delete f.receipt.gasPrice;

    await expectResult(
        f,
        "blocked",
        "invalid_receipt_gas_evidence"
    );
});

await test("Zero gas consumption rejected", async () => {
    const f = fixture();

    f.receipt.gasUsed = 0n;

    await expectResult(
        f,
        "blocked",
        "invalid_receipt_gas_evidence"
    );
});

await test("Negative gas consumption rejected", async () => {
    const f = fixture();

    f.receipt.gasUsed = -1n;

    await expectResult(
        f,
        "blocked",
        "invalid_receipt_gas_evidence"
    );
});

await test("Negative gas price rejected", async () => {
    const f = fixture();

    f.receipt.gasPrice = -1n;

    await expectResult(
        f,
        "blocked",
        "invalid_receipt_gas_evidence"
    );
});

await test("Numeric gas consumption rejected", async () => {
    const f = fixture();

    f.receipt.gasUsed = 44434;

    await expectResult(
        f,
        "blocked",
        "invalid_receipt_gas_evidence"
    );
});

await test("String gas price rejected", async () => {
    const f = fixture();

    f.receipt.gasPrice = "971508417";

    await expectResult(
        f,
        "blocked",
        "invalid_receipt_gas_evidence"
    );
});

await test("Signed gas limit enforced", async () => {
    const f = fixture();

    f.receipt.gasUsed = 100001n;

    await expectResult(
        f,
        "blocked",
        "receipt_gas_limit_exceeded"
    );
});

await test("Signed maximum gas price enforced", async () => {
    const f = fixture();

    f.receipt.gasPrice = 2000000001n;

    await expectResult(
        f,
        "blocked",
        "receipt_gas_limit_exceeded"
    );
});

await test("Exact maximum gas expenditure accepted", async () => {
    const f = fixture();

    f.receipt.gasUsed = 100000n;
    f.receipt.gasPrice = 2000000000n;

    const r = await expectResult(
        f,
        "finalized",
        "settlement_receipt_verified"
    );

    assert.equal(
        r.gasCostWei,
        "200000000000000"
    );
});

await test("Zero effective gas price handled exactly", async () => {
    const f = fixture();

    f.receipt.gasPrice = 0n;

    const r = await expectResult(
        f,
        "finalized",
        "settlement_receipt_verified"
    );

    assert.equal(r.gasCostWei, "0");
});

await test("Contradictory gas consumption detected", async () => {
    const f = fixture();

    f.state.receiptChange = receipt => {
        receipt.gasUsed += 1n;
    };

    await expectResult(
        f,
        "blocked",
        "contradictory_finality_evidence"
    );
});

await test("Contradictory gas price detected", async () => {
    const f = fixture();

    f.state.receiptChange = receipt => {
        receipt.gasPrice += 1n;
    };

    await expectResult(
        f,
        "blocked",
        "contradictory_finality_evidence"
    );
});

await test("Gas evidence disappearing on recheck detected", async () => {
    const f = fixture();

    f.state.receiptChange = receipt => {
        delete receipt.gasUsed;
    };

    await expectResult(
        f,
        "blocked",
        "contradictory_finality_evidence"
    );
});

await test("Wrong blockchain rejected", async () => {
    const f = fixture();

    f.state.chainId = 1n;

    await expectResult(
        f,
        "blocked",
        "blockchain_chain_mismatch"
    );
});

await test("Missing receipt waits", async () => {
    const f = fixture();

    f.state.missingReceipt = true;

    await expectResult(
        f,
        "wait",
        "receipt_unavailable"
    );
});

await test("Previously finalized receipt disappearance blocks", async () => {
    const f = fixture();

    f.persisted.status = "finalized";
    f.state.missingReceipt = true;

    await expectResult(
        f,
        "blocked",
        "receipt_unavailable"
    );
});

await test("Noncanonical receipt waits", async () => {
    const f = fixture();

    f.state.canonicalHash = wrongHash;

    await expectResult(
        f,
        "wait",
        "receipt_not_canonical"
    );
});

await test("Missing finalized block waits", async () => {
    const f = fixture();

    f.state.missingFinalized = true;

    await expectResult(
        f,
        "wait",
        "finalized_block_unavailable"
    );
});

await test("Unfinalized receipt waits", async () => {
    const f = fixture();

    f.state.finalizedNumber = 99;

    await expectResult(
        f,
        "wait",
        "receipt_not_finalized"
    );
});

await test("Wrong receipt hash rejected", async () => {
    const f = fixture();

    f.receipt.hash = wrongHash;

    await expectResult(
        f,
        "blocked",
        "receipt_identity_mismatch"
    );
});

await test("Wrong receipt destination rejected", async () => {
    const f = fixture();

    f.receipt.to = recipient;

    await expectResult(
        f,
        "blocked",
        "receipt_identity_mismatch"
    );
});

await test("Finalized reverted transaction blocked", async () => {
    const f = fixture();

    f.receipt.status = 0;
    f.receipt.logs = [];

    await expectResult(
        f,
        "blocked",
        "finalized_transaction_reverted"
    );
});

await test("Missing Released event rejected", async () => {
    const f = fixture();

    f.receipt.logs = [];

    await expectResult(
        f,
        "blocked",
        "released_event_missing"
    );
});

await test("Duplicate Released events rejected", async () => {
    const f = fixture();

    f.receipt.logs.push({
        ...f.receipt.logs[0],
        index: 1
    });

    await expectResult(
        f,
        "blocked",
        "multiple_released_events"
    );
});

await test("Incorrect Released amount rejected", async () => {
    const f = fixture();

    const wrongEvent = abi.encodeEventLog(
        abi.getEvent("Released"),
        [author, recipient, amount + 1n, reason]
    );

    f.receipt.logs[0].topics = wrongEvent.topics;
    f.receipt.logs[0].data = wrongEvent.data;

    await expectResult(
        f,
        "blocked",
        "released_event_payment_mismatch"
    );
});

await test("Removed Released event rejected", async () => {
    const f = fixture();

    f.receipt.logs[0].removed = true;

    await expectResult(
        f,
        "blocked",
        "released_event_identity_mismatch"
    );
});

await test("Changed finality anchor rejected", async () => {
    const f = fixture();

    f.state.anchorHash = wrongHash;

    await expectResult(
        f,
        "blocked",
        "contradictory_finality_evidence"
    );
});

await test("Canonical block changing on recheck rejected", async () => {
    const f = fixture();

    f.state.canonicalChange = true;

    await expectResult(
        f,
        "blocked",
        "contradictory_finality_evidence"
    );
});

await test("Finalized evidence is immutable", async () => {
    const r = await fixture().verify();

    assert.equal(Object.isFrozen(r), true);
});

console.log(
    `ALL ${passed} RECEIPT AND GAS VERIFICATION TESTS PASSED`
);
