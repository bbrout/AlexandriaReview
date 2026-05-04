// src/pages/author/AuthorDashboardPage.jsx
import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, API_BASE } from "@/lib/api";

export default function AuthorDashboardPage() {
  const navigate = useNavigate();

  const DEBUG = (import.meta.env.VITE_DEBUG_UI === "1") || import.meta.env.DEV;

  const [loading, setLoading] = useState(true);
  const [statusMsg, setStatusMsg] = useState("Initializing…");
  const [wallet, setWallet] = useState(null);
  const [orcidLocal, setOrcidLocal] = useState(null);

  const [db, setDb] = useState({
    fetched: false,
    found: null,
    orcid_id: null,
    date_registered: null,
  });

  const [trace, setTrace] = useState({
    apiBaseAtRuntime: API_BASE || "(empty)",
    steps: [],
    lastProbe: null,
  });

  const pushStep = (s) =>
    setTrace((t) => ({ ...t, steps: [...t.steps, { t: new Date().toISOString(), ...s }] }));

  const fatal = (msg) => {
    setStatusMsg(msg);
    setLoading(false);
  };

  const checkAuthor = async (w) => {
    pushStep({ kind: "fetch:start", request: `/api/check-author/${w}` });
    const resp = await api(`/api/check-author/${w}`);
    const json = await resp.json();
    setTrace((t) => ({
      ...t,
      lastProbe: {
        t: new Date().toISOString(),
        request: `/api/check-author/${w}`,
        status: resp.status,
        ok: resp.ok,
        json,
      },
    }));
    if (!resp.ok) throw new Error(`check-author failed: ${resp.status}`);
    return {
      exists: !!json?.exists,
      orcid_id: json?.orcidId || json?.orcid_id || null,
      date_registered: json?.date_registered || null,
    };
  };

  // Best-effort disconnect + local cleanup
  const disconnectWallet = async () => {
    try {
      if (window.ethereum?.request) {
        // MetaMask supports this; other wallets may just no-op
        await window.ethereum.request({
          method: 'wallet_revokePermissions',
          params: [{ eth_accounts: {} }],
        }).catch(() => {});
      }
    } catch (_) {}

    // Clear session/local app state
    try {
      sessionStorage.removeItem('wallet');       // wallet is session-scoped
      localStorage.removeItem('postOrcidReturn'); // harmless if absent
    } catch {}

    setWallet(null);
    setOrcidLocal(null);
    setDb({ fetched: false, found: null, orcid_id: null, date_registered: null });
    setStatusMsg("Wallet disconnected.");

    // Bounce to main page
    navigate("/", { replace: true });
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setLoading(true);

        const w = (sessionStorage.getItem("wallet") || "").toLowerCase();
        const ol = localStorage.getItem("orcid_id") || null;
        pushStep({ kind: "sessionStorage", wallet: w || null, orcid_id: ol || null });

        // Only hard-fail if wallet is missing.
        if (!w) {
          setWallet(null);
          setOrcidLocal(ol || null);
          fatal("No wallet in local storage. Returning to main menu…");
          setTimeout(() => navigate("/", { replace: true }), 800);
          return;
        }

        setWallet(w);
        setOrcidLocal(ol);

        // Always ask the DB; we trust DB as source of truth.
        const data = await checkAuthor(w);

        if (!data?.exists || !data?.orcid_id) {
          fatal("Author record not found in database or ORCID not linked.");
          return;
        }

        // Sync local ORCID to DB.
        localStorage.setItem("orcid_id", data.orcid_id);
        pushStep({ kind: "localStorage:update", orcid_id: data.orcid_id });

        // If both exist and mismatch (rare now), treat as an error.
        if (ol && data.orcid_id && ol !== data.orcid_id) {
          fatal("ORCID mismatch detected between local and database.");
          return;
        }

        setDb({
          fetched: true,
          found: true,
          orcid_id: data.orcid_id || null,
          date_registered: data.date_registered || null,
        });

        setStatusMsg("Record found.");
        setLoading(false);
      } catch (e) {
        pushStep({ kind: "error", message: String(e) });
        fatal("Network/Server error while loading record.");
        setTimeout(() => navigate("/", { replace: true }), 1200);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [navigate]);

  const displayOrcid = db?.orcid_id || orcidLocal || "—";
  const isReady =
    !loading &&
    wallet &&
    db?.found === true &&
    (db?.orcid_id || orcidLocal);

  useEffect(() => {
    if (!window.ethereum) return;

    const handleAccountsChanged = (accounts) => {
      const addr = (accounts?.[0] || "").toLowerCase();
      if (!addr) {
        // No accounts → treat as disconnected
        disconnectWallet();
      }
    };

    window.ethereum.on?.("accountsChanged", handleAccountsChanged);
    return () => {
      window.ethereum?.removeListener?.("accountsChanged", handleAccountsChanged);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);


  return (
    <div>
      <div>
        <h1 className="text-3xl font-bold mb-2">Author Dashboard</h1>

        {isReady ? (
          <>
            {!DEBUG ? (
              <div className="rounded-xl border bg-white p-4 shadow-sm mb-6">
                <p className="mb-2">
                  <span className="font-semibold">Welcome!</span>
                </p>
                <p className="mb-2">
                  <span className="font-semibold">Wallet:</span>{" "}
                  <span className="font-mono break-all">{wallet}</span>
                </p>
                <p>
                  <span className="font-semibold">ORCID ID:</span>{" "}
                  {displayOrcid}
                </p>
              </div>
            ) : (
              // DEBUG summary (your existing detailed block)
              <div className="rounded-xl border bg-white p-4 shadow-sm mb-6">
                <div className="grid gap-3">
                  <div>
                    <div className="text-xs text-gray-500 uppercase tracking-wide">Wallet</div>
                    <div className="font-mono break-all">{wallet || "—"}</div>
                  </div>
                  <div>
                    <div className="text-xs text-gray-500 uppercase tracking-wide">DB record</div>
                    <div className="font-mono">{db?.found ? "found" : "not found"}</div>
                  </div>
                  <div>
                    <div className="text-xs text-gray-500 uppercase tracking-wide">ORCID (local)</div>
                    <div className="font-mono break-all">{orcidLocal || "—"}</div>
                  </div>
                  <div>
                    <div className="text-xs text-gray-500 uppercase tracking-wide">ORCID (database)</div>
                    <div className="font-mono break-all">{db?.orcid_id || "—"}</div>
                  </div>
                  <div>
                    <div className="text-xs text-gray-500 uppercase tracking-wide">Registered</div>
                    <div className="font-mono">
                      {db?.date_registered ? new Date(db.date_registered).toLocaleString() : "—"}
                    </div>
                  </div>
                </div>
              </div>
            )}

 <div className="flex justify-center mt-6">
  <button
    onClick={() => navigate("/")}
    className="py-2 px-4 bg-blue-600 hover:bg-blue-700 text-white rounded-lg"
  >
    Return to Main Menu
  </button>

  <button
    onClick={() => navigate("/author/submission")}
    className="ml-3 py-2 px-4 bg-green-600 hover:bg-green-700 text-white rounded-lg"
  >
    Submission Portal
  </button>

  <button
    onClick={() => navigate("/author/funding")}
    className="ml-3 py-2 px-4 bg-purple-600 hover:bg-purple-700 text-white rounded-lg"
  >
    Manage Funding
  </button>
  <button
    onClick={() => navigate("/author/terms")}
    className="ml-3 py-2 px-4 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg"
  >
    Author Terms
  </button>

  <button
    onClick={disconnectWallet}
    className="ml-3 py-2 px-4 bg-gray-200 hover:bg-gray-300 text-gray-900 rounded-lg"
  >
    Disconnect Wallet
  </button>
</div>

        </>
        ) : (
          // Error state — one button back to Main Page
          <div className="rounded-xl border border-red-300 bg-red-50 text-red-800 p-4 shadow-sm">
            <p className="font-semibold mb-1">Author not registered / no wallet connected.</p>
            <p className="text-sm mb-4">
              {statusMsg || "Please return to the main page and start again from the Author Portal."}
            </p>
            <div className="flex justify-center">
              <button
                onClick={() => navigate("/")}
                className="py-2 px-4 bg-red-600 hover:bg-red-700 text-white rounded-lg"
              >
                Return to Main Page
              </button>
            </div>
          </div>
        )}

        {/* Debug-only trace */}
        {DEBUG && (
          <div className="mt-8 w-full max-w-3xl text-left">
            <h2 className="text-lg font-semibold mb-2">Debug Trace</h2>
            <div className="rounded-md border bg-white p-3 overflow-auto">
              <pre className="text-xs leading-5 whitespace-pre-wrap break-words">
                {JSON.stringify(
                  {
                    apiBaseAtRuntime: API_BASE,
                    loading,
                    statusMsg,
                    wallet,
                    orcidLocal,
                    db,
                    lastProbe: trace.lastProbe,
                    steps: trace.steps,
                  },
                  null,
                  2
                )}
              </pre>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
