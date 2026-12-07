import { installOperationalAuthorization } from "./api.js";
import {
    createProtectedTransport
} from "./protected-transport.mjs";

import {
    ensureWalletIdentity
} from "./wallet-auth.js";

export const operationalSession = createProtectedTransport({
    authenticate: ensureWalletIdentity,
    getProvider: () => window.ethereum,
    getStoredWallet: () => sessionStorage.getItem("wallet")
});


installOperationalAuthorization(
    operationalSession.beforeRequest
);
