
import {
    ensureWalletIdentity,
    getAuthenticatedContractStatus
} from "@/lib/wallet-auth";
import React, { useState } from "react";
import { apiJson } from "@/lib/api";
import { useLocation, useNavigate } from "react-router-dom";

export default function ReviewerRequestRevisionPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const contractId = location.state?.contractId;

  const [message, setMessage] = useState("");
  const [statusMsg, setStatusMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [saving, setSaving] = useState(false);

  if (!contractId) {
    return (
      <main style={{ padding: 24 }}>
        <h1>Request Revision</h1>
        <p>No contract selected.</p>

        <button onClick={() => navigate("/reviewer/reviews")}>
          Back to Reviews
        </button>
      </main>
    );
  }

  const submit = async () => {
    setStatusMsg("");
    setErrorMsg("");

    const text = message.trim();

    if (!text) {
      setErrorMsg("Please enter revision instructions.");
      return;
    }

    try {
      setSaving(true);

      const accounts = await window.ethereum?.request?.({
        method: "eth_accounts",
      });

      const wallet = accounts?.[0]?.toLowerCase();

      if (!wallet) {
        navigate("/", { replace: true });
        return;
      }

      await ensureWalletIdentity("reviewer", wallet);

      const { ok, status, json } = await apiJson(
        `/api/reviewer/reviews/${contractId}/request-revision`,
        {
          method: "POST",
          body: {
            wallet,
            message: text,
          },
        }
      );

      if (!ok || !json?.ok) {
        setErrorMsg(json?.error || `Request failed. Status ${status}`);
        return;
      }

      setStatusMsg(
        `Revision request sent. Revision number: ${json.revision_number}`
      );

      setTimeout(() => {
        navigate("/reviewer/reviews", { replace: true });
      }, 1200);
    } catch (e) {
      console.error("request revision error", e);
      setErrorMsg("Server error while sending revision request.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <main style={{ padding: 24, maxWidth: 800 }}>
      <h1>Request Revision</h1>

      <p>
        Contract #{contractId}
      </p>

      <p>
        Enter the instructions for the author. The author will receive these
        instructions by email and will upload revised files through Alexandria
        Review. Direct replies are not enabled.
      </p>

      <textarea
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        rows={12}
        style={{ width: "100%", padding: 8 }}
        placeholder="Enter revision instructions..."
      />

      {errorMsg && <p style={{ color: "crimson" }}>{errorMsg}</p>}
      {statusMsg && <p style={{ color: "green" }}>{statusMsg}</p>}

      <div style={{ marginTop: 16 }}>
        <button onClick={submit} disabled={saving}>
          {saving ? "Sending..." : "Send Revision Request"}
        </button>

        <button
          onClick={() => navigate("/reviewer/reviews")}
          disabled={saving}
          style={{ marginLeft: 8 }}
        >
          Back
        </button>
      </div>
    </main>
  );
}
