// src/pages/reviewer/ReviewerDashboardPage.jsx
import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, API_BASE } from "@/lib/api";

export default function ReviewerDashboardPage() {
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
    nickname: null,
  });

  const [trace, setTrace] = useState({
    apiBaseAtRuntime: API_BASE || "(empty)",
    steps: [],
    lastProbe: null,
  });

  const pushStep = (s) =>
    setTrace((t) => ({
      ...t,
      steps: [...t.steps, { t: new Date().toISOString(), ...s }],
    }));

  const fatal = (msg) => {
    setStatusMsg(msg);
    setLoading(false);
  };

  const checkReviewer = async (w) => {
    pushStep({ kind: "fetch:start", request: `/api/check-reviewer/${w}` });
    const resp = await api(`/api/check-reviewer/${w}`);
    const json = await resp.json().catch(() => ({}));
    setTrace((t) => ({
      ...t,
      lastProbe: {
        t: new Date().toISOString(),
        request: `/api/check-reviewer/${w}`,
        status: resp.status,
        ok: resp.ok,
        json,
      },
    }));
    if (!resp.ok) throw new Error(`check-reviewer failed: ${resp.status}`);
    return {
      exists: !!json?.exists,
      orcid_id: json?.orcidId || json?.orcid_id || null,
      date_registered: json?.date_registered || null,
      nickname: json?.nickname || null,
    };
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setLoading(true);

        const w = (sessionStorage.getItem("wallet") || "").toLowerCase();
        const ol = localStorage.getItem("orcid_id") || null;
        pushStep({
          kind: "sessionStorage",
          wallet: w || null,
          orcid_id: ol || null,
        });

        if (!w) {
          setWallet(null);
          setOrcidLocal(ol || null);
          fatal("No wallet in local storage. Returning to main menu…");
          setTimeout(() => navigate("/", { replace: true }), 800);
          return;
        }

        setWallet(w);
        setOrcidLocal(ol);

        // DB is source of truth
        const data = await checkReviewer(w);

        if (!data?.exists || !data?.orcid_id) {
          fatal("Reviewer record not found in database or ORCID not linked.");
          return;
        }

        // Sync local ORCID to DB value
        localStorage.setItem("orcid_id", data.orcid_id);
        pushStep({ kind: "localStorage:update", orcid_id: data.orcid_id });

        // If both exist and mismatch, treat as error
        if (ol && data.orcid_id && ol !== data.orcid_id) {
          fatal("ORCID mismatch detected between local and database.");
          return;
        }

        if (cancelled) return;
        setDb({
          fetched: true,
          found: true,
          orcid_id: data.orcid_id || null,
          date_registered: data.date_registered || null,
          nickname: data.nickname || null,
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigate]);

  const displayOrcid = db?.orcid_id || orcidLocal || "—";

  const isReady =
    !loading &&
    wallet &&
    db?.found === true &&
    (db?.orcid_id || orcidLocal);

  // Listen for wallet account removal; if removed, bounce to main
  useEffect(() => {
    if (!window.ethereum) return;
    const handleAccountsChanged = (accounts) => {
      const addr = (accounts?.[0] || "").toLowerCase();
      if (!addr) {
        // No accounts → treat as disconnected
        setStatusMsg("Wallet disconnected. Returning to main menu…");
        setTimeout(() => navigate("/", { replace: true }), 600);
      }
    };
    window.ethereum.on?.("accountsChanged", handleAccountsChanged);
    return () => {
      window.ethereum?.removeListener?.("accountsChanged", handleAccountsChanged);
    };
  }, [navigate]);

  return (
    <div className="min-h-screen bg-gray-50 text-gray-900 px-4 py-10">
      <div className="max-w-3xl mx-auto">
        <h1 className="text-3xl font-bold mb-2">Reviewer Dashboard</h1>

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
                <p className="mb-2">
                  <span className="font-semibold">ORCID ID:</span>{" "}
                  {displayOrcid}
                </p>
                {db?.nickname && (
                  <p className="mb-2">
                    <span className="font-semibold">Nickname:</span>{" "}
                    {db.nickname}
                  </p>
                )}
              </div>
            ) : (
              <div className="rounded-xl border bg-white p-4 shadow-sm mb-6">
                <div className="grid gap-3">
                  <div>
                    <div className="text-xs text-gray-500 uppercase tracking-wide">
                      Wallet
                    </div>
                    <div className="font-mono break-all">{wallet || "—"}</div>
                  </div>
                  <div>
                    <div className="text-xs text-gray-500 uppercase tracking-wide">
                      DB record
                    </div>
                    <div className="font-mono">
                      {db?.found ? "found" : "not found"}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-gray-500 uppercase tracking-wide">
                      ORCID (local)
                    </div>
                    <div className="font-mono break-all">
                      {orcidLocal || "—"}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-gray-500 uppercase tracking-wide">
                      ORCID (database)
                    </div>
                    <div className="font-mono break-all">
                      {db?.orcid_id || "—"}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-gray-500 uppercase tracking-wide">
                      Registered
                    </div>
                    <div className="font-mono">
                      {db?.date_registered
                        ? new Date(db.date_registered).toLocaleString()
                        : "—"}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-gray-500 uppercase tracking-wide">
                      Nickname
                    </div>
                    <div className="font-mono">{db?.nickname || "—"}</div>
                  </div>
                </div>
              </div>
            )}

            {/* Actions */}
            <div className="flex flex-col sm:flex-row gap-3 justify-center mt-6">
              <button
                onClick={() => navigate("/reviewer/terms")}
                className="py-2 px-4 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg"
              >
                Edit Reviewer Terms (Authors & Journals)
              </button>

              <button
                onClick={() => navigate("/reviewer/market")}
                className="w-full py-3 px-6 bg-white hover:bg-gray-50 border rounded-lg text-lg shadow"
              >
                Reviewer Journal Market
              </button>

              <button
                onClick={() => navigate("/reviewer/author-market")}
                className="py-2 px-4 bg-purple-600 hover:bg-purple-700 text-white rounded-lg"
              >
                Reviewer Author Market
              </button>

              <button
                onClick={() => navigate("/reviewer/journal-contracts")}
                className="w-full py-3 px-6 bg-white hover:bg-gray-50 border rounded-lg text-lg shadow"
              >
                Manage Journal Contracts
              </button>

              <button onClick={() => navigate("/reviewer/reviews")}>
                Manage Reviews
              </button>

              <button
                onClick={() => navigate("/")}
                className="py-2 px-4 bg-blue-600 hover:bg-blue-700 text-white rounded-lg"
              >
                Return to Main Menu
              </button>
            </div>
          </>
        ) : (
          // Not ready / error state — one button back to Main Page
          <div className="rounded-xl border border-red-300 bg-red-50 text-red-800 p-4 shadow-sm">
            <p className="font-semibold mb-1">
              Reviewer not registered / no wallet + ORCID match.
            </p>
            <p className="text-sm mb-4">
              {statusMsg ||
                "Please return to the main page and start again from the Reviewer Portal."}
            </p>
            <div className="flex justify-center">
              <button
                onClick={() => navigate("/")}
                className="py-2 px-4 bg-red-600 hover:bg-red-700 text-white rounded-lg"
              >
                Return to Main Menu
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
