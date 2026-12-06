import { ensureRegistrationPossession } from "@/lib/wallet-auth";
// src/pages/reviewer/ReviewerRegistrationPage.jsx
import React, { useEffect, useMemo, useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { apiJson } from "@/lib/api";

const isEth = (w) => /^0x[0-9a-fA-F]{40}$/.test(String(w || "").trim());
const normAddr = (w) => String(w || "").trim().toLowerCase();
const nicknameOK = (s) => {
  const v = String(s || "").trim();
  return v.length >= 2 && v.length <= 32 && /^[a-zA-Z0-9._-]+$/.test(v);
};

export default function ReviewerRegistrationPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const DEBUG = (import.meta.env.VITE_DEBUG_UI === "1") || import.meta.env.DEV;

  const cameFromCallback = useMemo(
    () => location.pathname.includes("/reviewer/reviewer-orcid-callback"),
    [location.pathname]
  );

  // ---- state
  const [walletConnected, setWalletConnected] = useState(false);
  const [walletAddress,   setWalletAddress]   = useState(null);
  const [walletFound,     setWalletFound]     = useState(false);
  const [orcidId,         setOrcidId]         = useState("");
  const [nickname,        setNickname]        = useState("");
  const [confirmedFound,  setConfirmedFound]  = useState(false);
  const [debugInfo,       setDebugInfo]       = useState(null);
  const [reviewerEmail, setReviewerEmail] = useState("");
  const [emailVerified, setEmailVerified] = useState(false); 
  const [emailStatusMsg, setEmailStatusMsg] = useState("");
  const [emailErrorMsg, setEmailErrorMsg] = useState("");

  // ORCID debug
  const [orcidReq,  setOrcidReq]  = useState(null); // { url, ts }
  const [orcidResp, setOrcidResp] = useState(null); // { ok, status, json }
  const [orcidErr,  setOrcidErr]  = useState(null); // string

  // Banner message if already registered
  const [alreadyMsg, setAlreadyMsg] = useState("");
  const [registrationError, setRegistrationError] = useState("");

  // ---- helpers
  const disconnectWallet = async () => {
    try {
      if (window.ethereum?.request) {
        await window.ethereum
          .request({
            method: "wallet_revokePermissions",
            params: [{ eth_accounts: {} }],
          })
          .catch(() => {});
      }
    } catch (_) {}
    sessionStorage.removeItem("wallet");
    localStorage.removeItem("orcid_id");
    localStorage.removeItem("postOrcidReturn");
    setWalletConnected(false);
    setWalletAddress(null);
    setWalletFound(false);
    setOrcidId("");
    setConfirmedFound(false);
    setDebugInfo(null);
  };

  const debugCheck = async (address) => {
    if (!DEBUG || !address) return;
    const entry = {
      t: new Date().toISOString(),
      walletPassedIn: address,
      request: `/api/check-reviewer/${address}`,
      status: null,
      ok: false,
      data: null,
      error: null,
    };
    try {
      const { ok, status, json } = await apiJson(`/api/check-reviewer/${address}`);
      entry.status = status;
      entry.ok = ok;
      entry.data = json ?? {};
    } catch (e) {
      entry.error = String(e);
    }
    setDebugInfo(entry);
  };

  const checkReviewerExists = async (address) => {
    try {
      const { ok, status, json } = await apiJson(`/api/check-reviewer/${address}`);
        if (status === 404 || !ok) {
          setWalletFound(false);
          setOrcidId("");
          setReviewerEmail("");
          setEmailVerified(false);
          setConfirmedFound(false);
          localStorage.removeItem("orcid_id");
          setAlreadyMsg("");
          return { exists: false };
        }
      const exists = !!json?.exists;
      const oid = json?.orcidId || json?.orcid_id || "";
      if (exists) {
        setWalletFound(true);
        setOrcidId(oid || "");
        setReviewerEmail(json?.email || "");
        setEmailVerified(!!json?.emailVerified);
        setConfirmedFound(true);
        if (oid) localStorage.setItem("orcid_id", oid);
        else localStorage.removeItem("orcid_id");
        if (json?.nickname && !nickname) setNickname(String(json.nickname));
        const who = json?.nickname ? `“${json.nickname}”` : "this wallet";
        setAlreadyMsg(`An account for ${who} already exists. Please sign in instead.`);
      } else {
        setReviewerEmail("");
        setEmailVerified(false);
        setWalletFound(false);
        setOrcidId("");
        setConfirmedFound(false);
        localStorage.removeItem("orcid_id");
        setAlreadyMsg("");
      }
      return json;
    } catch (err) {
      console.error("Failed to check reviewer in database:", err);
      return null;
    }
  };

  const connectWallet = async () => {
    try {
      if (!window.ethereum?.request) {
        alert("No Ethereum provider found (e.g., MetaMask).");
        return;
      }
      const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
      const address = normAddr(accounts?.[0] || "");
      if (!isEth(address)) {
        alert("Please select a valid wallet/account.");
        return;
      }
      setWalletConnected(true);
      setWalletAddress(address);
      sessionStorage.setItem("wallet", address);

      const data = await checkReviewerExists(address);
      await debugCheck(address);

      if (data?.exists && (data?.orcidId || data?.orcid_id)) {
        navigate("/reviewer-dashboard", { replace: true });
        return;
      }
    } catch (err) {
      console.error("Wallet connection failed:", err);
    }
  };

  const startOrcid = async () => {
    if (!walletAddress) {
      alert("Please connect your wallet first.");
      return;
    }
    if (!nicknameOK(nickname)) {
      alert("Please enter a valid nickname (2–32 chars: letters, numbers, . _ -).");
      return;
    }
    sessionStorage.setItem("wallet", walletAddress);
    localStorage.setItem("postOrcidReturn", "/reviewer/register");

    const params = new URLSearchParams({
      wallet: walletAddress,
      nickname: nickname.trim(),
    });
    const url = `/api/reviewer/orcid/login?${params.toString()}`;

    if (DEBUG) {
      setOrcidReq({ url, ts: new Date().toISOString() });
      setOrcidResp(null);
      setOrcidErr(null);
    }

    try {
      await ensureRegistrationPossession(
        "reviewer", walletAddress
      );

      const { ok, status, json } = await apiJson(url);
      if (DEBUG) setOrcidResp({ ok, status, json });
      if (!ok || !json?.url) {
        console.error("reviewer orcid/login failed", json);
        alert("Could not start ORCID login. Try again.");
        return;
      }
      window.location.href = json.url;
    } catch (e) {
      console.error("reviewer orcid/login error", e);
      if (DEBUG) setOrcidErr(String(e));
      alert("ORCID login failed. Please try again.");
    }
  };

  const returnToMain = () => navigate("/");

  // ---- effects
useEffect(() => {
  const msg = localStorage.getItem("reviewerRegistrationError");
  if (msg) {
    setRegistrationError(msg);
    localStorage.removeItem("reviewerRegistrationError");
  }
}, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (window.ethereum?.request) {
        try {
          const accounts = await window.ethereum.request({ method: "eth_accounts" });
          if (cancelled) return;
          if (accounts.length > 0) {
            const addr = normAddr(accounts[0] || "");
            if (isEth(addr)) {
              setWalletConnected(true);
              setWalletAddress(addr);
              await checkReviewerExists(addr);
              await debugCheck(addr);
            }
          }
        } catch (e) {
          console.warn("eth_accounts failed:", e);
        }
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (walletConnected && confirmedFound && orcidId && emailVerified) {
      sessionStorage.setItem("wallet", walletAddress || "");
      localStorage.setItem("orcid_id", orcidId);
      navigate("/reviewer-dashboard", { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [walletConnected, confirmedFound, orcidId, emailVerified]);

  useEffect(() => {
    const pending = localStorage.getItem("postOrcidReturn");
    if (!pending) return;
    localStorage.removeItem("postOrcidReturn");
    if (walletAddress) {
      (async () => {
        await checkReviewerExists(walletAddress);
        await debugCheck(walletAddress);
      })();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [walletAddress]);

  useEffect(() => {
    if (!window.ethereum) return;
    const handleAccountsChanged = (accounts) => {
      const addr = normAddr(accounts?.[0] || "");
      if (!addr) { disconnectWallet(); return; }
      setWalletConnected(true);
      setWalletAddress(addr);
      checkReviewerExists(addr);
      debugCheck(addr);
    };
    window.ethereum.on?.("accountsChanged", handleAccountsChanged);
    return () => {
      window.ethereum?.removeListener?.("accountsChanged", handleAccountsChanged);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- render
  return (
    <>
      {alreadyMsg && (
        <div className="w-full max-w-sm mx-auto mt-4 bg-amber-50 border border-amber-300 text-amber-900 rounded p-3 mb-4">
          <p className="mb-3 font-medium">{alreadyMsg}</p>
          <div className="flex gap-3">
            <button
              onClick={() => navigate("/reviewer")}
              className="py-2 px-4 bg-gray-600 hover:bg-gray-700 text-white rounded"
            >
              Return to Reviewer Portal
            </button>
            <button
              onClick={() => navigate("/reviewer-dashboard")}
              className="py-2 px-4 bg-blue-600 hover:bg-blue-700 text-white rounded"
            >
              Go to Dashboard
            </button>
          </div>
        </div>
      )}

      <div className="min-h-screen flex flex-col items-center justify-center text-center px-4 bg-gray-50">
        <h1 className="text-3xl font-bold mb-4">Reviewer Registration</h1>
{registrationError && (
  <div className="w-full max-w-sm bg-red-50 border border-red-300 text-red-800 rounded p-3 mb-4">
    {registrationError}
  </div>
)}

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
                  className="ml-3 py-1 px-3 bg-gray-200 hover:bg-gray-300 rounded"
                >
                  Disconnect Wallet
                </button>
              )}
            </p>

            <div className="w-full max-w-sm text-left bg-white border rounded p-4 mt-4">
              <label className="block text-sm font-medium mb-1">
                Public Nickname (required)
              </label>
              <input
                className="w-full border rounded p-2"
                placeholder="e.g., SpiralSage"
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
              />
              <p className="text-xs text-gray-600 mt-1">
                2–32 characters. Letters, numbers, dot, underscore, or hyphen.
              </p>
            </div>

            {DEBUG && (
              <p className="text-gray-800 my-4">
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

            {!walletFound || !orcidId ? (
              <div className="flex flex-col gap-4 w-full max-w-sm mt-4">
                {!walletFound && (
                  <p className="text-yellow-700 font-semibold">
                    You are not registered yet as a reviewer.
                  </p>
                )}

<a
  href="https://orcid.org/signout"
  target="_blank"
  rel="noreferrer"
  className="py-2 px-4 bg-red-600 hover:bg-red-700 text-white rounded text-center"
>
  Step 1: Sign out of ORCID first. DO NOT SIGN BACK IN.
  <br />
  Then return to this tab.
</a>

<button
  onClick={startOrcid}
  className="py-2 px-4 bg-blue-600 hover:bg-blue-700 text-white rounded"
>
  Step 2: Register with ORCID
</button>

                <button
                  onClick={returnToMain}
                  className="py-2 px-4 bg-gray-400 hover:bg-gray-500 text-white rounded"
                >
                  Return to Main Page
                </button>
              </div>
) : (
  <div className="mt-4 w-full max-w-md">
    <p className="text-gray-600 mb-3">ORCID connected.</p>

    <label className="block mb-2 font-semibold">
      Reviewer Email
    </label>

    <input
      type="email"
      value={reviewerEmail}
      onChange={(e) => setReviewerEmail(e.target.value)}
      placeholder="Enter reviewer email"
      className="w-full border rounded px-3 py-2"
    />

    <div className="mt-2 text-sm">
      Email verified: {emailVerified ? "YES" : "NO"}
    </div>

    {!emailVerified && (
      <>
        <button
          onClick={async () => {
            setEmailStatusMsg("");
            setEmailErrorMsg("");

            if (!reviewerEmail || !reviewerEmail.includes("@")) {
              setEmailErrorMsg("Enter a valid reviewer email.");
              return;
            }

            try {
              await ensureRegistrationPossession(
                "reviewer", walletAddress
              );

              const { ok, json } = await apiJson(
                "/api/reviewer/email/request-verification",
                {
                  method: "POST",
                  body: {
                    wallet: walletAddress,
                    email: reviewerEmail,
                  },
                }
              );

              if (!ok || !json?.ok) {
                setEmailErrorMsg(
                  json?.message ||
                    json?.error ||
                    "Failed to send verification email."
                );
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

        <p className="text-yellow-700 mt-4 font-semibold">
          Email not verified yet. Please verify your email before continuing to the dashboard.
        </p>
      </>
    )}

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
  </div>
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
                        nickname,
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

            {DEBUG && (
              <div className="mt-6 w-full max-w-3xl text-left">
                <h2 className="text-lg font-semibold mb-2">Debug: ORCID Login Click</h2>
                <div className="rounded-md border bg-white p-3 overflow-auto">
                  <pre className="text-xs leading-5 whitespace-pre-wrap break-words">
                    {JSON.stringify(
                      {
                        request: orcidReq,   // { url, ts }
                        response: orcidResp, // { ok, status, json }
                        error: orcidErr      // string
                      },
                      null,
                      2
                    )}
                  </pre>
                  <div className="text-xs text-gray-600 mt-2">
                    Tip: If <code>response</code> is empty and <code>error</code> says <em>Failed to fetch</em>,
                    it’s almost always CORS or a gateway/proxy (502/504) issue before the app.
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}
