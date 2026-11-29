import assert from "node:assert/strict";

import {
    verifyHistoricalFinality
} from "../../lib/settlement/finality.js";

const CHAIN = "11155111";
const OLD_HASH = "0x" + "11".repeat(32);
const NEW_HASH = "0x" + "22".repeat(32);
const WRONG_HASH = "0x" + "33".repeat(32);

let passed = 0;

function fixture(options = {}) {
    const calls = [];
    const counts = new Map();

    const provider = {
        async getNetwork() {
            calls.push("network");

            const count = calls.filter(
                x => x === "network"
            ).length;

            if (options.network) {
                return options.network(count);
            }

            return { chainId: BigInt(CHAIN) };
        },

        async getBlock(tag) {
            calls.push(tag);

            const count = (counts.get(tag) || 0) + 1;
            counts.set(tag, count);

            if (options.block) {
                const override = options.block(tag, count);

                if (override !== undefined) {
                    return override;
                }
            }

            if (tag === "finalized" || tag === 120) {
                return {
                    number: 120,
                    hash: NEW_HASH
                };
            }

            if (tag === 100) {
                return {
                    number: 100,
                    hash: OLD_HASH
                };
            }

            throw new Error("unexpected_block_request");
        }
    };

    return {
        calls,
        input: {
            provider,
            chainId: CHAIN,
            finalizedBlockNumber: 100,
            finalizedBlockHash: OLD_HASH
        }
    };
}

async function test(name, fn) {
    await fn();
    passed++;
    console.log("PASS:", name);
}

async function reject(name, options, changes, reason) {
    await test(name, async () => {
        const { input } = fixture(options);

        await assert.rejects(
            () => verifyHistoricalFinality({
                ...input,
                ...changes
            }),
            reason
        );
    });
}

await test("Advanced finality verified", async () => {
    const { input } = fixture();

    const result = await verifyHistoricalFinality(input);

    assert.deepEqual(result, {
        action: "historical_finality_verified",
        chainId: CHAIN,
        finalizedBlockNumber: 100,
        finalizedBlockHash: OLD_HASH,
        observedFinalizedBlockNumber: 120,
        observedFinalizedBlockHash: NEW_HASH
    });
});

await test("Unchanged finality verified", async () => {
    const { input } = fixture({
        block(tag) {
            if (tag === "finalized") {
                return { number: 100, hash: OLD_HASH };
            }
        }
    });

    const result = await verifyHistoricalFinality(input);

    assert.equal(result.observedFinalizedBlockNumber, 100);
    assert.equal(result.observedFinalizedBlockHash, OLD_HASH);
});

await test("Hash case normalized", async () => {
    const { input } = fixture();

    const hash = "0x" + "AB".repeat(32);

    input.finalizedBlockHash = hash;

    const original = input.provider.getBlock;

    input.provider.getBlock = async tag => {
        if (tag === 100) {
            return { number: 100, hash };
        }

        return original(tag);
    };

    const result = await verifyHistoricalFinality(input);

    assert.equal(
        result.finalizedBlockHash,
        hash.toLowerCase()
    );
});

await test("Verification request ordering", async () => {
    const { input, calls } = fixture();

    await verifyHistoricalFinality(input);

    assert.deepEqual(calls, [
        "network",
        "finalized",
        100,
        120,
        100,
        "network"
    ]);
});

await test("Verification result immutable", async () => {
    const { input } = fixture();

    const result = await verifyHistoricalFinality(input);

    assert.ok(Object.isFrozen(result));

    assert.throws(() => {
        result.finalizedBlockNumber = 999;
    }, TypeError);
});

await reject(
    "Invalid chain identifier rejected",
    {},
    { chainId: "0" },
    /invalid_chain_id/
);

await reject(
    "Numeric chain identifier rejected",
    {},
    { chainId: 11155111 },
    /invalid_chain_id/
);

await reject(
    "Negative historical block rejected",
    {},
    { finalizedBlockNumber: -1 },
    /invalid_historical_finality_block_number/
);

