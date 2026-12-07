import { rawApiJson } from "./api.js";

import {
    createWalletAuthentication
} from "./wallet-auth-core.mjs";

const authentication = createWalletAuthentication({
    request: rawApiJson,
    getProvider: () => window.ethereum
});

export const ensureWalletIdentity =
    authentication.ensureIdentity;

export const logoutWalletIdentity =
    authentication.logout;

export const getAuthenticatedContractStatus =
    authentication.contractStatus;


const registrationAuthentication = createWalletAuthentication({
    request: rawApiJson,
    getProvider: () => window.ethereum,
    purpose: "registration"
});

export const ensureRegistrationPossession =
    registrationAuthentication.ensureIdentity;
