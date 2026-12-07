import { ensureWalletIdentity } from "../../lib/wallet-auth.js";
// src/pages/author/AuthorFundingPage.jsx
import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { BrowserProvider, Contract, parseEther, formatEther } from "ethers";
import { api } from "@/lib/api";

const ZERO_ETH = "0.000000000000000000";
const ESCROW_ADDRESS = import.meta.env.VITE_ESCROW_CONTRACT_ADDRESS;
const SEPOLIA_CHAIN_HEX = "0xaa36a7";

let txStatusWindow = null;

function openTxWindow(title = "Alexandria Review Transaction") {
  txStatusWindow = window.open(
    "",
    "alexandria_tx_status",
    "width=460,height=360,left=200,top=160"
  );

  if (!txStatusWindow) return null;

  txStatusWindow.document.write(`
    <html>
      <head>
        <title>${title}</title>
        <style>
          body {
            font-family: Arial, sans-serif;
            background: #111827;
            color: white;
            padding: 24px;
          }
          h1 { font-size: 20px; margin-bottom: 16px; }
          #msg { font-size: 15px; line-height: 1.5; }
          button {
            margin-top: 24px;
            padding: 10px 18px;
            border: 0;
            border-radius: 8px;
            background: #2563eb;
            color: white;
            cursor: pointer;
          }
        </style>
      </head>
      <body>
        <h1>${title}</h1>
        <div id="msg">Preparing transaction…</div>
      </body>
    </html>
  `);

  txStatusWindow.document.close();
  return txStatusWindow;
}

function updateTxWindow(message, showOk = false) {
  if (!txStatusWindow || txStatusWindow.closed) return;

  const msg = txStatusWindow.document.getElementById("msg");
  if (msg) msg.innerText = message;

  let btn = txStatusWindow.document.getElementById("okBtn");

  if (showOk && !btn) {
    btn = txStatusWindow.document.createElement("button");
    btn.id = "okBtn";
    btn.innerText = "OK";
    btn.onclick = () => txStatusWindow.close();
    txStatusWindow.document.body.appendChild(btn);
  }
}

const ESCROW_ABI = [
  "function deposit() payable",
  "function withdraw(uint256 amount)",
  "function balanceOf(address author) view returns (uint256)",
];

