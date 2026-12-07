import { logoutWalletIdentity as terminateWalletSession } from "../../lib/wallet-auth.js";

import {
    ensureWalletIdentity,
    ensureRegistrationPossession,
    getAuthenticatedContractStatus
} from "@/lib/wallet-auth";
// src/pages/author/AuthorLandingPage.jsx
import React, { useEffect, useState, useMemo } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { api, apiJson } from "@/lib/api";

export default function AuthorLandingPage() {
  const navigate = useNavigate();
  const location = useLocation();

  // Debug UI on when Vite dev or flag set
  const DEBUG = (import.meta.env.VITE_DEBUG_UI === "1") || import.meta.env.DEV;

  // State
  const [walletConnected, setWalletConnected] = useState(false);
  const [walletAddress, setWalletAddress] = useState(null);
  const [walletFound, setWalletFound] = useState(false);
  const [orcidId, setOrcidId] = useState("");
  const [authorEmail, setAuthorEmail] = useState("");
  const [emailVerified, setEmailVerified] = useState(false);
const [orcidSignedOut, setOrcidSignedOut] = useState(
  localStorage.getItem("orcid_signed_out") === "1"
);
  const [emailStatusMsg, setEmailStatusMsg] = useState("");
  const [emailErrorMsg, setEmailErrorMsg] = useState("");
  const [confirmedFound, setConfirmedFound] = useState(false);
  const [debugInfo, setDebugInfo] = useState(null);

  // Are we sitting on (or came from) the callback path?
  const cameFromCallback = useMemo(
    () => location.pathname.includes("/author/author-orcid-callback"),
    [location.pathname]
  );

  // --- helpers --------------------------------------------------------------

// Add beside your other helpers in AuthorLandingPage.jsx
const disconnectWallet = async () => {

    // Invalidate the server session before revoking
    // wallet permissions or clearing local credentials.
    try {
      await terminateWalletSession("author");
    } catch (error) {
      console.error("Server logout failed");
      window.alert(
        "Server logout could not be confirmed. " +
        "Local wallet access will still be disconnected."
      );
    }

  try {
    // Best-effort revoke account access (MetaMask supports this)
    if (window.ethereum?.request) {
      await window.ethereum.request({
        method: 'wallet_revokePermissions',
        params: [{ eth_accounts: {} }],
      }).catch(() => {});
    }
  } catch (_) {}

  // Clear your app state + storage
  sessionStorage.removeItem('wallet');
  localStorage.removeItem('orcid_id');
  localStorage.removeItem('postOrcidReturn');

  setWalletConnected(false);
  setWalletAddress(null);
  setWalletFound(false);
  setOrcidId('');
  setConfirmedFound(false);
  setDebugInfo(null);
};

  // DEBUG helper: probe the API and record result

const debugCheck = async (address) => {
  if (!DEBUG || !address) return;
  const entry = {
    t: new Date().toISOString(),
    walletPassedIn: address,
    request: `/api/check-author/${address}`,
    status: null, ok: false, data: null, error: null, hint: null,
  };
  try {
    const { ok, status, json } = await apiJson(`/api/check-author/${address}`);
    entry.status = status;
    entry.ok = ok;
    entry.data = json ?? {};
  } catch (e) {
    entry.error = String(e);
    entry.hint = "Likely a proxy 5xx without CORS; try Retry.";
  }
  setDebugInfo(entry);
};

const checkAuthorExists = async (address) => {
  try {
    const { ok, status, json } = await apiJson(`/api/check-author/${address}`);

    if (status === 404 || !ok) {
      setWalletFound(false);
      setOrcidId("");
      setAuthorEmail("");
      setEmailVerified(false);
      setConfirmedFound(false);
      localStorage.removeItem("orcid_id");
      return { exists: false };
    }

    const exists = !!json?.exists;
    const oid = json?.orcidId || json?.orcid_id || "";

    if (exists) {
      setWalletFound(true);
      setOrcidId(oid || "");
      setAuthorEmail(json?.authorEmail || "");
      setEmailVerified(!!json?.emailVerified);
      setConfirmedFound(true);
      if (oid) localStorage.setItem("orcid_id", oid);
      else localStorage.removeItem("orcid_id");
    } else {
      setWalletFound(false);
      setOrcidId("");
      setAuthorEmail("");
      setEmailVerified(false);
      setConfirmedFound(false);
      localStorage.removeItem("orcid_id");
    }
    return json;
  } catch (err) {
    console.error("Failed to check author in database:", err);
    return null;
  }
};

  function buildOrcidAuthorizeUrl() {
    const clientId = import.meta.env.VITE_ORCID_CLIENT_ID;
    const redirectUri =
      import.meta.env.VITE_ORCID_REDIRECT_URI ||
      `${window.location.origin}/author/author-orcid-callback`;
    const authUrl =
      import.meta.env.VITE_ORCID_AUTH_URL ||
      "https://orcid.org/oauth/authorize";

    const params = new URLSearchParams({
      client_id: clientId,
      response_type: "code",
      scope: "openid",
      redirect_uri: redirectUri,
    });
    return `${authUrl}?${params.toString()}`;
  }

  const connectWallet = async () => {
    try {
      if (!window.ethereum?.request) {
        alert("No Ethereum provider found (e.g., MetaMask).");
        return;
      }
      const accounts = await window.ethereum.request({
        method: "eth_requestAccounts",
      });
      const address = (accounts?.[0] || "").toLowerCase();

      setWalletConnected(true);
      setWalletAddress(address);
      sessionStorage.setItem("wallet", address);

      const data = await checkAuthorExists(address);
      await debugCheck(address);

      // Dashboard entry is handled by the
      // authenticated verified-record effect.
    } catch (err) {
      console.error("Wallet connection failed:", err);
    }
  };

const startOrcid = async () => {
  if (!walletAddress) {
    alert("Please connect your wallet first.");
    return;
  }

  localStorage.removeItem("orcid_id");
  sessionStorage.removeItem("orcid_callback_processed");
  sessionStorage.removeItem("orcid_code");
  sessionStorage.removeItem("orcid_state");
  sessionStorage.removeItem("orcid_id");

  sessionStorage.setItem("wallet", walletAddress);
  localStorage.setItem("postOrcidReturn", "/author/landing");

  try {
    await ensureRegistrationPossession("author", walletAddress);

    const { ok, json } = await apiJson(
      `/api/author/orcid/login?wallet=${encodeURIComponent(walletAddress)}`
    );

    if (!ok || !json?.url) {
      console.error("orcid/login failed", json);
      alert("Could not start ORCID login. Try again.");
      return;
    }

    window.location.href = json.url;
  } catch (e) {
    console.error("orcid/login error", e);
    alert("ORCID login failed. Please try again.");
  }
};


  const returnToMain = () => navigate("/");

  // --- effects -------------------------------------------------------------

  // On mount: try to see if a wallet is already connected
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (window.ethereum?.request) {
        try {
          const accounts = await window.ethereum.request({
            method: "eth_accounts",
          });
          if (cancelled) return;
          if (accounts.length > 0) {
            const addr = (accounts[0] || "").toLowerCase();
            setWalletConnected(true);
            setWalletAddress(addr);
            await checkAuthorExists(addr);
            await debugCheck(addr);
          }
        } catch (e) {
          console.warn("eth_accounts failed:", e);
        }
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Only navigate when we have a confirmed DB record
  useEffect(() => {
    let cancelled = false;

    if (walletConnected && confirmedFound && orcidId && emailVerified) {
      (async () => {
        try {
          await ensureWalletIdentity("author", walletAddress);

          if (cancelled) return;

          sessionStorage.setItem("wallet", walletAddress);
          localStorage.setItem("orcid_id", orcidId);

          navigate("/author-dashboard", { replace: true });
        } catch (error) {
          if (!cancelled) {
            setEmailErrorMsg(
              error?.message ||
              "Registered wallet authentication failed."
            );
          }
        }
      })();
    }

    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [walletConnected, walletAddress, confirmedFound, orcidId, emailVerified]);

  // If we returned from ORCID (callback set a flag), re-check once
  useEffect(() => {
    const pending = localStorage.getItem("postOrcidReturn");
    if (!pending) return;
    localStorage.removeItem("postOrcidReturn");
    if (walletAddress) {
      (async () => {
        await checkAuthorExists(walletAddress);
        await debugCheck(walletAddress);
      })();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [walletAddress]);

// Listen for account changes in the wallet and keep UI in sync
useEffect(() => {
  if (!window.ethereum) return;

  const handleAccountsChanged = (accounts) => {
    const addr = (accounts?.[0] || "").toLowerCase();
    if (!addr) {
      // user removed all accounts / disconnected in the wallet UI
      disconnectWallet();
      return;
    }
    setWalletConnected(true);
    setWalletAddress(addr);
    // re-check DB for the new address
    checkAuthorExists(addr);
    debugCheck(addr);
  };

  window.ethereum.on?.("accountsChanged", handleAccountsChanged);
  return () => {
    window.ethereum?.removeListener?.("accountsChanged", handleAccountsChanged);
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, []);




  // --- render --------------------------------------------------------------

  return (
    <div className="min-h-screen flex flex-col items-center justify-center text-center px-4 bg-gray-50">
      <h1 className="text-3xl font-bold mb-4">Author Portal</h1>

      {/* Wallet NOT connected */}
      {!walletConnected ? (
        <>
          <p className="text-gray-700 mb-6">
            No wallet connected. Please connect your wallet.
          </p>
          <div className="flex flex-col gap-4 w-full max-w-sm">
            <button
              onClick={connectWallet}
              className="py-2 px-4 bg-green-600 hover:bg-green-700 text-white rounded"
            >
              Connect Wallet
            </button>
            <button
              onClick={returnToMain}
              className="py-2 px-4 bg-gray-400 hover:bg-gray-500 text-white rounded"
            >
              Return to Main Page
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="text-gray-800 mb-2">
            Connected as: <span className="font-mono">{walletAddress}</span>
            {walletConnected && (
              <button
                onClick={disconnectWallet}
                className="mt-2 py-2 px-4 bg-gray-200 hover:bg-gray-300 rounded"
              >
                Disconnect Wallet
              </button>
            )}
          </p>

          {DEBUG && debugInfo && !debugInfo.ok && (
            <div className="mb-4 text-sm text-red-700">
              Last check failed ({debugInfo.error || "unknown error"}).
              <button
                onClick={() => { checkAuthorExists(walletAddress); debugCheck(walletAddress); }}
                className="ml-3 py-1 px-3 bg-red-600 hover:bg-red-700 text-white rounded"
              >
                Retry
              </button>
            </div>
          )}

          {DEBUG && (
            <p className="text-gray-800 mb-4">
              ORCID:&nbsp;
              {orcidId ? (
                <a
                  className="text-blue-700 underline"
                  href={`https://orcid.org/${orcidId}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  {orcidId}
                </a>
              ) : (
                <span className="text-gray-500">not linked</span>
              )}
            </p>
          )}

{/* If not registered or ORCID missing, show ORCID steps. Otherwise show email verification. */}
{!walletFound || !orcidId ? (
  <>
    {!walletFound && (
      <p className="text-yellow-700 font-semibold mb-2">
        You are not registered yet as an author.
      </p>
    )}

    {walletFound && !orcidId && (
      <p className="text-yellow-700 font-semibold mb-2">
        (Invariant breach) Record says found, but ORCID missing.
      </p>
    )}

    <div className="flex flex-col gap-4 w-full max-w-sm mt-4">
      <a
        href="https://orcid.org/signout"
        target="_blank"
        rel="noreferrer"
        className="py-2 px-4 bg-red-600 hover:bg-red-700 text-white rounded text-center"
      >
        Step 1: Sign out of ORCID first with !!**this link**!!. DO NOT SIGN BACK IN.
        <br />
        Then return to this tab.
        <br />
        If you do not sign out of all ORCID instances on this device before connecting,
        <br />
        you may connect the wrong ORCID identity to this wallet and block yourself.
      </a>

      <button
        onClick={startOrcid}
        className="py-2 px-4 bg-blue-600 hover:bg-blue-700 text-white rounded"
      >
        Step 2: Connect ORCID
        <br />After step 1 sign in here to the correct account.
      </button>

      <button
        onClick={returnToMain}
        className="py-2 px-4 bg-gray-400 hover:bg-gray-500 text-white rounded"
      >
        Return to Main Page
      </button>
    </div>
  </>
) : (
  <>
    <div className="text-gray-600 mt-4">
      ORCID connected.
    </div>

    <div className="mt-4 w-full max-w-md">
      <label className="block mb-2 font-semibold">
        Author Email
      </label>

      <input
        type="email"
        value={authorEmail}
        onChange={(e) => setAuthorEmail(e.target.value)}
        placeholder="Enter author email"
        className="w-full border rounded px-3 py-2"
      />

      <div className="mt-2 text-sm">
        Email verified: {emailVerified ? "YES" : "NO"}
      </div>

      <button
        onClick={async () => {
          setEmailStatusMsg("");
          setEmailErrorMsg("");

          if (!authorEmail || !authorEmail.includes("@")) {
            setEmailErrorMsg("Enter a valid author email.");
            return;
          }

          try {
            await ensureRegistrationPossession(
              "author", walletAddress
            );

            const { ok, json } = await apiJson(
              "/api/author/email/request-verification",
              {
                method: "POST",
                body: {
                  wallet: walletAddress,
                  author_email: authorEmail,
                },
              }
            );

            if (!ok || !json?.ok) {
              setEmailErrorMsg(json?.error || "Failed to send verification email.");
              return;
            }

            setEmailStatusMsg("Verification email sent. Check your inbox.");
          } catch (e) {
            console.error(e);
            setEmailErrorMsg("Network error sending verification email.");
          }
        }}
        className="mt-3 py-2 px-4 bg-green-600 hover:bg-green-700 text-white rounded"
      >
        Send verification email
      </button>

      {emailStatusMsg && (
        <p className="text-green-700 mt-2">{emailStatusMsg}</p>
      )}

      {emailErrorMsg && (
        <p className="text-red-700 mt-2">{emailErrorMsg}</p>
      )}

      <button
        onClick={returnToMain}
        className="mt-3 py-2 px-4 bg-gray-500 hover:bg-gray-600 text-white rounded"
      >
        Return to Main Menu
      </button>

      {!emailVerified && (
        <p className="text-yellow-700 mt-4 font-semibold">
          Email not verified yet. Please verify your email before continuing to the dashboard.
        </p>
      )}
    </div>
  </>
)}
        </>
      )}

      {DEBUG && (
        <div className="mt-8 w-full max-w-3xl text-left">
          <h2 className="text-lg font-semibold mb-2">Debug: DB Probe</h2>
          <div className="rounded-md border bg-white p-3 overflow-auto">
            <pre className="text-xs leading-5 whitespace-pre-wrap break-words">
              {JSON.stringify(
                {
                  walletConnected,
                  walletAddress,
                  walletFound,
                  orcidId,
                  confirmedFound,
                  cameFromCallback,
                  lastProbe: debugInfo,
                },
                null,
                2
              )}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
