// src/pages/library/journal/JournalMarketPage.jsx
import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { apiJson } from "@/lib/api";

export default function JournalMarketPage() {
  const nav = useNavigate();
  const DEBUG =
    import.meta.env.VITE_DEBUG_UI === "1" || import.meta.env.DEV;

  // Guard / identity
  const [phase, setPhase] = useState("checking"); // "checking" | "error" | "ready"
  const [errorKind, setErrorKind] = useState(null); // "noJournal" | "server"
  const [errorMsg, setErrorMsg] = useState("");

  const [journalId, setJournalId] = useState(null);
  const [journalName, setJournalName] = useState("");

  // Market + terms state
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [marketError, setMarketError] = useState("");
  const [inMarket, setInMarket] = useState(false);
  const [currentAsk, setCurrentAsk] = useState(null); // latest journal_market_asks row

  // Edit ask state
  const [editingAsk, setEditingAsk] = useState(false);
  const [editPercent, setEditPercent] = useState("");
  const [editError, setEditError] = useState("");

  // Market summary (from /api/market/journal/:id/summary)
  const [summary, setSummary] = useState(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState("");

  // -------------------------------------------------------
  // 1. Guard: must have a selected journal
  // -------------------------------------------------------
  useEffect(() => {
    setPhase("checking");
    setErrorKind(null);
    setErrorMsg("");

    const storedId = sessionStorage.getItem("selectedJournalId");
    const storedName =
      sessionStorage.getItem("selectedJournalName") || "";

    if (!storedId) {
      setErrorKind("noJournal");
      setErrorMsg(
        "No journal is currently selected. Please select a journal to manage from the Library Portal first."
      );
      setPhase("error");
      return;
    }

    setJournalId(Number(storedId));
    setJournalName(storedName);
    setPhase("ready");
  }, []);

  // -------------------------------------------------------
  // 2. Load current journal market status (/market/ask)
  // -------------------------------------------------------
  useEffect(() => {
    if (phase !== "ready" || !journalId) return;

    let cancelled = false;

    async function loadMarketStatus() {
      setLoading(true);
      setStatusMsg("");
      setMarketError("");

      try {
        const res = await apiJson(
          `/api/journals/${journalId}/market/ask`,
          {
            method: "GET",
            credentials: "include",
          }
        );
        if (cancelled) return;

        const resJson = res?.json || {};
        if (res.ok && resJson.ok) {
          setInMarket(!!resJson.inMarket);
          setCurrentAsk(resJson.ask || null);
        } else if (res.status === 401 || resJson.error === "unauthorized") {
          setStatusMsg(
            "Your session is not authorized for this journal. Please sign in again via the Library Portal."
          );
        } else if (res.status === 404) {
          // No active ask
          setInMarket(false);
          setCurrentAsk(null);
          setStatusMsg(
            "This journal is not currently in the reviewer market."
          );
        } else {
          setStatusMsg("Failed to load journal market status.");
        }
      } catch (err) {
        if (cancelled) return;
        console.error("[JournalMarket] loadMarketStatus error", err);
        setStatusMsg("Failed to load journal market status.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadMarketStatus();

    return () => {
      cancelled = true;
    };
  }, [phase, journalId]);

  // -------------------------------------------------------
  // 3. View-market summary: lowest ask, highest bid, "in the money"
  //    (now used automatically, not behind a button)
  // -------------------------------------------------------
async function loadMarketSummary() {
  if (!journalId) return;
  setSummaryLoading(true);
  setSummaryError("");

  try {
    // 1) Get summary (this may also clear a matching ask/bid pair)
    const res = await apiJson(
      `/api/market/journal/${journalId}/summary`,
      {
        method: "GET",
        credentials: "include",
      }
    );
    const resJson = res?.json || {};

    if (res.ok && resJson.ok) {
      setSummary(resJson);
      if (DEBUG) {
        console.log("[JournalMarket] summary from API", resJson);
      }

      // 2) Immediately re-sync the journal's own ask, because the
      //    matching engine may just have removed it when a proposal
      //    was created.
      try {
        const askRes = await apiJson(
          `/api/journals/${journalId}/market/ask`,
          {
            method: "GET",
            credentials: "include",
          }
        );
        const askJson = askRes?.json || {};

        if (askRes.ok && askJson.ok) {
          setInMarket(!!askJson.inMarket);
          setCurrentAsk(askJson.ask || null);
        } else if (askRes.status === 404) {
          setInMarket(false);
          setCurrentAsk(null);
          setStatusMsg(
            "This journal is not currently in the reviewer market."
          );
        } else {
          // Don’t scream too loudly, just note it
          console.warn(
            "[JournalMarket] refresh ask after summary: non-ok response",
            askJson
          );
        }
      } catch (e) {
        console.error(
          "[JournalMarket] refresh ask after summary error",
          e
        );
      }
    } else if (
      res.status === 401 ||
      resJson.error === "unauthorized_library"
    ) {
      setSummaryError(
        "Your library session is not authorized. Please sign in again via the Library Portal."
      );
      setSummary(null);
    } else {
      setSummaryError("Failed to load market summary.");
      setSummary(null);
    }
  } catch (err) {
    console.error("[JournalMarket] loadMarketSummary error", err);
    setSummaryError("Network error while loading market summary.");
    setSummary(null);
  } finally {
    setSummaryLoading(false);
  }
}

  // Auto-load summary on initial ready
  useEffect(() => {
    if (phase === "ready" && journalId) {
      loadMarketSummary();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, journalId]);

  // -------------------------------------------------------
  // 4. Enter market: publish current journal_terms into journal_market_asks
  // -------------------------------------------------------
  async function handleEnterMarket() {
    if (!journalId) return;

    setStatusMsg("");
    setMarketError("");
    setLoading(true);

    try {
      const res = await apiJson(
        `/api/journals/${journalId}/market/ask`,
        {
          method: "POST",
          credentials: "include",
        }
      );
      const resJson = res?.json || {};

      if (res.ok && resJson.ok) {
        setStatusMsg(
          "This journal’s terms have been published as an ask to the reviewer market."
        );
        setInMarket(true);

        // Refresh the current ask from the market table
        const refreshed = await apiJson(
          `/api/journals/${journalId}/market/ask`,
          {
            method: "GET",
            credentials: "include",
          }
        );
        const rJson = refreshed?.json || {};
        if (refreshed.ok && rJson.ok) {
          setCurrentAsk(rJson.ask || null);
        }

        // NEW: auto-refresh summary after entering market
        await loadMarketSummary();
      } else if (resJson.error === "no_terms_found") {
        setStatusMsg(
          "This journal has no terms yet. Please set journal terms first."
        );
      } else if (res.status === 401 || resJson.error === "unauthorized") {
        setStatusMsg(
          "Your session is not authorized for this journal. Please sign in again via the Library Portal."
        );
      } else {
        setStatusMsg("Failed to publish journal ask to market.");
      }
    } catch (err) {
      console.error("[JournalMarket] enterMarket error", err);
      setStatusMsg("Failed to publish journal ask to market.");
    } finally {
      setLoading(false);
    }
  }

  // -------------------------------------------------------
  // 5. Withdraw from market: delete journal_market_asks row
  // -------------------------------------------------------
  async function handleWithdrawFromMarket() {
    if (!journalId) return;

    setMarketError("");
    setStatusMsg("");
    setLoading(true);

    try {
      const res = await apiJson(
        `/api/journals/${journalId}/market/ask`,
        {
          method: "DELETE",
          credentials: "include",
        }
      );
      const resJson = res?.json || {};

      if (res.ok && resJson.ok) {
        setInMarket(false);
        setCurrentAsk(null);
        setStatusMsg(
          resJson.message ||
            "This journal has been withdrawn from the reviewer market."
        );

        // NEW: refresh summary after withdrawing
        await loadMarketSummary();
      } else if (res.status === 404) {
        setStatusMsg("This journal has no active ask in the market.");
        setInMarket(false);
        setCurrentAsk(null);

        // Still refresh summary to show empty state
        await loadMarketSummary();
      } else {
        setMarketError(
          resJson.error || "Failed to withdraw journal from market."
        );
      }
    } catch (err) {
      console.error("[JournalMarket] withdraw error", err);
      setMarketError("Network error while withdrawing from market.");
    } finally {
      setLoading(false);
    }
  }

  // -------------------------------------------------------
  // 6. Edit ask (percent_to_journal)
  // -------------------------------------------------------
  function startEditAsk() {
    if (!inMarket || !currentAsk) return;

    const pct =
      currentAsk.percent_to_journal != null
        ? String(currentAsk.percent_to_journal)
        : "";

    setEditPercent(pct);
    setEditError("");
    setStatusMsg("");
    setEditingAsk(true);
  }

  function cancelEditAsk() {
    setEditingAsk(false);
    setEditError("");
  }

async function handleSaveAsk() {
  if (!journalId) return;

  setEditError("");
  setStatusMsg("");

  const pct = Number(editPercent);
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
    setEditError("Please enter a valid percent between 0 and 100.");
    return;
  }

  setLoading(true);
  try {
    const res = await apiJson(
      `/api/journals/${journalId}/market/ask`,
      {
        method: "PUT",
        credentials: "include",
        body: { percent_to_journal: pct },
      }
    );

    const resJson = res?.json || {};

    if (res.ok && resJson.ok) {
      // Don't trust any local state here — a trade may have just fired,
      // the ask/bid may have been deleted, etc.
      // Just force a full page reload so all hooks re-run
      // and the latest backend truth is shown.
      window.location.reload();
      return;
    } else if (res.status === 404 || resJson.error === "no_market_ask") {
      setEditError(
        "No active market ask found to update. Try entering the market again."
      );
    } else {
      setEditError("Failed to update journal ask.");
    }
  } catch (err) {
    console.error("[JournalMarket] update ask error", err);
    setEditError("Network error while updating journal ask.");
  } finally {
    setLoading(false);
  }
}

  // -------------------------------------------------------
  // 7. Guard render states
  // -------------------------------------------------------
  if (phase === "checking") {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="w-full max-w-md text-center">
          <h1 className="text-xl font-semibold mb-4">Journal Market</h1>
          <p className="text-sm text-gray-600">
            Checking your journal selection…
          </p>
        </div>
      </div>
    );
  }

  if (phase === "error") {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="w-full max-w-md text-center space-y-4">
          <h1 className="text-xl font-semibold">Journal Market</h1>
          <p className="text-red-700 text-sm">{errorMsg}</p>
          {errorKind === "noJournal" && (
            <button
              className="mt-4 px-4 py-2 rounded bg-blue-600 text-white"
              onClick={() => nav("/library/portal")}
            >
              Go to Library Portal
            </button>
          )}
          {errorKind === "server" && (
            <button
              className="mt-4 px-4 py-2 rounded bg-blue-600 text-white"
              onClick={() => window.location.reload()}
            >
              Try Again
            </button>
          )}
        </div>
      </div>
    );
  }

  // -------------------------------------------------------
  // 8. Normal page (phase === "ready")
  // -------------------------------------------------------
  return (
    <div className="min-h-screen flex flex-col items-center justify-start p-6">
      <div className="w-full max-w-2xl space-y-4">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-semibold">Journal Market</h1>
          <button
            className="text-sm underline"
            onClick={() => nav("/library/journal/manage")}
          >
            Back to Journal Management
          </button>
        </div>

        {journalName && (
          <p className="text-sm text-gray-700">
            Managing journal: <strong>{journalName}</strong>
          </p>
        )}

        {DEBUG && (
          <div className="mt-2 text-xs text-slate-600 border rounded p-2 bg-slate-50">
            <div>
              <strong>journalId:</strong> {journalId ?? "(null)"}
            </div>
          </div>
        )}

        {statusMsg && (
          <div className="text-sm mt-2 text-gray-800">{statusMsg}</div>
        )}

        {marketError && (
          <div className="text-sm mt-2 text-red-700">{marketError}</div>
        )}

        <section className="mt-4 border rounded-lg p-4 space-y-3">
          <h2 className="text-lg font-semibold">Reviewer Market</h2>
          <p className="text-sm text-gray-600">
            This market matches this journal’s ask against reviewers who are
            willing to share a percentage of the author’s fee.
          </p>

          {inMarket && currentAsk && (
            <>
              <p className="text-sm text-green-700">
                This journal is currently in the reviewer market with an ask of{" "}
                <strong>{String(currentAsk.percent_to_journal)}%</strong> to
                journal.
              </p>
              <div className="text-sm border rounded p-3 bg-gray-50">
                <div>
                  Classification:{" "}
                  <strong>
                    {currentAsk.class_code} / {currentAsk.division_code}
                  </strong>
                </div>
                {currentAsk.max_gas_price_gwei != null && (
                  <div>
                    Max gas price:{" "}
                    {String(currentAsk.max_gas_price_gwei)} gwei
                  </div>
                )}
              </div>
            </>
          )}

          {!inMarket && (
            <p className="text-sm text-gray-700">
              This journal currently has no active ask in the market.
            </p>
          )}

          <div className="flex flex-wrap gap-3 mt-3">
            {/* Enter or update ask */}
            <button
              className="px-4 py-2 rounded bg-blue-600 text-white text-sm disabled:opacity-50"
              onClick={() => {
                if (inMarket) {
                  startEditAsk();
                } else {
                  handleEnterMarket();
                }
              }}
              disabled={loading}
            >
              {loading
                ? "Working…"
                : inMarket
                ? "Update journal ask"
                : "Enter / publish journal ask"}
            </button>

            {/* Withdraw from market */}
            <button
              type="button"
              onClick={handleWithdrawFromMarket}
              disabled={!inMarket || loading}
              className="px-4 py-2 rounded bg-red-600 text-white text-sm disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {loading ? "Working…" : "Take journal out of market"}
            </button>
          </div>

          {/* Inline auto-updating market summary (no button) */}
          {summaryError && (
            <div className="mt-3 text-sm text-red-700">{summaryError}</div>
          )}

          {summaryLoading && (
            <div className="mt-3 text-sm text-gray-600">
              Refreshing market overview…
            </div>
          )}

          {summary && (() => {
            // Normalise what we got back from the API into clean numbers or null
            const rawLowest =
              typeof summary.lowestAsk === "number"
                ? summary.lowestAsk
                : summary.lowestAskPercent != null
                ? Number(summary.lowestAskPercent)
                : null;

            const rawHighest =
              typeof summary.highestBid === "number"
                ? summary.highestBid
                : summary.highestBidPercent != null
                ? Number(summary.highestBidPercent)
                : null;

            const lowestAskDisplay =
              Number.isFinite(rawLowest) ? rawLowest.toFixed(2) : null;
            const highestBidDisplay =
              Number.isFinite(rawHighest) ? rawHighest.toFixed(2) : null;

            const journalInMoney = !!summary.journalInMoney;

            return (
              <div className="mt-4 border rounded-lg p-4 bg-slate-50 space-y-2">
                <h3 className="text-sm font-semibold">
                  Market overview
                </h3>
                <p className="text-sm">
                  Lowest ask in this classification segment:{" "}
                  {lowestAskDisplay != null ? (
                    <strong>{lowestAskDisplay}% to journal</strong>
                  ) : (
                    <span>no active asks</span>
                  )}
                </p>
                <p className="text-sm">
                  Highest reviewer bid in this classification segment:{" "}
                  {highestBidDisplay != null ? (
                    <strong>{highestBidDisplay}% to journal</strong>
                  ) : (
                    <span>no active bids</span>
                  )}
                </p>
                {journalInMoney && lowestAskDisplay != null && (
                  <p className="text-sm text-green-700">
                    This journal currently has the lowest ask in its segment
                    (in the money).
                  </p>
                )}
                {!journalInMoney && lowestAskDisplay != null && (
                  <p className="text-sm text-gray-700">
                    This journal is currently out of the money (another journal
                    has an equal or lower ask with earlier priority).
                  </p>
                )}
              </div>
            );
          })()}

          {/* Inline edit block for updating ask */}
          {editingAsk && (
            <div className="mt-4 border rounded-lg p-4 bg-gray-50 space-y-3">
              <h3 className="text-sm font-semibold">Update journal ask</h3>
              <p className="text-xs text-gray-600">
                Adjust the percentage of the author’s fee that this journal
                will retain.
              </p>
              <div className="flex items-center gap-2">
                <label className="text-sm">
                  Percent to journal:
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="1"
                    className="ml-2 border rounded px-2 py-1 text-sm w-24"
                    value={editPercent}
                    onChange={(e) => setEditPercent(e.target.value)}
                  />
                  <span className="ml-1 text-sm">%</span>
                </label>
              </div>
              {editError && (
                <div className="text-xs text-red-700">{editError}</div>
              )}
              <div className="flex gap-2 mt-2">
                <button
                  type="button"
                  className="px-3 py-1 rounded bg-blue-600 text-white text-sm disabled:opacity-50"
                  disabled={loading}
                  onClick={handleSaveAsk}
                >
                  {loading ? "Saving…" : "Save changes"}
                </button>
                <button
                  type="button"
                  className="px-3 py-1 rounded border text-sm"
                  onClick={cancelEditAsk}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
