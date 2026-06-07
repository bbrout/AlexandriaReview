import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { apiJson } from "@/lib/api";

export default function ReviewerReviewsPage() {
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [reviewer, setReviewer] = useState(null);
  const [contracts, setContracts] = useState([]);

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
            }}
          >
            <h2>Contract #{c.contract_id}</h2>

            <p>
              <strong>Submission:</strong> {c.paper_original_name || "N/A"}
            </p>
            <p>
              <strong>Journal:</strong> {c.journal_name || "N/A"}
            </p>
            <p>
              <strong>Agreed Amount:</strong> {c.agreed_eth} ETH
            </p>
            <p>
              <strong>Turnaround:</strong> {c.turnaround_days} days
            </p>
            <p>
              <strong>Maximum Revisions:</strong> {c.max_revisions}
            </p>
            <p>
              <strong>Current Revision:</strong> {c.current_revision}
            </p>
            <p>
              <strong>Review Due:</strong>{" "}
              {c.review_due_at
                ? new Date(c.review_due_at).toLocaleString()
                : "N/A"}
            </p>

            <button
              disabled={Number(c.current_revision) >= Number(c.max_revisions)}
              onClick={() =>
                navigate("/reviewer/request-revision", {
                  state: { contractId: c.contract_id },
                })
              }
            >
              Request Revision
            </button>

             <button
               onClick={() => navigate(`/reviewer/reviews/${c.contract_id}/final-review`)}
             >
               Upload Final Review
            </button>

          </section>
        ))
      )}

      <button onClick={() => navigate("/reviewer-dashboard")}>
        Back to Dashboard
      </button>
    </main>
  );
}
