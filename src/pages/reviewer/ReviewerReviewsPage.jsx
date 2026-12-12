import ContractStatusList from "@/components/ContractStatusList";

import {
    ensureWalletIdentity,
    getAuthenticatedContractStatus
} from "@/lib/wallet-auth";
import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { apiJson } from "@/lib/api";

export default function ReviewerReviewsPage() {
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [reviewer, setReviewer] = useState(null);
  const [contracts, setContracts] = useState([]);
  const [contractStatuses, setContractStatuses] = useState([]);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const accounts = await window.ethereum?.request?.({
          method: "eth_accounts",
        });

        const wallet = accounts?.[0]?.toLowerCase();

        if (!wallet) {
          navigate("/", { replace: true });
          return;
        }

        await ensureWalletIdentity("reviewer", wallet);

        const statuses = await getAuthenticatedContractStatus(
          "reviewer", wallet
        );

        const { ok, status, json } = await apiJson(
          `/api/reviewer/reviews/active?wallet=${wallet}`
        );

        if (!ok || !json?.ok) {
          if (!cancelled) {
            setErr(json?.error || `Failed to load reviews. Status ${status}`);
            setTimeout(() => navigate("/reviewer-dashboard", { replace: true }), 1200);
          }
          return;
        }

        if (!cancelled) {
          setReviewer(json.reviewer || null);
          setContracts(json.contracts || []);
          setContractStatuses(statuses);
        }
      } catch (e) {
        console.error("ReviewerReviewsPage load error:", e);
        if (!cancelled) {
          setErr("Unable to load reviewer review contracts.");
          setTimeout(() => navigate("/", { replace: true }), 1200);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();

    return () => {
      cancelled = true;
    };
  }, [navigate]);

  if (loading) {
    return <main style={{ padding: 24 }}>Loading reviewer contracts...</main>;
  }

  if (err) {
    return (
      <main style={{ padding: 24 }}>
        <h2>Reviewer Reviews</h2>
        <p style={{ color: "crimson" }}>{err}</p>
        <button onClick={() => navigate("/reviewer-dashboard")}>
          Back to Dashboard
        </button>
      </main>
    );
  }

  return (
    <main style={{ padding: 24, maxWidth: 900 }}>
      <h1>Manage Reviews</h1>

      {reviewer && (
        <p>
          Reviewer: <strong>{reviewer.nickname}</strong>
        </p>
      )}

      {contracts.length === 0 ? (
        <p>You do not currently have an active review contract.</p>
      ) : (
        contracts.map((c) => (
          <section
            key={c.contract_id}
            style={{
              border: "1px solid #ccc",
              borderRadius: 8,
              padding: 16,
              marginBottom: 16,
              lineHeight: 1.5,
            }}
          >
            <h2 style={{ margin: "0 0 8px" }}>Contract #{c.contract_id}</h2>

            <p style={{ margin: 0 }}>
              <strong>Submission:</strong> {c.paper_original_name || "N/A"}
            </p>
            <p style={{ margin: 0 }}>
              <strong>Journal:</strong> {c.journal_name || "N/A"}
            </p>
            <p style={{ margin: 0 }}>
              <strong>Agreed Amount:</strong> {c.agreed_eth} ETH
            </p>
            <p style={{ margin: 0 }}>
              <strong>Turnaround:</strong> {c.turnaround_days} days
            </p>
            <p style={{ margin: 0 }}>
              <strong>Maximum Revisions:</strong> {c.max_revisions}
            </p>
            <p style={{ margin: 0 }}>
              <strong>Current Revision:</strong> {c.current_revision}
            </p>
            <p style={{ margin: 0 }}>
              <strong>Review Due:</strong>{" "}
              {c.review_due_at
                ? new Date(c.review_due_at).toLocaleString()
                : "N/A"}
            </p>

            <div style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 8,
              marginTop: 12
            }}>
            <button
              disabled={
                !contractStatuses.find(
                  row => String(row.contract_id) === String(c.contract_id)
                )?.can_request_revision
              }
              onClick={() =>
                navigate("/reviewer/request-revision", {
                  state: { contractId: c.contract_id },
                })
              }
            >
              Request Revision
            </button>

             <button
               disabled={
                 !contractStatuses.find(
                   row => String(row.contract_id) === String(c.contract_id)
                 )?.can_submit_final_review
               }
               onClick={() => navigate(`/reviewer/reviews/${c.contract_id}/final-review`)}
             >
               Upload Final Review
            </button>
            </div>

          </section>
        ))
      )}

      <h2 style={{ margin: "24px 0 8px" }}>Publication and Settlement Status</h2>

      <ContractStatusList contracts={contractStatuses} compact />

      <button onClick={() => navigate("/reviewer-dashboard")}>
        Back to Dashboard
      </button>
    </main>
  );
}
