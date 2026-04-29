// src/pages/author/AuthorFundingPage.jsx
import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "@/lib/api";

const ZERO_ETH = "0.000000000000000000";

export default function AuthorFundingPage() {
  const navigate = useNavigate();

  const [wallet, setWallet] = useState("");
  const [orcid, setOrcid] = useState("");
  const [statusMsg, setStatusMsg] = useState("Loading…");
  const [ready, setReady] = useState(false);

  const [summary, setSummary] = useState({
    balance_eth: ZERO_ETH,
    locked_eth: ZERO_ETH,
    available_eth: ZERO_ETH,
  });

  const [transactions, setTransactions] = useState([]);
  const [transactionView, setTransactionView] = useState(null);
  const [depositAmount, setDepositAmount] = useState("");
  const [withdrawAmount, setWithdrawAmount] = useState("");

  const checkAuthor = async (w) => {
    const resp = await api(`/api/check-author/${w}`);
    const json = await resp.json();
    if (!resp.ok || !json?.exists) throw new Error("author not found");
    return json?.orcidId || json?.orcid_id || null;
  };

  const loadSummary = async (w) => {
    const resp = await api(`/api/author/escrow/summary/${w}`);
    const json = await resp.json();
    if (!resp.ok) throw new Error(json.message || "summary failed");
    setSummary(json);
  };

  const loadTransactions = async (view) => {
    const apiPeriod = view === "all" ? "all" : "current_month";
    const resp = await api(`/api/author/escrow/transactions/${wallet}?period=${apiPeriod}`);
    const json = await resp.json();
    if (!resp.ok) throw new Error(json.message || "transactions failed");
    setTransactions(json.transactions || []);
    setTransactionView(view);
  };

  const refresh = async () => {
    await loadSummary(wallet);
    if (transactionView) await loadTransactions(transactionView);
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
        await loadSummary(w);

        setReady(true);
        setStatusMsg("Ready.");
      } catch (err) {
        console.error(err);
        setStatusMsg("Please sign in as an author first.");
        setReady(false);
      }
    })();
  }, []);

  const submitDeposit = async () => {
    const amount = depositAmount.trim();
    if (!amount) return alert("Enter an ETH amount to add.");

    const resp = await api("/api/author/escrow/deposit-record", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        wallet,
        gross_eth: amount,
        credit_eth: amount,
        gas_eth: ZERO_ETH,
        tx_hash: null,
        wallet_address: wallet,
        notes: "Author funding deposit",
      }),
    });

    const json = await resp.json();
    if (!resp.ok) return alert(json.message || "Deposit failed");

    setDepositAmount("");
    await refresh();
  };

  const submitWithdraw = async () => {
    const amount = withdrawAmount.trim();
    if (!amount) return alert("Enter an ETH amount to withdraw.");

    const resp = await api("/api/author/escrow/withdraw", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        wallet,
        amount_eth: amount,
        gas_eth: ZERO_ETH,
        tx_hash: null,
        wallet_address: wallet,
        notes: "Author funding withdrawal",
      }),
    });

    const json = await resp.json();
    if (!resp.ok) return alert(json.message || "Withdrawal failed");

    setWithdrawAmount("");
    await refresh();
  };

  const clearTransactions = () => {
    setTransactions([]);
    setTransactionView(null);
  };

  if (!ready) {
    return (
      <div className="min-h-screen bg-gray-50 px-4 py-10">
        <div className="max-w-3xl mx-auto rounded-xl border border-red-300 bg-red-50 p-4 text-red-800">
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
      <div>
        <h1 className="text-3xl font-bold mb-2">Manage Funding</h1>

        <p className="text-sm text-gray-600 mb-6">
          Wallet: <span className="font-mono break-all">{wallet}</span> · ORCID: {orcid}
        </p>

        <div className="grid md:grid-cols-3 gap-4 mb-6">
          <BalanceCard label="Total Escrow" value={summary.balance_eth} />
          <BalanceCard label="Locked" value={summary.locked_eth} />
          <BalanceCard label="Available" value={summary.available_eth} />
        </div>

        <div className="grid md:grid-cols-2 gap-4 mb-8">
          <ActionCard
            title="Add Funds"
            placeholder="Amount ETH to add"
            value={depositAmount}
            onChange={setDepositAmount}
            buttonText="Record Deposit"
            buttonClass="bg-green-600 hover:bg-green-700"
            onSubmit={submitDeposit}
          />

          <ActionCard
            title="Withdraw Available Funds"
            placeholder="Amount ETH to withdraw"
            value={withdrawAmount}
            onChange={setWithdrawAmount}
            buttonText="Record Withdrawal"
            buttonClass="bg-orange-600 hover:bg-orange-700"
            onSubmit={submitWithdraw}
          />
        </div>

        <div className="rounded-xl border bg-white p-4 shadow-sm">
          <h2 className="text-xl font-semibold mb-3">Transactions</h2>

          <div className="flex flex-wrap gap-2 mb-4">
            <button
              onClick={() => loadTransactions("last30")}
              className="py-2 px-4 bg-blue-600 hover:bg-blue-700 text-white rounded-lg"
            >
              Show Last 30 Days
            </button>

            <button
              onClick={() => loadTransactions("all")}
              className="py-2 px-4 bg-purple-600 hover:bg-purple-700 text-white rounded-lg"
            >
              Show All Transactions
            </button>

            <button
              onClick={clearTransactions}
              className="py-2 px-4 bg-gray-200 hover:bg-gray-300 text-gray-900 rounded-lg"
            >
              Clear Display
            </button>
          </div>

          {!transactionView ? (
            <p className="text-sm text-gray-500">
              Choose a transaction view to display escrow activity.
            </p>
          ) : transactions.length === 0 ? (
            <p className="text-sm text-gray-500">
              No transactions found for this period.
            </p>
          ) : (
            <>
              <p className="text-sm text-gray-500 mb-3">
                Showing {transactionView === "all" ? "all transactions" : "last 30 days"}.
              </p>

              <div className="overflow-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left border-b">
                      <th className="p-2">Date</th>
                      <th className="p-2">Type</th>
                      <th className="p-2">Credit</th>
                      <th className="p-2">Debit</th>
                      <th className="p-2">Gas</th>
                      <th className="p-2">Balance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {transactions.map((t) => (
                      <tr key={t.id} className="border-b">
                        <td className="p-2">{new Date(t.transaction_at).toLocaleString()}</td>
                        <td className="p-2">{t.transaction_type}</td>
                        <td className="p-2 font-mono">{t.credit_eth}</td>
                        <td className="p-2 font-mono">{t.debit_eth}</td>
                        <td className="p-2 font-mono">{t.gas_eth || "—"}</td>
                        <td className="p-2 font-mono">{t.running_balance_eth}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>

        <div className="flex justify-center mt-6">
          <button
            onClick={() => navigate("/author-dashboard")}
            className="py-2 px-4 bg-gray-200 hover:bg-gray-300 rounded-lg"
          >
            Return to Author Dashboard
          </button>
        </div>
      </div>
    </div>
  );
}

function BalanceCard({ label, value }) {
  return (
    <div className="rounded-xl border bg-white p-4 shadow-sm">
      <div className="text-xs uppercase text-gray-500">{label}</div>
      <div className="font-mono text-lg">{value}</div>
    </div>
  );
}

function ActionCard({ title, placeholder, value, onChange, buttonText, buttonClass, onSubmit }) {
  return (
    <div className="rounded-xl border bg-white p-4 shadow-sm">
      <h2 className="text-xl font-semibold mb-3">{title}</h2>
      <input
        className="w-full border rounded p-2 mb-3"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <button
        onClick={onSubmit}
        className={`py-2 px-4 text-white rounded-lg ${buttonClass}`}
      >
        {buttonText}
      </button>
    </div>
  );
}