export default function AuthorFundingPage() {
  const navigate = useNavigate();

  const [wallet, setWallet] = useState("");
  const [orcid, setOrcid] = useState("");
  const [ready, setReady] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");

  const [summary, setSummary] = useState({
    balance_eth: ZERO_ETH,
    locked_eth: ZERO_ETH,
    available_eth: ZERO_ETH,
  });

  const [contractBalance, setContractBalance] = useState(ZERO_ETH);
  const [transactions, setTransactions] = useState([]);
  const [showTransactions, setShowTransactions] = useState(false);

  const [depositAmount, setDepositAmount] = useState("");
  const [withdrawAmount, setWithdrawAmount] = useState("");

  const [busy, setBusy] = useState(false);
  const [busyMsg, setBusyMsg] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  const provider = () => new BrowserProvider(window.ethereum);

  const getContract = async () => {
    const p = provider();
    const signer = await p.getSigner();
    return new Contract(ESCROW_ADDRESS, ESCROW_ABI, signer);
  };

  const checkAuthor = async (w) => {
    const resp = await api(`/api/check-author/${w}`);
    const json = await resp.json();
    if (!resp.ok || !json?.exists) throw new Error("Author not found");
    return json.orcidId || json.orcid_id;
  };

  const loadSummary = async (w) => {
    const resp = await api(`/api/author/escrow/summary/${w}`);
    const json = await resp.json();
    if (!resp.ok) throw new Error(json.message || "Failed to load summary");
    setSummary(json);
  };

  const loadTransactions = async (w) => {
    const resp = await api(`/api/author/escrow/transactions/${w}?period=all`);
    const json = await resp.json();
    if (!resp.ok) throw new Error(json.message || "Failed to load transactions");
    setTransactions(json.transactions || []);
  };

  const loadContractBalance = async (w) => {
    if (!window.ethereum || !ESCROW_ADDRESS) return;
    const p = provider();
    const contract = new Contract(ESCROW_ADDRESS, ESCROW_ABI, p);
    const bal = await contract.balanceOf(w);
    setContractBalance(formatEther(bal));
  };

  const loadTerms = async () => {
    await ensureWalletIdentity("author", wallet);
    const resp = await api(`/api/author/terms/${wallet}`);
    const json = await resp.json();
    if (!resp.ok) throw new Error(json.message || "Could not load author terms");
    return json.terms;
  };

  const ensureWalletReady = async () => {
    if (!window.ethereum) throw new Error("MetaMask is required.");
    if (!ESCROW_ADDRESS || ESCROW_ADDRESS === "placeholder") {
      throw new Error("Escrow contract address is not configured.");
    }

    const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
    const from = (accounts?.[0] || "").toLowerCase();

    if (!from || from !== wallet.toLowerCase()) {
      throw new Error("Connected MetaMask wallet does not match signed-in author wallet.");
    }

    const chainId = await window.ethereum.request({ method: "eth_chainId" });
    if (chainId !== SEPOLIA_CHAIN_HEX) {
      throw new Error("Switch MetaMask to Sepolia.");
    }

    await ensureWalletIdentity("author", from);
    return from;
  };

  const refresh = async () => {
    await ensureWalletIdentity("author", wallet);
    await loadSummary(wallet);
    await loadContractBalance(wallet);
    if (showTransactions) await loadTransactions(wallet);
  };

  useEffect(() => {
    (async () => {
      try {
        const w = (sessionStorage.getItem("wallet") || "").toLowerCase();
        if (!w) throw new Error("No wallet connected");

        await ensureWalletIdentity("author", w);
        const dbOrcid = await checkAuthor(w);
        if (!dbOrcid) throw new Error("ORCID not linked");

        setWallet(w);
        setOrcid(dbOrcid);

        await loadSummary(w);
        await loadContractBalance(w);

        setReady(true);
      } catch (err) {
        console.error(err);
        setStatusMsg("Please sign in as an author.");
        setReady(false);
      }
    })();
  }, []);

  const recoverDeposit = async () => {
    if (!wallet) return;

    const key = `alexandria_pending_deposit_${wallet.toLowerCase()}`;
    const txHash = localStorage.getItem(key);

    if (!txHash) {
      alert("No pending deposit found for this wallet.");
      return;
    }

    try {
      setBusy(true);
      setBusyMsg("Reconciling confirmed blockchain deposit…");

      const response = await api("/api/author/escrow/deposit-record", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          wallet,
          tx_hash: txHash,
        }),
      });

      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(result.message || "Deposit reconciliation failed.");
      }

      // Remove the recovery marker only after accounting confirms success.
      localStorage.removeItem(key);

      await refresh();
      setSuccessMsg(
        result.already_recorded
          ? "Deposit was already recorded in the ledger."
          : "Deposit recovered and recorded successfully."
      );
    } catch (err) {
      console.error("Deposit recovery error:", err);
      setStatusMsg(err.message || "Deposit recovery failed.");
    } finally {
      setBusy(false);
      setBusyMsg("");
    }
  };

  const submitDeposit = async () => {
    try {
      const amount = depositAmount.trim();
      if (!amount) return alert("Enter an ETH amount to deposit.");

      setBusy(true);
      openTxWindow("Deposit in Process");
      updateTxWindow("Preparing deposit transaction…"); 

      const from = await ensureWalletReady();

      // Preserve evidence of an unresolved deposit.
      const pendingKey = `alexandria_pending_deposit_${from.toLowerCase()}`;
      if (localStorage.getItem(pendingKey)) {
        throw new Error(
          "An earlier deposit awaits reconciliation. Use Recover Unrecorded Deposit before making another deposit."
        );
      }

      const terms = await loadTerms();

      const p = provider();
      const contract = await getContract();
      const amountWei = parseEther(amount);

      setBusyMsg("Estimating deposit gas…");
      updateTxWindow("Estimating deposit gas…");

      const gasEstimate = await contract.deposit.estimateGas({ value: amountWei });
      const feeData = await p.getFeeData();
      const gasPrice = feeData.gasPrice || feeData.maxFeePerGas;
      const estimatedGasEth = formatEther(gasEstimate * gasPrice);

      const maxGasEth = terms?.max_deposit_gas_eth || ZERO_ETH;

      if (parseEther(estimatedGasEth) > parseEther(maxGasEth)) {
        throw new Error(`Gas too high. Estimate: ${estimatedGasEth} ETH. Limit: ${maxGasEth} ETH.`);
      }

      const walletBalance = await p.getBalance(from);
      if (walletBalance < amountWei + gasEstimate * gasPrice) {
        throw new Error("Insufficient wallet balance for deposit amount plus estimated gas.");
      }

      setBusyMsg("Please confirm deposit in MetaMask…");
      updateTxWindow("Please confirm deposit in MetaMask.");

      const tx = await contract.deposit({ value: amountWei });

      const pendingDepositKey =
        `alexandria_pending_deposit_${from.toLowerCase()}`;

      localStorage.setItem(pendingDepositKey, tx.hash);

      setBusyMsg("Deposit submitted. Waiting for Sepolia confirmation…");
      updateTxWindow("Deposit submitted. Waiting for Sepolia confirmation…");

      const receipt = await tx.wait();
      if (receipt.status !== 1) throw new Error("Deposit failed on-chain.");

      // Preserve confirmed blockchain evidence until accounting succeeds.
      localStorage.setItem(pendingDepositKey, receipt.hash);

      const actualGasEth = formatEther(receipt.gasUsed * receipt.gasPrice);

      setBusyMsg("Recording deposit in escrow ledger…");
      updateTxWindow("Recording deposit in escrow ledger…");

      await ensureWalletIdentity("author", from);
      const recordResp = await api("/api/author/escrow/deposit-record", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          wallet,
          gross_eth: amount,
          credit_eth: amount,
          gas_eth: actualGasEth,
          tx_hash: receipt.hash,
          wallet_address: from,
          notes: "Author smart-contract deposit",
        }),
      });

      const recordJson = await recordResp.json();
      if (!recordResp.ok || !recordJson.success) {
        throw new Error(recordJson.message || "Deposit succeeded, but ledger recording failed.");
      }

      // Accounting succeeded; the pending recovery marker is no longer needed.
      localStorage.removeItem(pendingDepositKey);

      setDepositAmount("");
      await refresh();

      setBusy(false);
      setBusyMsg("");
      updateTxWindow("Deposit confirmed and recorded successfully.", true);
    } catch (err) {
      console.error(err);
      setBusy(false);
      setBusyMsg("");
      updateTxWindow(err.message || "Deposit failed.", true);
    }
  };

  const recoverWithdrawal = async () => {
    if (!wallet) return;

    const key = `alexandria_pending_withdrawal_${wallet.toLowerCase()}`;
    const txHash = localStorage.getItem(key);

    if (!txHash) {
      setStatusMsg("No pending withdrawal found for this wallet.");
      return;
    }

    try {
      setBusy(true);
      setBusyMsg("Reconciling confirmed blockchain withdrawal…");

      const response = await api("/api/author/escrow/withdraw", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ wallet, tx_hash: txHash }),
      });

      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(result.message || "Withdrawal recovery failed.");
      }

      localStorage.removeItem(key);
      await refresh();

      setSuccessMsg(
        result.already_recorded
          ? "Withdrawal was already recorded in the ledger."
          : "Withdrawal recovered and recorded successfully."
      );
    } catch (err) {
      console.error("Withdrawal recovery error:", err);
      setStatusMsg(err.message || "Withdrawal recovery failed.");
    } finally {
      setBusy(false);
      setBusyMsg("");
    }
  };

  const submitWithdraw = async () => {
    try {
      const amount = withdrawAmount.trim();
      if (!amount) return alert("Enter an ETH amount to withdraw.");

      setBusy(true);
      openTxWindow("Withdrawal in Process");
      updateTxWindow("Preparing withdrawal transaction…");

      const from = await ensureWalletReady();

      // Do not overwrite an unresolved withdrawal transaction hash.
      const pendingKey =
        `alexandria_pending_withdrawal_${from.toLowerCase()}`;

      if (localStorage.getItem(pendingKey)) {
        throw new Error(
          "An earlier withdrawal awaits reconciliation. Recover that withdrawal before making another."
        );
      }

      const terms = await loadTerms();

      const p = provider();
      const contract = await getContract();
      const amountWei = parseEther(amount);

      if (amountWei > parseEther(summary.available_eth || ZERO_ETH)) {
        throw new Error("Withdrawal exceeds available escrow.");
      }

      setBusyMsg("Estimating withdrawal gas…");
      updateTxWindow("Estimating withdrawal gas…");

      const gasEstimate = await contract.withdraw.estimateGas(amountWei);
      const feeData = await p.getFeeData();
      const gasPrice = feeData.gasPrice || feeData.maxFeePerGas;
      const estimatedGasEth = formatEther(gasEstimate * gasPrice);

      const maxGasEth = terms?.max_withdrawal_gas_eth || ZERO_ETH;

      if (parseEther(estimatedGasEth) > parseEther(maxGasEth)) {
        throw new Error(`Gas too high. Estimate: ${estimatedGasEth} ETH. Limit: ${maxGasEth} ETH.`);
      }

      const walletBalance = await p.getBalance(from);
      if (walletBalance < gasEstimate * gasPrice) {
        throw new Error("Insufficient wallet ETH to pay withdrawal gas.");
      }

      setBusyMsg("Please confirm withdrawal in MetaMask…");
      updateTxWindow("Please confirm withdrawal in MetaMask…");

      const tx = await contract.withdraw(amountWei);

      const pendingWithdrawalKey =
        `alexandria_pending_withdrawal_${from.toLowerCase()}`;

      localStorage.setItem(pendingWithdrawalKey, tx.hash);

      setBusyMsg("Withdrawal submitted. Waiting for Sepolia confirmation…");
      updateTxWindow("Withdrawal submitted. Waiting for Sepolia confirmation…");

      const receipt = await tx.wait();
      if (receipt.status !== 1) throw new Error("Withdrawal failed on-chain.");

      // Preserve confirmed transaction evidence until ledger recording succeeds.
      localStorage.setItem(pendingWithdrawalKey, receipt.hash);

      const actualGasEth = formatEther(receipt.gasUsed * receipt.gasPrice);

      setBusyMsg("Recording withdrawal in escrow ledger…");
      updateTxWindow("Recording withdrawal in escrow ledger…");

      await ensureWalletIdentity("author", from);
      const recordResp = await api("/api/author/escrow/withdraw", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          wallet,
          amount_eth: amount,
          gas_eth: actualGasEth,
          tx_hash: receipt.hash,
          wallet_address: from,
          notes: "Author smart-contract withdrawal",
        }),
      });

      const recordJson = await recordResp.json();
      if (!recordResp.ok) {
        throw new Error(recordJson.message || "Withdrawal succeeded, but ledger recording failed.");
      }

      if (!recordJson.success) {
        throw new Error(recordJson.message || "Withdrawal ledger recording failed.");
      }

      localStorage.removeItem(pendingWithdrawalKey);
      setWithdrawAmount("");
      await refresh();

      setBusy(false);
      setBusyMsg("");
      updateTxWindow("Withdrawal confirmed and recorded successfully.", true);
    } catch (err) {
      console.error(err);
      setBusy(false);
      setBusyMsg(""); 
      updateTxWindow(err.message || "Withdrawal failed.", true);
    }
  };

  if (!ready) {
    return (
      <div className="p-6 text-red-600">
        <p className="mb-4">{statusMsg}</p>
        <button onClick={() => navigate("/")} className="py-2 px-4 bg-red-600 text-white rounded-lg">
          Return to Main Menu
        </button>
      </div>
    );
  }

  return (
    <div className="p-6 max-w-4xl">
      <h1 className="text-2xl mb-4">Manage Funding</h1>

      <p className="text-sm text-gray-600 mb-4">
        Wallet: <span className="font-mono break-all">{wallet}</span> · ORCID: {orcid}
      </p>

      <div className="grid md:grid-cols-4 gap-4 mb-6">
        <BalanceCard label="DB Total Escrow" value={summary.balance_eth} />
        <BalanceCard label="DB Locked" value={summary.locked_eth} />
        <BalanceCard label="DB Available" value={summary.available_eth} />
        <BalanceCard label="Contract Balance" value={contractBalance} />
      </div>

      <div className="grid md:grid-cols-2 gap-4 mb-6">
        <ActionCard
          title="Add Funds"
          value={depositAmount}
          setValue={setDepositAmount}
          placeholder="ETH amount to deposit"
          buttonText="Deposit"
          buttonClass="bg-green-600 hover:bg-green-700"
          onClick={submitDeposit}
          busy={busy}
        />

        <ActionCard
          title="Withdraw Available Funds"
          value={withdrawAmount}
          setValue={setWithdrawAmount}
          placeholder="ETH amount to withdraw"
          buttonText="Withdraw"
          buttonClass="bg-orange-600 hover:bg-orange-700"
          onClick={submitWithdraw}
          busy={busy}
        />
      </div>

      {wallet && localStorage.getItem(
        `alexandria_pending_deposit_${wallet.toLowerCase()}`
      ) && (
        <div className="max-w-2xl mx-auto mb-6 p-4 border border-amber-400 bg-amber-50 rounded-lg">
          <p className="font-semibold text-amber-900 mb-2">
            Deposit awaiting reconciliation
          </p>
          <p className="text-sm text-amber-900 mb-3">
            Your Ethereum deposit may have succeeded, but Alexandria Review
            has not yet recorded it in your account. This can happen if
            your internet connection was interrupted.
          </p>
          <p className="text-sm text-amber-900 mb-3">
            Recovery verifies the existing blockchain transaction and
            updates your account. No additional Ethereum will be transferred.
          </p>
          <button
            type="button"
            onClick={recoverDeposit}
            disabled={busy}
            className="py-2 px-4 bg-blue-700 hover:bg-blue-800 text-white rounded-lg disabled:opacity-50"
          >
            Recover Deposit
          </button>
        </div>
      )}

      {wallet && localStorage.getItem(
        `alexandria_pending_withdrawal_${wallet.toLowerCase()}`
      ) && (
        <div className="max-w-2xl mx-auto mb-6 p-4 border border-amber-400 bg-amber-50 rounded-lg">
          <p className="font-semibold text-amber-900 mb-2">
            Withdrawal awaiting reconciliation
          </p>
          <p className="text-sm text-amber-900 mb-3">
            Your Ethereum withdrawal may have succeeded, but Alexandria Review
            has not yet recorded it in your account. This can happen if
            your internet connection was interrupted.
          </p>
          <p className="text-sm text-amber-900 mb-3">
            Recovery verifies the existing blockchain transaction and updates
            your account. No additional Ethereum will be withdrawn.
          </p>
          <button
            type="button"
            onClick={recoverWithdrawal}
            disabled={busy}
            className="py-2 px-4 bg-blue-700 hover:bg-blue-800 text-white rounded-lg disabled:opacity-50"
          >
            Recover Withdrawal
          </button>
        </div>
      )}

      <div className="flex flex-wrap justify-center gap-3 mb-6">
        <button onClick={() => navigate("/")} disabled={busy} className="py-2 px-4 bg-blue-600 text-white rounded-lg">
          Return to Main Menu
        </button>
        <button onClick={() => navigate("/author-dashboard")} disabled={busy} className="py-2 px-4 bg-gray-200 rounded-lg">
          Return to Author Dashboard
        </button>
        <button
          onClick={async () => {
            setShowTransactions(true);
            await loadTransactions(wallet);
          }}
          disabled={busy}
          className="py-2 px-4 bg-purple-600 text-white rounded-lg"
        >
          Show Transactions
        </button>
        <button
          onClick={() => {
            setShowTransactions(false);
            setTransactions([]);
          }}
          disabled={busy}
          className="py-2 px-4 bg-gray-200 rounded-lg"
        >
          Clear Transactions
        </button>
      </div>

      {showTransactions && (
        <div className="rounded-xl border bg-white p-4 shadow-sm">
          <h2 className="text-xl font-semibold mb-3">Transactions</h2>
          {transactions.length === 0 ? (
            <p className="text-sm text-gray-500">No transactions yet.</p>
          ) : (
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
          )}
        </div>
      )}
    </div>
  );
}

