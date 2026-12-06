import {
    JsonRpcProvider,
    Wallet,
    getAddress
} from 'ethers';

export function createWorkerFinancial({
    enabled = false,
    env = process.env
} = {}) {
    if (enabled === false) {
        return null;
    }

    if (enabled !== true) {
        throw new Error('invalid_financial_enable_flag');
    }

    if (String(env.CHAIN_ID) !== '11155111') {
        throw new Error('worker_requires_sepolia');
    }

    if (!['1', 'true'].includes(env.ESCROW_ENABLED)) {
        throw new Error('worker_escrow_not_enabled');
    }

    const rpcUrl = new URL(env.RPC_URL);

    if (
        rpcUrl.protocol !== 'https:' ||
        rpcUrl.username ||
        rpcUrl.password
    ) {
        throw new Error('invalid_worker_rpc_url');
    }

    const escrowAddress = getAddress(
        env.ESCROW_CONTRACT_ADDRESS ||
        env.VITE_ESCROW_CONTRACT_ADDRESS
    );

    if (
        escrowAddress.toLowerCase() !==
        '0xaf2f9405e70be0a9c112faf86e08de1ecb5d0146'
    ) {
        throw new Error('unexpected_worker_escrow_address');
    }

    const provider = new JsonRpcProvider(
        rpcUrl.href,
        11155111
    );

    try {
        const signer = new Wallet(
            env.DEPLOYER_PRIVATE_KEY,
            provider
        );

        if (
            signer.address.toLowerCase() !==
            '0xe9305748a4c8a97b484e105bc0f50441bef1dc90'
        ) {
            throw new Error('unexpected_worker_signer');
        }

        const gasPolicy = Object.freeze({
            maximumGasLimit: '150000',
            maximumFeePerGasWei: '10000000000',
            maximumPriorityFeePerGasWei: '3000000000',
            maximumGasCostWei: '1000000000000000',
            gasBufferBasisPoints: 2500
        });

        return Object.freeze({
            provider,
            signer,
            signerAddress: signer.address,
            chainId: '11155111',
            leaseSeconds: 300,
            enableSigning: true,
            enableBroadcast: true,
            enableReceiptVerification: true,
            enableLedgerCompletion: true,
            enableCompletionRecovery: true,
            enableLeaseRelinquishment: true,
            expectedBytecodeHash:
                '0x3657f10ce3dc37387731fc9cef576f764d0d63965cc40332b96ba2f8f27905f3',
            gasPolicy,
            gasBudgetWei:
                gasPolicy.maximumGasCostWei
        });
    } catch (error) {
        provider.destroy();
        throw error;
    }
}
