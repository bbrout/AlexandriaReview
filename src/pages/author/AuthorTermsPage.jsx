// src/pages/author/AuthorTermsPage.jsx
import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "@/lib/api";

const ZERO_ETH = "0.000000000000000000";

export default function AuthorTermsPage() {
  const navigate = useNavigate();

  const [ready, setReady] = useState(false);
  const [statusMsg, setStatusMsg] = useState("Loading…");
  const [wallet, setWallet] = useState("");
  const [orcid, setOrcid] = useState("");

  const [terms, setTerms] = useState({
    default_opening_bid_eth: ZERO_ETH,
    max_deposit_gas_eth: ZERO_ETH,
    max_withdrawal_gas_eth: ZERO_ETH,
    bid_currency: "ETH",
    active: 1,
  });

  const checkAuthor = async (w) => {
    const resp = await api(`/api/check-author/${w}`);
    const json = await resp.json();

    if (!resp.ok || !json?.exists) {
      throw new Error("author not found");
    }

    return json?.orcidId || json?.orcid_id || null;
  };

  const loadTerms = async (w) => {
    const resp = await api(`/api/author/terms/${w}`);
    const json = await resp.json();

    if (!resp.ok) {
      throw new Error(json.message || "terms load failed");
    }

    setTerms({
      default_opening_bid_eth: json.terms?.default_opening_bid_eth || ZERO_ETH,
      max_deposit_gas_eth: json.terms?.max_deposit_gas_eth || ZERO_ETH,
      max_withdrawal_gas_eth: json.terms?.max_withdrawal_gas_eth || ZERO_ETH,
      active: json.terms?.active ?? 1,
    });
  };

  useEffect(() => {
    (async () => {
      try {
        const w = (sessionStorage.getItem("wallet") || "").toLowerCase();

        if (!w) {
          setStatusMsg("No wallet connected.");
          setReady(false);
          return;
        }

        const dbOrcid = await checkAuthor(w);

        if (!dbOrcid) {
          setStatusMsg("Author ORCID not linked.");
          setReady(false);
          return;
        }

        setWallet(w);
        setOrcid(dbOrcid);

        await loadTerms(w);

        setReady(true);
        setStatusMsg("Ready.");
      } catch (err) {
        console.error(err);
        setStatusMsg("Please sign in as an author first.");
        setReady(false);
      }
    })();
  }, []);

  const saveTerms = async () => {
    const resp = await api(`/api/author/terms/${wallet}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(terms),
    });

    const json = await resp.json();

    if (!resp.ok) {
      alert(json.message || "Failed to save terms");
      return;
    }

    alert("Author terms saved.");
  };

  if (!ready) {
    return (
      <div>
        <div className="max-w-3xl rounded-xl border border-red-300 bg-red-50 p-4 text-red-800">
          <p className="font-semibold mb-2">Author not signed in.</p>
          <p className="mb-4">{statusMsg}</p>
          <button
            onClick={() => navigate("/")}
            className="py-2 px-4 bg-red-600 hover:bg-red-700 text-white rounded-lg"
          >
            Return to Main Menu
          </button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="max-w-3xl">
        <h1 className="text-3xl font-bold mb-2">Author Terms</h1>

        <p className="text-sm text-gray-600 mb-6">
          Wallet: <span className="font-mono break-all">{wallet}</span> · ORCID: {orcid}
        </p>

        <div className="rounded-xl border bg-white p-4 shadow-sm mb-6">
          <label className="block mb-4">
            <div className="font-semibold mb-1">Default Opening Bid ETH</div>
            <input
              className="w-full border rounded p-2 font-mono"
              value={terms.default_opening_bid_eth}
              onChange={(e) =>
                setTerms({ ...terms, default_opening_bid_eth: e.target.value })
              }
            />
          </label>

          <label className="block mb-4">
            <div className="font-semibold mb-1">Maximum Deposit Gas ETH</div>
            <input
              className="w-full border rounded p-2 font-mono"
              value={terms.max_deposit_gas_eth}
              onChange={(e) =>
                setTerms({ ...terms, max_deposit_gas_eth: e.target.value })
              }
            />
          </label>

          <label className="block mb-4">
            <div className="font-semibold mb-1">Maximum Withdrawal Gas ETH</div>
            <input
              className="w-full border rounded p-2 font-mono"
              value={terms.max_withdrawal_gas_eth}
              onChange={(e) =>
                setTerms({ ...terms, max_withdrawal_gas_eth: e.target.value })
              }
            />
          </label>

          <div className="flex gap-3">
            <button
              onClick={saveTerms}
              className="py-2 px-4 bg-blue-600 hover:bg-blue-700 text-white rounded-lg"
            >
              Save Author Terms
            </button>

            <button
              onClick={() => navigate("/author-dashboard")}
              className="py-2 px-4 bg-gray-200 hover:bg-gray-300 rounded-lg"
            >
              Return to Author Dashboard
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