function BalanceCard({ label, value }) {
  return (
    <div className="rounded-xl border bg-white p-4 shadow-sm">
      <div className="text-xs uppercase text-gray-500">{label}</div>
      <div className="font-mono text-lg break-all">{value}</div>
    </div>
  );
}

function ActionCard({ title, value, setValue, placeholder, buttonText, buttonClass, onClick, busy }) {
  return (
    <div className="rounded-xl border bg-white p-4 shadow-sm">
      <h2 className="text-xl font-semibold mb-3">{title}</h2>
      <input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder={placeholder}
        disabled={busy}
        className="w-full border p-2 mb-3 rounded"
      />
      <button
        onClick={onClick}
        disabled={busy}
        className={`px-4 py-2 text-white rounded ${busy ? "bg-gray-400" : buttonClass}`}
      >
        {busy ? "Processing…" : buttonText}
      </button>
    </div>
  );
}

function Modal({ title, message, buttonText, onClick }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
      <div className="max-w-md rounded-xl bg-gray-900 text-white p-6 shadow-2xl text-center border border-gray-700">
        <h2 className="text-xl font-bold mb-3">{title}</h2>
        <p className="mb-4 text-gray-300">{message || "Please wait."}</p>
        {!buttonText && (
          <p className="text-sm text-red-400 font-semibold">
            Do not refresh, leave this page, or start another action.
          </p>
        )}
        {buttonText && (
          <button onClick={onClick} className="py-2 px-4 bg-blue-600 text-white rounded-lg">
            {buttonText}
          </button>
        )}
      </div>
    </div>
  );
}
