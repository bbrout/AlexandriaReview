export function readWorkerConfiguration(
    args,
    env = process.env
) {
    if (
        args.length !== 1 ||
        !['--inspect', '--once', '--run'].includes(args[0])
    ) {
        throw new Error('invalid_worker_mode');
    }

    function flag(name) {
        const value = env[name] ?? 'false';

        if (!['true', 'false'].includes(value)) {
            throw new Error('invalid_' + name);
        }

        return value === 'true';
    }

    function integer(name, fallback, min, max) {
        const raw = env[name] ?? String(fallback);

        if (!/^\d+$/.test(raw)) {
            throw new Error('invalid_' + name);
        }

        const value = Number(raw);

        if (
            !Number.isSafeInteger(value) ||
            value < min ||
            value > max
        ) {
            throw new Error('invalid_' + name);
        }

        return value;
    }

    const mode = args[0].slice(2);

    const publicationRequested =
        flag('AR_WORKER_PUBLICATION_ENABLED');

    const settlementRequested =
        flag('AR_WORKER_SETTLEMENT_ENABLED');

    const enablePublication =
        mode !== 'inspect' && publicationRequested;

    const enableSettlement =
        mode !== 'inspect' && settlementRequested;

    if (
        enableSettlement &&
        String(env.CHAIN_ID) !== '11155111'
    ) {
        throw new Error('worker_requires_sepolia');
    }

    return Object.freeze({
        mode,
        enablePublication,
        enableSettlement,
        batchSize: integer(
            'AR_WORKER_BATCH_SIZE', 20, 1, 100
        ),
        intervalSeconds: integer(
            'AR_WORKER_INTERVAL_SECONDS', 30, 5, 3600
        )
    });
}
