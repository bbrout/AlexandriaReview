// src/pages/reviewer/ReviewerAuthorMarketPage.jsx
import React, { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { apiJson } from "@/lib/api";

export default function ReviewerAuthorMarketPage() {
  const navigate = useNavigate();
  const DEBUG =
    import.meta.env.VITE_DEBUG_UI === "1" || import.meta.env.DEV;

  const wallet = useMemo(
    () => (sessionStorage.getItem("wallet") || "").toLowerCase(),
    []
  );

  const [gateError, setGateError] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [reviewer, setReviewer] = useState(null);
  const [terms, setTerms] = useState(null);

  const [marketView, setMarketView] = useState(null);
  const [currentAsk, setCurrentAsk] = useState(null);

  const [askValue, setAskValue] = useState("");
  const [fieldError, setFieldError] = useState("");
  const [okMsg, setOkMsg] = useState("");
  const [engagedMsg, setEngagedMsg] = useState("");

  // ------------------------------------------------------------
  // Gatekeeping
  // ------------------------------------------------------------
  useEffect(() => {
    if (!wallet) {
      setGateError("No wallet found in session. Connect wallet first.");
      setLoading(false);
    }
  }, [wallet]);

  // ------------------------------------------------------------
  // Load reviewer + terms
  // ------------------------------------------------------------
  useEffect(() => {
    if (!wallet) return;
    let cancelled = false;

    (async () => {
      setLoading(true);
      setGateError("");

      try {
        const { ok, json, status } = await apiJson(`/api/reviewer/profile/${wallet}`);
        if (!ok || !json?.reviewer) {
          if (!cancelled) {
            setGateError(`Reviewer profile not found. (status ${status ?? "?"})`);
            setLoading(false);
          }
          return;
        }

        const rev = json.reviewer;
        if (!rev.orcid_id) {
          if (!cancelled) {
            setGateError("Your ORCID ID is not registered.");
            setLoading(false);
          }
          return;
        }

        const tRes = await apiJson(`/api/reviewer/terms/${rev.id}`);
        const termObj = tRes.ok ? (tRes.json?.terms || null) : null;

        if (!cancelled) {
          setReviewer(rev);
          setTerms(termObj);
          if (!termObj) {
            setGateError("Reviewer terms are not set. Please complete Reviewer Terms first.");
          }
          setLoading(false);
        }
      } catch (e) {
        if (!cancelled) {
          setGateError(`Error loading reviewer profile or terms: ${e?.message || String(e)}`);
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [wallet]);

  // ------------------------------------------------------------
  // Load market state
  // ------------------------------------------------------------
  const loadMarket = async () => {
    setFieldError("");
    setOkMsg("");

    try {
      const [askRes, viewRes] = await Promise.all([
        apiJson("/api/reviewer/author-market/ask"),
        apiJson("/api/reviewer/author-market/view"),
      ]);

      if (askRes.ok) {
        setCurrentAsk(askRes.json?.ask || null);
        if (askRes.json?.ask?.starting_ask_eth != null) {
          setAskValue(String(askRes.json.ask.starting_ask_eth));
        } else {
          setAskValue("");
        }
      } else {
        setCurrentAsk(null);
        setAskValue("");
      }

      if (viewRes.ok) {
        setMarketView(viewRes.json || null);
      } else {
        setMarketView(null);
      }
    } catch (e) {
      setFieldError(`Error loading author market: ${e?.message || String(e)}`);
    }
  };

  useEffect(() => {
    if (!reviewer || !terms) return;
    loadMarket();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reviewer, terms]);

  // ------------------------------------------------------------
  // Actions
  // ------------------------------------------------------------
  const publishAsk = async () => {
    setSaving(true);
    setFieldError("");
    setOkMsg("");

    try {
      const { ok, json, status } = await apiJson("/api/reviewer/author-market/ask", {
        method: "POST",
      });

      if (!ok) {
        if (json?.error === "reviewer_engaged") {
          setEngagedMsg(
            json.message ||
            "You are currently engaged and cannot enter the author market until your commitment is completed."
          );
          setSaving(false);
          return;
        }

        if (json?.error === "reviewer_journal_classification_required") {
          setFieldError(
            "You do not currently hold an active journal contract covering " +
            "your offered classification. Please establish a compatible " +
            "contract through the Reviewer-Journal Market before entering " +
            "the Author Market."
          );
          setSaving(false);
          return;
        }

        setFieldError(`Failed to publish ask (status ${status ?? "?"}). ${json?.error || ""}`);
        setSaving(false);
        return;
      }

      setOkMsg("Reviewer author-market ask published.");
      setSaving(false);
      await loadMarket();
    } catch (e) {
      setFieldError(`Error publishing ask: ${e?.message || String(e)}`);
      setSaving(false);
    }
  };

  const updateAsk = async () => {
    setSaving(true);
    setFieldError("");
    setOkMsg("");

    const ask = Number(askValue);
    if (!Number.isFinite(ask) || ask <= 0) {
      setFieldError("Ask must be a positive ETH amount.");
      setSaving(false);
      return;
    }

    try {
      const { ok, json, status } = await apiJson("/api/reviewer/author-market/ask", {
        method: "PUT",
        body: { starting_ask_eth: ask },
      });

      if (!ok) {
        setFieldError(`Failed to update ask (status ${status ?? "?"}). ${json?.error || ""}`);
        setSaving(false);
        return;
      }

      setOkMsg("Ask updated.");
      setSaving(false);
      await loadMarket();
    } catch (e) {
      setFieldError(`Error updating ask: ${e?.message || String(e)}`);
      setSaving(false);
    }
  };

  const withdrawAsk = async () => {
    setSaving(true);
    setFieldError("");
    setOkMsg("");

    try {
      const { ok, json, status } = await apiJson("/api/reviewer/author-market/ask", {
        method: "DELETE",
      });

      if (!ok) {
        setFieldError(`Failed to withdraw ask (status ${status ?? "?"}). ${json?.error || ""}`);
        setSaving(false);
        return;
      }

      setOkMsg("You have been withdrawn from the author market.");
      setSaving(false);
      await loadMarket();
    } catch (e) {
      setFieldError(`Error withdrawing ask: ${e?.message || String(e)}`);
      setSaving(false);
    }
  };

  // ------------------------------------------------------------
  // Render
  // ------------------------------------------------------------
  if (loading) {
    return (
      <div className="max-w-3xl mx-auto p-6">
        <h1 className="text-2xl font-bold mb-4">Reviewer Author Market</h1>
        <div className="text-sm text-gray-600">Loading…</div>
      </div>
    );
  }

  if (gateError) {
    return (
      <div className="max-w-3xl mx-auto p-6">
        <h1 className="text-2xl font-bold mb-4">Reviewer Author Market</h1>
        <div className="bg-amber-100 border border-amber-400 text-amber-800 p-3 rounded mb-4">
          <p className="mb-2 text-sm">{gateError}</p>
          <button
            type="button"
            onClick={() => navigate("/reviewer-dashboard")}
            className="px-4 py-2 bg-gray-300 rounded hover:bg-gray-400 text-sm"
          >
            Return to Dashboard
          </button>
        </div>
      </div>
    );
  }

  const actorInMarket = !!marketView?.actorInMarket;
  if (engagedMsg) {
    return (
      <div className="max-w-3xl mx-auto p-6">
        <h1 className="text-2xl font-bold mb-4">Reviewer Author Market</h1>

        <div className="bg-amber-100 border border-amber-400 text-amber-900 p-5 rounded mb-4">
         <h2 className="text-lg font-semibold mb-2">Market Access Blocked</h2>
          <p className="text-sm mb-4">{engagedMsg}</p>

          <button
            type="button"
            onClick={() => navigate("/reviewer-dashboard")}
            className="px-4 py-2 bg-gray-700 text-white rounded hover:bg-gray-800 text-sm"
          >
            Return to Reviewer Dashboard
          </button>
        </div>
      </div>
    );
  }


  const highestBidEth =
    marketView?.highestBidEth != null ? Number(marketView.highestBidEth) : null;
  const actorAskEth =
    marketView?.actorAskEth != null ? Number(marketView.actorAskEth) : null;

  return (
    <div className="max-w-3xl mx-auto p-6">
      <h1 className="text-2xl font-bold mb-4">Reviewer Author Market</h1>

      <div className="rounded-md border bg-white p-4 mb-6">
        <h2 className="text-lg font-semibold mb-3">Current Market View</h2>

        <dl className="text-sm grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2">

          <div>
            <dt className="font-medium">Your Current Ask</dt>
            <dd>{actorAskEth != null ? `${actorAskEth} ETH` : "Not in market"}</dd>
          </div>

          <div>
            <dt className="font-medium">Highest Author Bid</dt>
            <dd>{highestBidEth != null ? `${highestBidEth} ETH` : "No compatible bids found"}</dd>
          </div>


          <div>
            <dt className="font-medium">In Market</dt>
            <dd>{actorInMarket ? "Yes" : "No"}</dd>
          </div>

          <div>
            <dt className="font-medium">In the Money</dt>
            <dd>{marketView?.actorInTheMoney ? "Yes" : "No"}</dd>
          </div>
        </dl>
      </div>

      <div className="rounded-md border bg-white p-4 mb-6">
        <h2 className="text-lg font-semibold mb-3">Your Author-Market Ask</h2>

        {!currentAsk ? (
          <div className="space-y-3">
            <p className="text-sm text-gray-700">
              You are not currently in the author market. Publish your latest reviewer terms into the market.
            </p>
            <button
              type="button"
              onClick={publishAsk}
              disabled={saving}
              className="px-4 py-2 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-sm disabled:opacity-50"
            >
              {saving ? "Publishing…" : "Enter Author Market"}
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium mb-1">
                Current Ask (ETH)
              </label>
              <input
                type="number"
                step="0.000001"
                min="0"
                value={askValue}
                onChange={(e) => setAskValue(e.target.value)}
                className="w-full border rounded p-2 text-sm"
              />
            </div>

            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={updateAsk}
                disabled={saving}
                className="px-4 py-2 rounded bg-blue-600 hover:bg-blue-700 text-white text-sm disabled:opacity-50"
              >
                {saving ? "Saving…" : "Update Ask"}
              </button>

              <button
                type="button"
                onClick={withdrawAsk}
                disabled={saving}
                className="px-4 py-2 rounded bg-red-600 hover:bg-red-700 text-white text-sm disabled:opacity-50"
              >
                Withdraw from Market
              </button>
            </div>
          </div>
        )}

        {fieldError && (
          <div className="bg-red-100 border border-red-400 text-red-700 text-sm p-2 rounded mt-4">
            {fieldError}
          </div>
        )}

        {okMsg && (
          <div className="bg-emerald-100 border border-emerald-400 text-emerald-800 text-sm p-2 rounded mt-4">
            {okMsg}
          </div>
        )}
      </div>

      <div className="flex justify-between items-center">
        <button
          type="button"
          onClick={() => navigate("/reviewer-dashboard")}
          className="px-4 py-2 bg-gray-300 rounded hover:bg-gray-400 text-sm"
        >
          Back to Dashboard
        </button>
      </div>

      {DEBUG && (
        <pre className="mt-6 p-3 bg-gray-50 border text-xs text-gray-600 overflow-auto">
          {JSON.stringify(
            {
              wallet,
              reviewer,
              terms,
              currentAsk,
              marketView,
              askValue,
            },
            null,
            2
          )}
        </pre>
      )}
    </div>
  );
}

