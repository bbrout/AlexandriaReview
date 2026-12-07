import { logoutWalletIdentity as terminateWalletSession } from "../../lib/wallet-auth.js";

import {
    ensureWalletIdentity,
    getAuthenticatedContractStatus
} from "@/lib/wallet-auth";
// src/pages/reviewer/ReviewerLandingPage.jsx
import React, { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { apiJson } from "@/lib/api";

// pick the actual MetaMask provider (handles multi-provider cases)
const getMetamaskProvider = () => {
  const eth = window.ethereum;
  if (!eth) return null;
  if (eth.providers?.length) {
    const mm = eth.providers.find((p) => p.isMetaMask);
    return mm || eth;
  }
  return eth;
};

const isEth = (w) => /^0x[0-9a-fA-F]{40}$/.test(String(w || "").trim());
const norm  = (w) => String(w || "").trim().toLowerCase();

export default function ReviewerLandingPage() {
  const navigate = useNavigate();
  const [walletConnected, setWalletConnected] = useState(false);
  const [walletAddress,  setWalletAddress]   = useState("");
  const [msg, setMsg] = useState("");

  // rehydrate from session
  useEffect(() => {
    const cached = norm(sessionStorage.getItem("wallet") || "");
    if (isEth(cached)) {
      setWalletConnected(true);
      setWalletAddress(cached);
    }
  }, []);

  // mobile hint
  useEffect(() => {
    const ua = navigator.userAgent || "";
    const isMobile = /Android|iPhone|iPad|iPod/i.test(ua);
    if (isMobile && !window.ethereum) {
      setMsg("On mobile, please open this site inside the MetaMask app browser to connect your wallet.");
    }
  }, []);

  // ✅ define disconnect at top-level (so JSX can see it)
  const disconnectWallet = async () => {

    // Invalidate the server session before revoking
    // wallet permissions or clearing local credentials.
    try {
      await terminateWalletSession("reviewer");
    } catch (error) {
      console.error("Server logout failed");
      window.alert(
        "Server logout could not be confirmed. " +
        "Local wallet access will still be disconnected."
      );
    }

    try {
      const provider = getMetamaskProvider();
      sessionStorage.removeItem("wallet");
      setWalletConnected(false);
      setWalletAddress("");
      setMsg("Wallet disconnected.");
      await provider?.request?.({
        method: "wallet_revokePermissions",
        params: [{ eth_accounts: {} }],
      });
    } catch (e) {
      if (window.DEBUG) console.error("Disconnect error:", e);
    }
  };

  const connectWallet = async () => {
    try {
      const provider = getMetamaskProvider();
      if (!provider?.request) {
        setMsg("No Ethereum provider found. If you're on mobile, open this page inside the MetaMask browser.");
        return;
      }
      const accounts = await provider.request({ method: "eth_requestAccounts" });
      const addr = norm(accounts?.[0] || "");
      if (!isEth(addr)) {
        setMsg("Please select a valid wallet/account.");
        return;
      }
      sessionStorage.setItem("wallet", addr);
      setWalletConnected(true);
      setWalletAddress(addr);
      setMsg("");

      // keep in sync if user switches accounts
      provider.removeListener?.("accountsChanged", () => {});
      provider.on?.("accountsChanged", (accs) => {
        const a = norm(accs?.[0] || "");
        if (isEth(a)) {
          sessionStorage.setItem("wallet", a);
          setWalletAddress(a);
        } else {
          disconnectWallet();
        }
      });
    } catch (e) {
      setMsg("Wallet connection failed.");
      if (window.DEBUG) console.error("Wallet connection error:", e);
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
        await ensureWalletIdentity("reviewer", walletAddress);
        navigate("/reviewer-dashboard", { replace: true });
      } else if (status === 404 || !json?.exists) {
        setMsg("This wallet isn’t registered yet. Please register first.");
      } else {
        setMsg("Couldn’t verify reviewer record. Try again.");
      }
    } catch (e) {
      setMsg(
        e?.message ||
        "Unable to authenticate the registered reviewer wallet."
      );
      if (window.DEBUG) console.error("Reviewer check error:", e);
    }
  };

  return (
    <div className="min-h-screen flex flex-col items-center justify-center text-center px-4 bg-gray-50">
      <h1 className="text-3xl font-bold mb-6">Reviewer Portal</h1>

      {msg && <p className="text-red-700 mb-4">{msg}</p>}

      {!walletConnected ? (
        <>
          <p className="text-sm text-gray-500 mb-2">
            Tip: On mobile, open this page in the MetaMask browser to connect your wallet.
          </p>
          <button
            onClick={connectWallet}
            className="py-2 px-4 mb-4 bg-green-600 hover:bg-green-700 text-white rounded"
          >
            Sign in with Wallet
          </button>
        </>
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

        {/* now safely references the defined function */}
        <button
          onClick={disconnectWallet}
          className="py-2 px-4 bg-red-600 hover:bg-red-700 text-white rounded"
        >
          Disconnect Wallet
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
