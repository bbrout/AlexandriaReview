// src/pages/author/AuthorFundingPage.jsx
import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "@/lib/api";
import { BrowserProvider, Contract, parseEther, formatEther } from "ethers";

const ZERO_ETH = "0.000000000000000000";
const ESCROW_ADDRESS = import.meta.env.VITE_ESCROW_CONTRACT_ADDRESS;
const SEPOLIA_CHAIN_HEX = "0xaa36a7";

function ethToWeiHex(eth) {
  const [whole, frac = ""] = String(eth).trim().split(".");
  const frac18 = (frac + "0".repeat(18)).slice(0, 18);
  return "0x" + (BigInt(whole || "0") * 10n ** 18n + BigInt(frac18)).toString(16);
}

function weiHexToEth(weiHex) {
  const wei = BigInt(weiHex || "0x0");
  const whole = wei / 10n ** 18n;
  const frac = String(wei % 10n ** 18n).padStart(18, "0");
  return `${whole}.${frac}`;
}

async function waitForReceipt(txHash) {
  for (let i = 0; i < 60; i++) {
    const receipt = await window.ethereum.request({
      method: "eth_getTransactionReceipt",
      params: [txHash],
    });
    if (receipt) return receipt;
    await new Promise((r) => setTimeout(r, 5000));
  }
  throw new Error("Transaction confirmation timed out.");
}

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

  const [transactions, setTransactions] = useState([]);
  const [depositAmount, setDepositAmount] = useState("");

  const [busy, setBusy] = useState(false);
  const [busyMsg, setBusyMsg] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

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

  const checkAuthor = async (w) => {
    const resp = await api(`/api/check-author/${w}`);
    const json = await resp.json();
    if (!resp.ok || !json?.exists) throw new Error("Author not found");
    return json.orcidId || json.orcid_id;
  };

  useEffect(() => {
    (async () => {
      try {
        const w = (sessionStorage.getItem("wallet") || "").toLowerCase();
        if (!w) throw new Error("No wallet connected");

        const dbOrcid = await checkAuthor(w);
        if (!dbOrcid) throw new Error("ORCID not linked");

        setWallet(w);
        setOrcid(dbOrcid);

        await loadSummary(w);
        await loadTransactions(w);

        setReady(true);
      } catch (err) {
        console.error(err);
        setStatusMsg("Please sign in as an author.");
        setReady(false);
      }
    })();
  }, []);

  const refresh = async () => {
    await loadSummary(wallet);
    await loadTransactions(wallet);
  };

  const submitDeposit = async () => {
    try {
      const amount = depositAmount.trim();

      if (!amount) {
        alert("Enter an ETH amount.");
        return;
      }

      if (!window.ethereum) {
        alert("MetaMask is required.");
        return;
      }

      if (!ESCROW_ADDRESS || ESCROW_ADDRESS === "placeholder") {
        alert("Escrow address is not configured.");
        return;
      }

      setBusy(true);
      setBusyMsg("Preparing transaction…");

      const accounts = await window.ethereum.request({
        method: "eth_requestAccounts",
      });

      const from = (accounts?.[0] || "").toLowerCase();

      if (!from || from !== wallet.toLowerCase()) {
        throw new Error("Connected MetaMask wallet does not match signed-in author wallet.");
      }

      const chainId = await window.ethereum.request({ method: "eth_chainId" });

      if (chainId !== SEPOLIA_CHAIN_HEX) {
        throw new Error("Switch MetaMask to Sepolia.");
      }

      const termsResp = await api(`/api/author/terms/${wallet}`);
      const termsJson = await termsResp.json();

      if (!termsResp.ok) {
        throw new Error(termsJson.message || "Could not load author terms.");
      }

      const maxGas = termsJson.terms?.max_deposit_gas_eth || ZERO_ETH;
      const valueHex = ethToWeiHex(amount);

      const gasHex = await window.ethereum.request({
        method: "eth_estimateGas",
        params: [{ from, to: ESCROW_ADDRESS, value: valueHex }],
      });

      const gasPriceHex = await window.ethereum.request({
        method: "eth_gasPrice",
      });

      const estGasWei = BigInt(gasHex) * BigInt(gasPriceHex);
      const estGasEth = weiHexToEth("0x" + estGasWei.toString(16));

      if (BigInt(ethToWeiHex(estGasEth)) > BigInt(ethToWeiHex(maxGas))) {
        throw new Error(`Gas too high. Estimate: ${estGasEth} ETH. Limit: ${maxGas} ETH.`);
      }

      const balanceHex = await window.ethereum.request({
        method: "eth_getBalance",
        params: [from, "latest"],
      });

      if (BigInt(balanceHex) < BigInt(valueHex) + estGasWei) {
        throw new Error("Insufficient wallet balance for amount plus estimated gas.");
      }

      setBusyMsg("Please confirm the transaction in MetaMask…");

      const txHash = await window.ethereum.request({
        method: "eth_sendTransaction",
        params: [{ from, to: ESCROW_ADDRESS, value: valueHex }],
      });

      setBusyMsg("Transaction submitted. Waiting for Sepolia confirmation…");

      const receipt = await waitForReceipt(txHash);

      if (receipt.status !== "0x1") {
        throw new Error("Transaction failed on-chain.");
      }

      const gasWei = BigInt(receipt.gasUsed) * BigInt(receipt.effectiveGasPrice);
      const gasEth = weiHexToEth("0x" + gasWei.toString(16));

      setBusyMsg("Transaction confirmed. Recording deposit in escrow ledger…");

      const recordResp = await api("/api/author/escrow/deposit-record", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          wallet,
          gross_eth: amount,
          credit_eth: amount,
          gas_eth: gasEth,
          tx_hash: txHash,
          wallet_address: from,
          notes: "Author Sepolia deposit",
        }),
      });

      const recordJson = await recordResp.json();

      if (!recordResp.ok) {
        throw new Error(recordJson.message || "Deposit sent, but ledger recording failed.");
      }

      setDepositAmount("");
      await refresh();

      setBusy(false);
      setBusyMsg("");
      setSuccessMsg("Deposit confirmed and recorded successfully.");
    } catch (err) {
      console.error(err);
      setBusy(false);
      setBusyMsg("");
      alert(err.message || "Deposit failed.");
    }
  };

  if (!ready) {
    return (
      <div className="p-6 text-red-600">
        <p className="mb-4">{statusMsg}</p>
        <button
          onClick={() => navigate("/")}
          className="py-2 px-4 bg-red-600 hover:bg-red-700 text-white rounded-lg"
        >
          Return to Main Menu
        </button>
      </div>
    );
  }

