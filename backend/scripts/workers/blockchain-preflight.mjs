import assert from 'node:assert/strict';
import dotenv from 'dotenv';

import {
    Contract,
    getAddress,
    keccak256,
    formatEther
} from 'ethers';

import {
    createWorkerFinancial
} from '../../lib/services/worker-financial.js';

dotenv.config({
    path: '/root/alexandria-review/.env',
    quiet: true
});

const financial = createWorkerFinancial({
    enabled: true
});

const {
    provider,
    signerAddress,
    expectedBytecodeHash,
    gasPolicy
} = financial;

try {
    const network = await provider.getNetwork();

    assert.equal(
        network.chainId.toString(),
        '11155111'
    );

    console.log('PASS: Sepolia chain identity');

    const escrowAddress = getAddress(
        process.env.ESCROW_CONTRACT_ADDRESS ||
        process.env.VITE_ESCROW_CONTRACT_ADDRESS
    );

    const code = await provider.getCode(
        escrowAddress
    );

    assert.notEqual(code, '0x');

    assert.equal(
        keccak256(code),
        expectedBytecodeHash
    );

    console.log('PASS: Escrow bytecode identity');

    // Read-only ABI: this script cannot invoke
    // escrow release, deposit or withdrawal.

    const escrow = new Contract(
        escrowAddress,
        [
            'function owner() view returns (address)',
            'function paused() view returns (bool)'
        ],
        provider
    );

    const owner = await escrow.owner();

    assert.equal(
        getAddress(owner),
        getAddress(signerAddress)
    );

    console.log('PASS: Authorized escrow signer');

    assert.equal(
        await escrow.paused(),
        false
    );

    console.log('PASS: Escrow is not paused');

    const [
        signerBalance,
        escrowBalance,
        latestNonce,
        pendingNonce,
        finalizedBlock,
        fees
    ] = await Promise.all([
        provider.getBalance(signerAddress),
        provider.getBalance(escrowAddress),
        provider.getTransactionCount(
            signerAddress, 'latest'
        ),
        provider.getTransactionCount(
            signerAddress, 'pending'
        ),
        provider.getBlock('finalized'),
        provider.getFeeData()
    ]);

    assert.ok(finalizedBlock?.hash);

    console.log('PASS: Finalized block available');

    assert.equal(
        latestNonce,
        pendingNonce,
        'Signer has unresolved pending transactions'
    );

    console.log('PASS: Signer nonce consistency');

    const minimumGasReserve =
        3n * BigInt(
            gasPolicy.maximumGasCostWei
        );

    assert.ok(
        signerBalance >= minimumGasReserve,
        'Insufficient signer gas reserve'
    );

    console.log('PASS: Signer gas reserve');

    assert.ok(
        fees.maxFeePerGas !== null &&
        fees.maxPriorityFeePerGas !== null,
        'RPC fee estimates unavailable'
    );

    const feeWithinPolicy =
        fees.maxFeePerGas <=
            BigInt(gasPolicy.maximumFeePerGasWei) &&
        fees.maxPriorityFeePerGas <=
            BigInt(
                gasPolicy.maximumPriorityFeePerGasWei
            );

    console.log(JSON.stringify({
        chainId: network.chainId.toString(),
        escrowAddress,
        signerAddress,
        signerBalanceEth:
            formatEther(signerBalance),
        totalEscrowBalanceEth:
            formatEther(escrowBalance),
        minimumGasReserveEth:
            formatEther(minimumGasReserve),
        latestNonce,
        pendingNonce,
        finalizedBlock:
            finalizedBlock.number,
        maxFeePerGasWei:
            fees.maxFeePerGas.toString(),
        maxPriorityFeePerGasWei:
            fees.maxPriorityFeePerGas.toString(),
        feeWithinPolicy
    }, null, 2));

    if (!feeWithinPolicy) {
        console.log(
            'WARNING: Current fee estimates exceed configured policy'
        );
    }

    console.log(
        'PASS: Read-only blockchain preflight complete'
    );

} finally {
    provider.destroy();
}