await reject(
    "Fractional historical block rejected",
    {},
    { finalizedBlockNumber: 100.5 },
    /invalid_historical_finality_block_number/
);

await reject(
    "Unsafe historical block rejected",
    {},
    { finalizedBlockNumber: Number.MAX_SAFE_INTEGER + 1 },
    /invalid_historical_finality_block_number/
);

await reject(
    "Malformed historical hash rejected",
    {},
    { finalizedBlockHash: "0x1234" },
    /invalid_historical_finality_block_hash/
);

await reject(
    "Wrong blockchain rejected",
    {
        network() {
            return { chainId: 1n };
        }
    },
    {},
    /blockchain_chain_mismatch/
);

await reject(
    "Unavailable finalized block rejected",
    {
        block(tag) {
            if (tag === "finalized") return null;
        }
    },
    {},
    /finalized_block_unavailable/
);

await reject(
    "Invalid observed block number rejected",
    {
        block(tag) {
            if (tag === "finalized") {
                return { number: -1, hash: NEW_HASH };
            }
        }
    },
    {},
    /invalid_observed_finality_block_number/
);

await reject(
    "Invalid observed hash rejected",
    {
        block(tag) {
            if (tag === "finalized") {
                return { number: 120, hash: "invalid" };
            }
        }
    },
    {},
    /invalid_observed_finality_block_hash/
);

await reject(
    "Historical block not yet finalized rejected",
    {},
    { finalizedBlockNumber: 121 },
    /historical_block_not_finalized/
);

await reject(
    "Conflicting same-height finality rejected",
    {
        block(tag) {
            if (tag === "finalized") {
                return { number: 100, hash: WRONG_HASH };
            }
        }
    },
    {},
    /historical_finality_hash_mismatch/
);

await reject(
    "Unavailable historical block rejected",
    {
        block(tag) {
            if (tag === 100) return null;
        }
    },
    {},
    /historical_finality_not_canonical/
);

await reject(
    "Wrong historical block number rejected",
    {
        block(tag) {
            if (tag === 100) {
                return { number: 101, hash: OLD_HASH };
            }
        }
    },
    {},
    /historical_finality_not_canonical/
);

await reject(
    "Noncanonical historical hash rejected",
    {
        block(tag) {
            if (tag === 100) {
                return { number: 100, hash: WRONG_HASH };
            }
        }
    },
    {},
    /historical_finality_not_canonical/
);

await reject(
    "Malformed canonical historical hash rejected",
    {
        block(tag) {
            if (tag === 100) {
                return { number: 100, hash: "invalid" };
            }
        }
    },
    {},
    /invalid_canonical_historical_hash/
);

await reject(
    "Observed checkpoint disappearance rejected",
    {
        block(tag) {
            if (tag === 120) return null;
        }
    },
    {},
    /observed_finality_changed/
);

await reject(
    "Observed checkpoint hash change rejected",
    {
        block(tag) {
            if (tag === 120) {
                return { number: 120, hash: WRONG_HASH };
            }
        }
    },
    {},
    /observed_finality_changed/
);

await reject(
    "Historical checkpoint disappearance rejected",
    {
        block(tag, count) {
            if (tag === 100 && count === 2) {
                return null;
            }
        }
    },
    {},
    /historical_finality_changed/
);

await reject(
    "Historical checkpoint hash change rejected",
    {
        block(tag, count) {
            if (tag === 100 && count === 2) {
                return { number: 100, hash: WRONG_HASH };
            }
        }
    },
    {},
    /historical_finality_changed/
);

await reject(
    "Network change during verification rejected",
    {
        network(count) {
            return {
                chainId: count === 1 ? BigInt(CHAIN) : 1n
            };
        }
    },
    {},
    /blockchain_chain_mismatch/
);

await reject(
    "Provider failure propagated",
    {
        block() {
            throw new Error("provider_unavailable");
        }
    },
    {},
    /provider_unavailable/
);

assert.equal(passed, 27);

console.log();
console.log(
    `ALL ${passed} HISTORICAL FINALITY TESTS PASSED`
);
