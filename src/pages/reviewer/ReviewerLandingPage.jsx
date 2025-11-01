// src/pages/reviewer/ReviewerLandingPage.jsx
import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { apiJson } from "@/lib/api";

const isEth = (w) => /^0x[0-9a-fA-F]{40}$/.test(String(w || "").trim());
const norm   = (w) => String(w || "").trim().toLowerCase();

export default function ReviewerLandingPage() {
  const navigate = useNavigate();
  const [walletConnected, setWalletConnected] = useState(false);
  const [walletAddress,  setWalletAddress]  = useState("");
  const [msg, setMsg] = useState("");

  const connectWallet = async () => {
    try {
      if (!window.ethereum?.request) {
        setMsg("No Ethereum provider found (e.g., MetaMask).");
        return;
      }
      const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
      const addr = norm(accounts?.[0] || "");
      if (!isEth(addr)) {
        setMsg("Please select a valid wallet/account.");
        return;
      }
      setWalletConnected(true);
      setWalletAddress(addr);
      setMsg("");
    } catch (e) {
      setMsg("Wallet connection failed.");
    }
  };

  const signIn = async () => {
    if (!isEth(walletAddress)) {
      setMsg("Please connect your wallet first.");
      return;
    }
    try {
      const { ok, json, status } = await apiJson(`/api/check-reviewer/${walletAddress}`);
      if (ok && json?.exists && (json?.orcidId || json?.orcid_id)) {
        // Found → go straight to dashboard
        navigate("/reviewer-dashboard", { replace: true });
      } else if (status === 404 || !json?.exists) {
        setMsg("This wallet isn’t registered yet. Please register first.");
      } else {
        setMsg("Couldn’t verify reviewer record. Try again.");
      }
    } catch {
      setMsg("Network error while checking reviewer record.");
    }
  };

  return (
    <div className="min-h-screen flex flex-col items-center justify-center text-center px-4 bg-gray-50">
      <h1 className="text-3xl font-bold mb-6">Reviewer Portal</h1>

      {msg && <p className="text-red-700 mb-4">{msg}</p>}

      {!walletConnected ? (
        <button
          onClick={connectWallet}
          className="py-2 px-4 mb-4 bg-green-600 hover:bg-green-700 text-white rounded"
        >
          Sign in with Wallet
        </button>
      ) : (
        <div className="flex flex-col items-center gap-2 mb-4">
          <p className="text-gray-700">
            Connected: <span className="font-mono">{walletAddress}</span>
          </p>
          <button
            onClick={signIn}
            className="py-2 px-4 bg-green-600 hover:bg-green-700 text-white rounded"
          >
            Continue
          </button>
        </div>
      )}

      <div className="flex flex-col gap-3 w-full max-w-sm">
        <button
          onClick={() => navigate("/reviewer/register")}
          className="py-2 px-4 bg-blue-600 hover:bg-blue-700 text-white rounded"
        >
          Register as a New Reviewer
        </button>

        <button
          onClick={() => navigate("/")}
          className="py-2 px-4 bg-gray-400 hover:bg-gray-500 text-white rounded"
        >
          Return to Main Page
        </button>
      </div>
    </div>
  );
}