const submitWithdraw = async () => {
  try {
    const amount = withdrawAmount.trim();
    if (!amount) return alert("Enter an ETH amount to withdraw.");
    if (!window.ethereum) return alert("MetaMask is required.");

    setBusy(true);
    setBusyMsg("Preparing withdrawal…");

    const availableWei = parseEther(summary.available_eth || "0");
    const amountWei = parseEther(amount);

    if (amountWei > availableWei) {
      throw new Error("Withdrawal exceeds available escrow.");
    }

    const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
    const from = accounts[0].toLowerCase();

    if (from !== wallet.toLowerCase()) {
      throw new Error("Connected MetaMask wallet does not match signed-in author wallet.");
    }

    const termsResp = await api(`/api/author/terms/${wallet}`);
    const termsJson = await termsResp.json();
    const maxGasEth = termsJson.terms?.max_withdrawal_gas_eth || ZERO_ETH;

    const provider = new BrowserProvider(window.ethereum);
    const signer = await provider.getSigner();

    const contract = new Contract(
      ESCROW_ADDRESS,
      ESCROW_ABI,
      signer
    );

    setBusyMsg("Estimating withdrawal gas…");

    const gasEstimate = await contract.withdrawAuthorEscrow.estimateGas(amountWei);
    const feeData = await provider.getFeeData();

    const gasPrice = feeData.gasPrice || feeData.maxFeePerGas;
    const estimatedGasEth = formatEther(gasEstimate * gasPrice);

    if (parseEther(estimatedGasEth) > parseEther(maxGasEth)) {
      throw new Error(`Gas too high. Estimate: ${estimatedGasEth} ETH. Limit: ${maxGasEth} ETH.`);
    }

    const walletBalance = await provider.getBalance(from);

    if (walletBalance < parseEther(estimatedGasEth)) {
      throw new Error("Insufficient wallet ETH to pay withdrawal gas.");
    }

    setBusyMsg("Please confirm withdrawal in MetaMask…");

    const tx = await contract.withdrawAuthorEscrow(amountWei);

    setBusyMsg("Withdrawal submitted. Waiting for confirmation…");

    const receipt = await tx.wait();

    if (receipt.status !== 1) {
      throw new Error("Withdrawal failed on-chain.");
    }

    const actualGasEth = formatEther(receipt.gasUsed * receipt.gasPrice);

    setBusyMsg("Recording withdrawal in escrow ledger…");

    const recordResp = await api("/api/author/escrow/withdraw", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        wallet,
        amount_eth: amount,
        gas_eth: actualGasEth,
        tx_hash: receipt.hash,
        wallet_address: from,
        notes: "Author Sepolia withdrawal",
      }),
    });

    const recordJson = await recordResp.json();

    if (!recordResp.ok) {
      throw new Error(recordJson.message || "Withdrawal succeeded, but ledger recording failed.");
    }

    setWithdrawAmount("");
    await refresh();

    setBusy(false);
    setBusyMsg("");
    setSuccessMsg("Withdrawal confirmed and recorded successfully.");
  } catch (err) {
    console.error(err);
    setBusy(false);
    setBusyMsg("");
    alert(err.message || "Withdrawal failed.");
  }
};

  return (
    <div className="p-6 max-w-4xl">
      {busy && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="max-w-md rounded-xl bg-gray-900 text-white p-6 shadow-2xl text-center border border-gray-700">

            <div className="flex justify-center mb-4">
              <div className="w-6 h-6 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
            </div>

            <h2 className="text-xl font-bold mb-3">Transaction in Process</h2>
      
            <p className="mb-4 text-gray-300">
              {busyMsg || "Please wait while the transaction completes."}
            </p>


            <p className="text-sm text-red-400 font-semibold">
              Do not refresh, leave this page, or start another action.
            </p>

          </div>
        </div>
      )}

      {successMsg && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="max-w-md rounded-xl bg-white p-6 shadow-xl text-center">
            <h2 className="text-xl font-bold mb-3">Transaction Successful</h2>
            <p className="mb-4 text-gray-700">{successMsg}</p>
            <button
              onClick={async () => {
                setSuccessMsg("");
                await refresh();
              }}
              className="py-2 px-4 bg-blue-600 hover:bg-blue-700 text-white rounded-lg"
            >
              OK
            </button>
          </div>
        </div>
      )}

      <h1 className="text-2xl mb-4">Manage Funding</h1>

      <p className="text-sm text-gray-600 mb-4">
        Wallet: <span className="font-mono break-all">{wallet}</span> · ORCID: {orcid}
      </p>

      <div className="grid md:grid-cols-3 gap-4 mb-6">
        <BalanceCard label="Total Escrow" value={summary.balance_eth} />
        <BalanceCard label="Locked" value={summary.locked_eth} />
        <BalanceCard label="Available" value={summary.available_eth} />
      </div>

      <div className="rounded-xl border bg-white p-4 shadow-sm mb-6">
        <h2 className="text-xl font-semibold mb-3">Add Funds</h2>
        <input
          value={depositAmount}
          onChange={(e) => setDepositAmount(e.target.value)}
          placeholder="ETH amount"
          disabled={busy}
          className="border p-2 mr-2 rounded"
        />

        <button
          onClick={submitDeposit}
          disabled={busy}
          className={`px-4 py-2 text-white rounded ${
            busy ? "bg-gray-400 cursor-not-allowed" : "bg-green-600 hover:bg-green-700"
          }`}
        >
          {busy ? "Processing…" : "Deposit"}
        </button>
      </div>

      <div className="flex flex-wrap justify-center gap-3 mb-6">
        <button
          onClick={() => navigate("/")}
          disabled={busy}
          className="py-2 px-4 bg-blue-600 hover:bg-blue-700 text-white rounded-lg disabled:bg-gray-400"
        >
          Return to Main Menu
        </button>

        <button
          onClick={() => navigate("/author-dashboard")}
          disabled={busy}
          className="py-2 px-4 bg-gray-200 hover:bg-gray-300 text-gray-900 rounded-lg disabled:bg-gray-400"
        >
          Return to Author Dashboard
        </button>
      </div>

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
