// src/pages/author/AuthorManageBidPage.jsx

import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { apiJson } from "@/lib/api";

export default function AuthorManageBidPage() {
  const nav = useNavigate();

  const [wallet, setWallet] = useState("");
  const [loading, setLoading] = useState(true);

  const [submission, setSubmission] = useState(null);
  const [selection, setSelection] = useState(null);

  const selectedJournalCount = [
    selection?.journal_id1,
    selection?.journal_id2,
    selection?.journal_id3,
  ].filter(Boolean).length;

  const hasSelectedJournal = selectedJournalCount > 0;

  const [marketView, setMarketView] = useState(null);

  const [bidAmount, setBidAmount] = useState("");

  const [statusMsg, setStatusMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [engagedMsg, setEngagedMsg] = useState("");


  // ---------------------------------------------------
  // Load wallet
  // ---------------------------------------------------
  useEffect(() => {
    const w =
      sessionStorage.getItem("wallet") ||
      localStorage.getItem("wallet") ||
      "";

    setWallet(String(w).toLowerCase());
  }, []);

  // ---------------------------------------------------
  // Initial load
  // ---------------------------------------------------
  useEffect(() => {
    if (!wallet) return;

    loadEverything();
  }, [wallet]);

  async function loadEverything() {
    setLoading(true);
    setErrorMsg("");

    try {
      // -------------------------------------------------
      // 1. Load selected journals
      // -------------------------------------------------
      const selRes = await apiJson(
        `/api/author/market/journal-selection?wallet=${wallet}`,
        {
          method: "GET",
        }
      );

      const selJson = selRes?.json || {};

      if (!selRes.ok || !selJson.ok) {
        setErrorMsg("Failed to load journal selections.");
        setLoading(false);
        return;
      }

      setSubmission(selJson.submission || null);
      setSelection(selJson.selection || null);

      // -------------------------------------------------
      // 2. Load market view
      // -------------------------------------------------
      const marketRes = await apiJson(
        `/api/author/reviewer-market/view?wallet=${wallet}`,
        {
          method: "GET",
        }
      );

      const marketJson = marketRes?.json || {};

      if (marketRes.ok && marketJson.ok) {
        setMarketView(marketJson);

        setBidAmount(
          marketJson.actorBidEth != null
            ? String(marketJson.actorBidEth)
            : ""
        );
      }
    } catch (err) {
      console.error(err);
      setErrorMsg("Failed to load market.");
    } finally {
      setLoading(false);
    }
  }

  // ---------------------------------------------------
  // Save bid
  // ---------------------------------------------------
  async function handleSaveBid() {
    setStatusMsg("");
    setErrorMsg("");

    try {
      if (!hasSelectedJournal) {
        setErrorMsg("Select at least one journal before saving a bid.");
        return;
      }

      const amount = Number(bidAmount);

      if (!Number.isFinite(amount) || amount <= 0) {
        setErrorMsg("Enter a valid ETH bid.");
        return;
      }

      const hasExistingBid =
        marketView &&
        marketView.actorInMarket;

      const endpoint = "/api/author/reviewer-market/bid";

      const res = await apiJson(endpoint, {
        method: hasExistingBid ? "PUT" : "POST",
        body: {
          wallet,
          bid_eth: amount,
        },
      });

      const json = res?.json || {};

if (!res.ok || !json.ok) {
  if (json?.error === "author_engaged") {
    setEngagedMsg(
      json.message ||
        "You are currently engaged and cannot enter the reviewer market until your commitment is completed."
    );
    return;
  }

  setErrorMsg(json?.error || "Failed to save bid.");
  return;
}

      setStatusMsg("Bid saved.");

      await loadEverything();
    } catch (err) {
      console.error(err);
      setErrorMsg("Network error.");
    }
  }

  // ---------------------------------------------------
  // Withdraw bid
  // ---------------------------------------------------
  async function handleWithdrawBid() {
    try {
      const res = await apiJson(
        `/api/author/reviewer-market/bid?wallet=${wallet}`,
        {
          method: "DELETE",
        }
      );

      const json = res?.json || {};

      if (!res.ok || !json.ok) {
        setErrorMsg("Failed to withdraw bid.");
        return;
      }

      setStatusMsg("Bid withdrawn.");

      await loadEverything();
    } catch (err) {
      console.error(err);
      setErrorMsg("Network error.");
    }
  }

  if (loading) {
    return (
      <div className="p-6">
        Loading market...
      </div>
    );
  }

if (engagedMsg) {
  return (
    <div className="max-w-3xl mx-auto p-6">
      <h1 className="text-2xl font-bold mb-4">Manage Reviewer Bid</h1>

      <div className="bg-amber-100 border border-amber-400 text-amber-900 p-5 rounded mb-4">
        <h2 className="text-lg font-semibold mb-2">Market Access Blocked</h2>
        <p className="text-sm mb-4">{engagedMsg}</p>

        <button
          type="button"
          onClick={() => nav("/author-dashboard")}
          className="px-4 py-2 bg-gray-700 text-white rounded hover:bg-gray-800 text-sm"
        >
          Return to Author Dashboard
        </button>
      </div>
    </div>
  );
}

  return (
    <div className="min-h-screen p-6">
      <div className="max-w-3xl mx-auto space-y-6">

        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-semibold">
            Manage Reviewer Bid
          </h1>

          <button
            onClick={() => nav("/author/market")}
            className="text-sm underline"
          >
            Back
          </button>
        </div>

        {errorMsg && (
          <div className="text-red-700 text-sm">
            {errorMsg}
          </div>
        )}

        {statusMsg && (
          <div className="text-green-700 text-sm">
            {statusMsg}
          </div>
        )}

        {/* Submission */}
        {submission && (
          <div className="border rounded-lg p-4">
            <h2 className="font-semibold mb-2">
              Submission Classification
            </h2>

            <div className="text-sm">
              {submission.class_code} /{" "}
              {submission.division_code} /{" "}
              {submission.section_code || "none"}
            </div>
          </div>
        )}

        {/* Journals */}
        <div className="border rounded-lg p-4 space-y-3">
          <h2 className="font-semibold">
            Selected Journals ({selectedJournalCount} of 3)
          </h2>

          {hasSelectedJournal ? (
            <div className="space-y-1 text-sm">
              {[1, 2, 3].map((n) =>
                selection?.[`journal_id${n}`] ? (
                  <div key={n}>
                    {selection[`journal_name${n}`] ||
                      `Journal ${selection[`journal_id${n}`]}`}
                  </div>
                ) : null
              )}
            </div>
          ) : (
            <div className="bg-amber-100 border border-amber-400
                            text-amber-900 rounded p-3 text-sm">
              <p className="font-semibold mb-1">
                No journals selected
              </p>
              You must select at least one journal before
              entering the reviewer market.
            </div>
          )}

          <p className="text-sm text-gray-600">
            You may select up to three journals to increase
            your pool of eligible reviewers. Only one
            reviewer and journal will ultimately be contracted.
          </p>

          <button
            type="button"
            onClick={() => nav("/author/journal-selection")}
            className="px-4 py-2 bg-purple-600 hover:bg-purple-700
                       text-white rounded"
          >
            {hasSelectedJournal ? "Manage Journals" : "Select Journals"}
          </button>
        </div>

        {/* Market */}
        <div className="border rounded-lg p-4 space-y-3">

          <h2 className="font-semibold">
            Market Overview
          </h2>

          <div className="text-sm">
            Lowest reviewer ask:
            {" "}
            <strong>
              {!hasSelectedJournal
                ? "Journal selection required"
                : marketView?.lowestAskEth != null
                  ? `${marketView.lowestAskEth} ETH`
                  : "No asks"}
            </strong>
          </div>

          <div className="text-sm">
            Highest author bid:
            {" "}
            <strong>
              {marketView?.highestAuthorBidEth != null
                ? `${marketView.highestAuthorBidEth} ETH`
                : "No bids"}
            </strong>
          </div>

          {marketView?.actorInTheMoney && (
            <div className="text-green-700 text-sm">
              Your bid is currently in the money.
            </div>
          )}

        </div>

        {/* Bid editor */}
        <div className="border rounded-lg p-4 space-y-3">

          <h2 className="font-semibold">
            Your Bid
          </h2>

          <input
            type="number"
            step="0.0001"
            value={bidAmount}
            onChange={(e) => setBidAmount(e.target.value)}
            className="border rounded px-3 py-2 w-full"
            placeholder="Enter ETH amount"
          />

          <div className="flex gap-3">

            <button
              onClick={handleSaveBid}
              disabled={!hasSelectedJournal}
              className="px-4 py-2 bg-blue-600 text-white rounded
                         disabled:bg-gray-400 disabled:cursor-not-allowed"
            >
              Save Bid
            </button>

            {marketView?.actorInMarket && (
              <button
                onClick={handleWithdrawBid}
                className="px-4 py-2 bg-red-600 text-white rounded"
              >
                Withdraw Bid
              </button>
            )}

          </div>
        </div>

      </div>
    </div>
  );
}
