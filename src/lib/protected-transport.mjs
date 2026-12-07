export function normalizeOperationalWallet(value) {
    const wallet = String(value || "").trim().toLowerCase();

    if (!/^0x[0-9a-f]{40}$/.test(wallet)) {
        throw new Error("A registered wallet is required.");
    }

    return wallet;
}

export function createProtectedTransport({
    authenticate,
    getProvider,
    getStoredWallet
}) {
    let active = null;
    let generation = 0;

    function activate(role, wallet) {
        if (!["author", "reviewer"].includes(role)) {
            throw new Error("Invalid operational role.");
        }

        const context = Object.freeze({
            role,
            wallet: normalizeOperationalWallet(wallet),
            generation: ++generation
        });

        active = context;

        return context;
    }

    function invalidate(context) {
        if (!context || active === context) {
            active = null;
            generation++;
        }
    }

    function assertCurrent(context) {
        if (!context || active !== context) {
            throw new Error(
                "Wallet session changed. Return to your portal."
            );
        }

        if (
            normalizeOperationalWallet(getStoredWallet()) !==
            context.wallet
        ) {
            throw new Error(
                "Stored wallet changed. Return to your portal."
            );
        }
    }

    async function assertConnected(context) {
        assertCurrent(context);

        const provider = getProvider();

        if (!provider?.request) {
            throw new Error("Wallet provider unavailable.");
        }

        const accounts = await provider.request({
            method: "eth_accounts"
        });

        assertCurrent(context);

        if (
            !Array.isArray(accounts) ||
            !accounts.length ||
            normalizeOperationalWallet(accounts[0]) !==
                context.wallet
        ) {
            throw new Error(
                "Connected wallet changed or disconnected."
            );
        }
    }

    async function authorize(context) {
        await assertConnected(context);

        await authenticate(
            context.role,
            context.wallet
        );

        await assertConnected(context);
    }

    function roleForPath(path) {
        if (typeof path !== "string") return null;

        if (/^\/api\/author\/(?!orcid(?:\/|$)|email(?:\/|$)|register(?:\/|$))/.test(path)) {
            return "author";
        }

        if (/^\/api\/reviewer\/(?!orcid(?:\/|$)|email(?:\/|$)|register(?:\/|$))/.test(path)) {
            return "reviewer";
        }

        return null;
    }

    async function beforeRequest(path) {
        const role = roleForPath(path);

        if (!role) return;

        const context = active;

        if (!context || context.role !== role) {
            throw new Error(
                "An authenticated operational session is required."
            );
        }

        await authorize(context);
    }

    return Object.freeze({
        activate,
        invalidate,
        authorize,
        beforeRequest,
        assertConnected,
        roleForPath
    });
}
