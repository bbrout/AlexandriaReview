// src/pages/reviewer/ReviewerMarketPage.jsx
import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { apiJson } from "@/lib/api";

export default function ReviewerMarketPage() {
  const nav = useNavigate();
  const DEBUG =
    import.meta.env.VITE_DEBUG_UI === "1" || import.meta.env.DEV;

  // ---------------- Guard / identity state ----------------
  const [phase, setPhase] = useState("checking"); // "checking" | "error" | "ready"
  const [errorKind, setErrorKind] = useState(null); // "wallet" | "notRegistered" | "noTerms" | "server"
  const [errorMsg, setErrorMsg] = useState("");
  const [reviewerId, setReviewerId] = useState(null);
  const [wallet, setWallet] = useState("");

  // ---------------- Market + terms state ----------------
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [withdrawLoading, setWithdrawLoading] = useState(false);
  const [marketError, setMarketError] = useState("");

  const [inMarket, setInMarket] = useState(false);
  const [marketView, setMarketView] = useState(null);
  // marketView shape (from backend):
  // {
  //   ok: true,
  //   actorInMarket,
  //   actorBidPct,
  //   highestBidPct,
  //   lowestAskPct,
  //   actorInTheMoney
  // }

  const [editingBid, setEditingBid] = useState(false);
  const [editPercent, setEditPercent] = useState("");
  const [editError, setEditError] = useState("");

  // Latest reviewer_terms row (to show default percent_to_journal and subject)
  const [terms, setTerms] = useState(null);

    
  // 🔽🔽🔽 ADD THIS BLOCK *AFTER* ALL useState CALLS 🔽🔽🔽
// ---- Derived values from marketView for display ----
const actorInMarket   = marketView?.actorInMarket ?? false;
const actorBidPct     = marketView?.actorBidPct ?? null;
const highestBidPct   = marketView?.highestBidPct ?? null;
const lowestAskPct    = marketView?.lowestAskPct ?? null;
const actorInTheMoney = marketView?.actorInTheMoney ?? false;

// “In the money” for display = you are the leading reviewer in this segment,
// regardless of whether your bid crosses the best ask yet.
const inMoneyForDisplay = actorInMarket && actorInTheMoney;

  // -------------------------------------------------------
  // Helper: refresh market view from /api/reviewer/market/view
  // -------------------------------------------------------
  async function refreshMarketView() {
    setStatusMsg("");
    setMarketError("");
    try {
      const res = await apiJson("/api/reviewer/market/view", {
        method: "GET",
        credentials: "include",
      });
      const resJson = res?.json || {};

      if (DEBUG) {
        console.log("[ReviewerMarket] /reviewer/market/view:", resJson);
      }

      if (res.ok && resJson.ok) {
        setMarketView(resJson);
        setInMarket(!!resJson.actorInMarket);
      } else if (resJson.error === "unauthorized") {
        setStatusMsg("unauthorized");
        setInMarket(false);
        setMarketView(null);
      } else {
        setStatusMsg("Failed to load market status.");
        setInMarket(false);
        setMarketView(null);
      }
    } catch (err) {
      console.error("refreshMarketView error", err);
      setStatusMsg("Failed to load market status.");
      setInMarket(false);
      setMarketView(null);
    }
  }

  // -------------------------------------------------------
  // Withdraw from market (DELETE)
  // -------------------------------------------------------
  const handleWithdrawFromMarket = async () => {
    try {
      setWithdrawLoading(true);
      setMarketError("");
      setStatusMsg("");

      const res = await apiJson("/api/reviewer/market/bid", {
        method: "DELETE",
        credentials: "include",
      });

      const resJson = res?.json || {};

      if (!res.ok || !resJson.ok) {
        throw new Error(resJson.message || resJson.error || "Failed to withdraw");
      }

      setStatusMsg(
        resJson.message || "You have been withdrawn from the reviewer market."
      );

      // Refresh view so actorInMarket, highestBidPct, lowestAskPct update
      await refreshMarketView();
    } catch (err) {
      console.error("Withdraw failed:", err);
      setMarketError(err.message || "Could not withdraw from market.");
    } finally {
      setWithdrawLoading(false);
    }
  };

  // -------------------------------------------------------
  // Editing bid percent (PUT)
  // -------------------------------------------------------
  function startEditBid() {
    if (!inMarket) return;

    const currentPct =
      marketView && marketView.actorBidPct != null
        ? String(marketView.actorBidPct)
        : terms && terms.percent_to_journal != null
        ? String(terms.percent_to_journal)
        : "";

    setEditPercent(currentPct);
    setEditError("");
    setStatusMsg("");
    setEditingBid(true);
  }

  function cancelEditBid() {
    setEditingBid(false);
    setEditError("");
  }

  async function handleSaveBid() {
    setEditError("");
    setStatusMsg("");

    const pct = Number(editPercent);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
      setEditError("Please enter a valid percent between 0 and 100.");
      return;
    }

    setLoading(true);
    try {
      const res = await apiJson("/api/reviewer/market/bid", {
        method: "PUT",
        credentials: "include",
        body: { percent_to_journal: pct },
      });

      const resJson = res?.json || {};

      if (res.ok && resJson.ok) {
        setStatusMsg(
          `Your journal market bid has been updated to ${pct}% to journals.`
        );
        setEditingBid(false);

        // Refresh view so actorBidPct, highestBidPct, lowestAskPct update
        await refreshMarketView();
      } else {
        setEditError(
          resJson.error === "no_market_bid_for_reviewer"
            ? "No active market bid found to update. Try entering the market again."
            : "Failed to update market bid."
        );
      }
    } catch (err) {
      console.error("updateMarketBid error", err);
      setEditError("Network error while updating market bid.");
    } finally {
      setLoading(false);
    }
  }

  // -------------------------------------------------------
  // 1. Guard: wallet + reviewer record + ORCID + terms
  // -------------------------------------------------------
  useEffect(() => {
    let cancelled = false;

    async function runGuard() {
      try {
        setPhase("checking");
        setErrorKind(null);
        setErrorMsg("");

        // 1) Wallet from sessionStorage
        const storedWallet = (sessionStorage.getItem("wallet") || "")
          .trim()
          .toLowerCase();

        if (!storedWallet) {
          if (cancelled) return;
          setWallet("");
          setErrorKind("wallet");
          setErrorMsg(
            "No wallet is connected. Please connect your wallet via the Reviewer Portal first."
          );
          setPhase("error");
          return;
        }

        setWallet(storedWallet);

        // 2) Check reviewer existence + ORCID via /api/check-reviewer/:wallet
        const chk = await apiJson(`/api/check-reviewer/${storedWallet}`, {
          method: "GET",
          credentials: "include",
        });

        if (DEBUG) {
          console.log("[ReviewerMarket] check-reviewer response:", chk);
        }

        const chkJson = chk?.json || {};
        const exists = !!chkJson.exists;
        const orcidId = chkJson.orcidId || chkJson.orcid_id || null;

        if (!chk.ok || !exists || !orcidId) {
          if (cancelled) return;
          setErrorKind("notRegistered");
          setErrorMsg(
            "You are not registered as a reviewer yet. Please register via the Reviewer Portal first."
          );
          setPhase("error");
          return;
        }

        // 3) Fetch numeric reviewerId via /api/reviewer/profile/:wallet
        const prof = await apiJson(`/api/reviewer/profile/${storedWallet}`, {
          method: "GET",
          credentials: "include",
        });

        if (DEBUG) {
          console.log("[ReviewerMarket] profile response:", prof);
        }

        const profJson = prof?.json || {};
        const reviewer = profJson.reviewer || null;

        if (!prof.ok || !profJson.ok || !reviewer) {
          if (cancelled) return;
          setErrorKind("notRegistered");
          setErrorMsg(
            "Reviewer profile not found for your wallet. Please complete reviewer registration first."
          );
          setPhase("error");
          return;
        }

        const rid = reviewer.id;
        if (!rid) {
          if (cancelled) return;
          setErrorKind("server");
          setErrorMsg(
            "Reviewer profile is missing an ID. Please contact support."
          );
          setPhase("error");
          return;
        }

        setReviewerId(rid);

        // 4) Fetch latest reviewer_terms row; if none, error "no terms"
        const tRes = await apiJson(`/api/reviewer/terms/${rid}`, {
          method: "GET",
          credentials: "include",
        });

        if (DEBUG) {
          console.log("[ReviewerMarket] terms response:", tRes);
        }

        const tJson = tRes?.json || {};

        if (!tRes.ok || !tJson.ok) {
          if (cancelled) return;
          setErrorKind("server");
          setErrorMsg(
            "Error while loading your reviewer terms. Please try again."
          );
          setPhase("error");
          return;
        }

        if (!tJson.terms) {
          if (cancelled) return;
          setErrorKind("noTerms");
          setErrorMsg(
            "You have not set any reviewer terms yet. Please set your reviewer terms on the Reviewer Dashboard first."
          );
          setPhase("error");
          return;
        }

        setTerms(tJson.terms);

        if (cancelled) return;
        setPhase("ready");
      } catch (err) {
        console.error("[ReviewerMarket] guard error", err);
        if (cancelled) return;
        setErrorKind("server");
        setErrorMsg(
          "Network/server error while checking your reviewer session."
        );
        setPhase("error");
      }
    }

    runGuard();

    return () => {
      cancelled = true;
    };
  }, [DEBUG]);

  // -------------------------------------------------------
  // 2. Load current market view once guard passes
  // -------------------------------------------------------
  useEffect(() => {
    if (phase !== "ready") return;
    let cancelled = false;

    (async () => {
      setLoading(true);
      try {
        await refreshMarketView();
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  // -------------------------------------------------------
  // 3. Publish current reviewer_terms into reviewer_market_bids (POST)
  // -------------------------------------------------------
  async function handleEnterMarket() {
    setStatusMsg("");
    setMarketError("");
    setLoading(true);
    try {
      const res = await apiJson("/api/reviewer/market/bid", {
        method: "POST",
        credentials: "include",
      });

      const resJson = res?.json || {};

      if (res.ok && resJson.ok) {
        setStatusMsg(
          "Your reviewer terms have been published to the journal market."
        );

        // Refresh view so actorInMarket, actorBidPct, etc. update
        await refreshMarketView();
      } else if (resJson.error === "no_terms_found") {
        setStatusMsg(
          "You have no reviewer terms yet. Please set your reviewer terms on the Reviewer Dashboard first."
        );
      } else if (resJson.error === "unauthorized") {
        setStatusMsg("unauthorized");
      } else {
        setStatusMsg("Failed to enter journal market.");
      }
    } catch (err) {
      console.error("enterMarket error", err);
      setStatusMsg("Failed to enter journal market.");
    } finally {
      setLoading(false);
    }
  }

  // -------------------------------------------------------
  // 4. Render: guard states first
  // -------------------------------------------------------
  if (phase === "checking") {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="w-full max-w-md text-center">
          <h1 className="text-xl font-semibold mb-4">Reviewer Market</h1>
          <p className="text-sm text-gray-600">
            Checking your reviewer session…
          </p>
        </div>
      </div>
    );
  }

  if (phase === "error") {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="w-full max-w-md text-center space-y-4">
          <h1 className="text-xl font-semibold">Reviewer Market</h1>
          <p className="text-red-700 text-sm">{errorMsg}</p>

          {errorKind === "wallet" && (
            <button
              className="mt-4 px-4 py-2 rounded bg-blue-600 text-white"
              onClick={() => nav("/reviewer/landing")}
            >
              Go to Reviewer Portal
            </button>
          )}

          {errorKind === "notRegistered" && (
            <button
              className="mt-4 px-4 py-2 rounded bg-blue-600 text-white"
              onClick={() => nav("/")}
            >
              Return to Main Page
            </button>
          )}

          {errorKind === "noTerms" && (
            <button
              className="mt-4 px-4 py-2 rounded bg-blue-600 text-white"
              onClick={() => nav("/reviewer-dashboard")}
            >
              Go to Reviewer Dashboard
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
  // 5. Normal page (phase === "ready")
  // -------------------------------------------------------

  return (
    <div className="min-h-screen flex flex-col items-center justify-start p-6">
      <div className="w-full max-w-2xl space-y-4">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-semibold">Reviewer Market</h1>
          <button
            className="text-sm underline"
            onClick={() => nav("/reviewer-dashboard")}
          >
            Back to Reviewer Dashboard
          </button>
        </div>

        {reviewerId && (
          <p className="text-xs text-gray-500">Reviewer ID: {reviewerId}</p>
        )}

        {terms && (
          <div className="mt-2 text-sm text-gray-700">
            <strong>Initial reviewer terms:</strong>{" "}
            {terms.percent_to_journal != null
              ? `${String(terms.percent_to_journal)}% to journal`
              : "no percent_to_journal set yet"}
            {terms.class_code && terms.division_code && (
              <>
                {" "}
                in{" "}
                <span className="font-mono">
                  {terms.class_code} / {terms.division_code}
                </span>
              </>
            )}
          </div>
        )}

        {DEBUG && (
          <div className="mt-2 text-xs text-slate-600 border rounded p-2 bg-slate-50">
            <div>
              <strong>wallet:</strong> {wallet || "(none)"}
            </div>
            <div>
              <strong>reviewerId:</strong> {reviewerId ?? "(null)"}
            </div>
            <div>
              <strong>inMarket (view):</strong>{" "}
              {String(inMarket)}{" "}
            </div>
          </div>
        )}

        {statusMsg && (
          <div className="text-sm mt-2">
            {statusMsg === "unauthorized"
              ? "Your reviewer session is not authorized for the market. Try reloading the Reviewer Dashboard first."
              : statusMsg}
          </div>
        )}

        {marketError && (
          <div className="text-sm mt-2 text-red-700">{marketError}</div>
        )}

        <section className="mt-4 border rounded-lg p-4 space-y-3">
          <h2 className="text-lg font-semibold">Journal Market</h2>
          <p className="text-sm text-gray-600">
            This market matches your reviewer terms against journals that are asking
            for a percentage share of the author’s fee.
          </p>

          {inMarket && (
            <div className="text-sm border rounded p-3 bg-gray-50 space-y-1">
              <div>
                Currently in market for:{" "}
                {terms && terms.class_code && terms.division_code ? (
                  <strong>
                    {terms.class_code} / {terms.division_code}
                  </strong>
                ) : (
                  <span className="italic">classification not set</span>
                )}
              </div>
              <div>
                Your current bid:{" "}
                {actorBidPct != null ? `${actorBidPct}% to journal` : "—"}
              </div>
              {terms && terms.max_gas_price_gwei != null && (
                <div>
                  Max gas price:{" "}
                  {String(terms.max_gas_price_gwei)} gwei
                </div>
              )}
            </div>
          )}

          {marketView && (
            <div className="text-sm border rounded p-3 bg-slate-50 space-y-1">
              <div>
                <strong>Market overview (your subject segment)</strong>
              </div>
              <div>
                Lowest journal ask in this segment:{" "}
                {lowestAskPct != null
                  ? `${lowestAskPct}% to journal`
                  : "no asks in this segment"}
              </div>
              <div>
                Highest reviewer bid in this segment:{" "}
                {highestBidPct != null
                  ? `${highestBidPct}% to journal`
                  : "no bids in this segment"}
              </div>
              <div>
                Your position:{" "}
                {!actorInMarket
                  ? "not currently in the market"
                  : inMoneyForDisplay
                  ? "you are currently in the money in this segment"
                  : "you are currently out of the money"}
              </div>

              {lowestAskPct != null && (
                <div className="text-xs text-gray-600">
                  Current spread: highest reviewer bid{" "}
                  {highestBidPct ?? "—"}% vs lowest journal ask {lowestAskPct}%.
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap gap-3 mt-3">
            <button
              className="px-4 py-2 rounded bg-blue-600 text-white disabled:opacity-50"
              onClick={() => {
                if (inMarket) {
                  startEditBid();
                } else {
                  handleEnterMarket();
                }
              }}
              disabled={loading}
            >
              {loading
                ? "Working…"
                : inMarket
                ? "Update journal market bid"
                : "Enter bid into  journal market"}
            </button>

            <button
              type="button"
              onClick={handleWithdrawFromMarket}
              disabled={!inMarket || withdrawLoading}
              className="px-4 py-2 rounded bg-red-600 text-white text-sm disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {withdrawLoading ? "Withdrawing…" : "Take me out of the market"}
            </button>
          </div>

          {editingBid && (
            <div className="mt-4 border rounded-lg p-4 bg-gray-50 space-y-3">
              <h3 className="text-sm font-semibold">
                Update your journal market bid
              </h3>
              <p className="text-xs text-gray-600">
                Adjust the percentage of the author’s fee that you are willing
                to share with journals.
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
                  onClick={handleSaveBid}
                >
                  {loading ? "Saving…" : "Save changes"}
                </button>
                <button
                  type="button"
                  className="px-3 py-1 rounded border text-sm"
                  onClick={cancelEditBid}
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
