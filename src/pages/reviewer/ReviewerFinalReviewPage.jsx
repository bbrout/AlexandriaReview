import React, { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { apiJson, API_BASE } from "@/lib/api";

export default function ReviewerFinalReviewPage() {
  const navigate = useNavigate();
  const { contractId } = useParams();

  const DEBUG = import.meta.env.VITE_DEBUG_UI === "1" || import.meta.env.DEV;

  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [context, setContext] = useState(null);
  const [decision, setDecision] = useState("");
  const [reviewText, setReviewText] = useState("");
  const [saving, setSaving] = useState(false);
  const [submitResult, setSubmitResult] = useState(null);

  const [trace, setTrace] = useState({
    apiBaseAtRuntime: API_BASE || "(empty)",
    wallet: null,
    contextResponse: null,
  });

  useEffect(() => {
    async function load() {
      try {
        const wallet = (sessionStorage.getItem("wallet") || "").trim();

        setTrace((t) => ({ ...t, wallet }));

        if (!wallet) {
          navigate("/", { replace: true });
          return;
        }

        const { ok, status, json } = await apiJson(
          `/api/reviewer/reviews/${contractId}/final-review/context?wallet=${encodeURIComponent(wallet)}`
        );

        setTrace((t) => ({
          ...t,
          contextResponse: { ok, status, json },
        }));

        if (!ok || !json?.ok) {
          setErr(json?.error || `Failed to load final review context. Status ${status}`);
          return;
        }

        setContext(json);
      } catch (e) {
        console.error("ReviewerFinalReviewPage load error:", e);
        setErr("Unable to load final review context.");
      } finally {
        setLoading(false);
      }
    }

    load();
  }, [contractId, navigate]);

  const c = context?.contract;
  const events = context?.events || [];

const submitFinalReview = async () => {
  setErr("");
  setSubmitResult(null);

  if (!decision) {
    setErr("Select acceptable or unacceptable.");
    return;
  }

  if (!reviewText.trim()) {
    setErr("Enter the final review text.");
    return;
  }

  try {
    setSaving(true);

    const wallet = (sessionStorage.getItem("wallet") || "").trim();

    const resp = await fetch(
      `${API_BASE}/api/reviewer/reviews/${contractId}/final-review`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          wallet,
          decision,
          review_text: reviewText.trim(),
        }),
      }
    );

    const json = await resp.json().catch(() => ({}));

    if (!resp.ok || !json?.ok) {
      setErr(json?.detail || json?.error || `Final review failed. Status ${resp.status}`);
      return;
    }

    setSubmitResult(json);
  } catch (e) {
    console.error("submitFinalReview error:", e);
    setErr("Server error submitting final review.");
  } finally {
    setSaving(false);
  }
};


  return (
    <main className="min-h-screen bg-gray-50 text-gray-900 px-4 py-10">
      <div className="max-w-5xl mx-auto">
        <h1 className="text-3xl font-bold mb-4">Final Review</h1>

        <div className="flex flex-wrap gap-3 mb-6">
          <button
            onClick={() => navigate("/reviewer/reviews")}
            className="px-4 py-2 rounded bg-gray-300 hover:bg-gray-400 text-sm"
          >
            Back to Manage Reviews
          </button>

          <button
            onClick={() => navigate("/reviewer-dashboard")}
            className="px-4 py-2 rounded bg-gray-300 hover:bg-gray-400 text-sm"
          >
            Back to Reviewer Dashboard
          </button>
        </div>

        {loading ? (
          <p>Loading final review context...</p>
        ) : err ? (
          <div className="rounded-xl border border-red-400 bg-red-100 text-red-800 p-4">
            {err}
          </div>
        ) : (
          <>
            <div className="rounded-xl border border-red-400 bg-red-50 p-6 mb-6">
              <h2 className="text-xl font-bold mb-2">Final Review Warning</h2>
              <p className="whitespace-pre-wrap text-sm">
                {context?.warning}
              </p>
            </div>

            <div className="rounded-xl border bg-white p-6 shadow-sm mb-6">
              <h2 className="text-xl font-semibold mb-4">Contract</h2>

              <p><strong>Contract:</strong> #{c?.contract_id}</p>
              <p><strong>Reviewer:</strong> {c?.reviewer_nickname}</p>
              <p><strong>Submission:</strong> {c?.paper_original_name}</p>
              <p><strong>Current Revision:</strong> {c?.current_revision} of {c?.max_revisions}</p>
              <p><strong>Agreed Amount:</strong> {c?.agreed_eth} ETH</p>
              <p><strong>Response Due:</strong> {c?.review_due_at ? new Date(c.review_due_at).toLocaleString() : "N/A"}</p>
            </div>

            <div className="rounded-xl border bg-white p-6 shadow-sm mb-6">
              <h2 className="text-xl font-semibold mb-4">Journal Destination</h2>

              <p><strong>Journal:</strong> {c?.journal_name}</p>
              <p><strong>OJS URL:</strong> {c?.ojs_base_url}</p>
              <p><strong>Acceptable Section:</strong> {c?.ojs_section_default_id}</p>
              <p><strong>Unacceptable Section:</strong> {c?.ojs_section_unacceptable_id}</p>
            </div>

            <div className="rounded-xl border bg-white p-6 shadow-sm mb-6">
              <h2 className="text-xl font-semibold mb-4">Revision History</h2>

              {events.length === 0 ? (
                <p>No events found.</p>
              ) : (
                <div className="space-y-3">
                  {events.map((e) => (
                    <div key={e.id} className="border rounded p-3 bg-gray-50">
                      <p>
                        <strong>{e.event_type}</strong> by {e.actor_role}
                        {" "}— Revision {e.revision_number}
                      </p>
                      <p className="text-sm text-gray-600">
                        {e.created_at ? new Date(e.created_at).toLocaleString() : ""}
                      </p>
                      {e.message && (
                        <p className="mt-2 whitespace-pre-wrap">{e.message}</p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-xl border bg-white p-6 shadow-sm mb-6">
              <h2 className="text-xl font-semibold mb-4">Final Review Decision</h2>

              <div className="mb-4">
                <label className="block text-sm font-medium mb-1">
                  Outcome
                </label>
                <select
                  value={decision}
                  onChange={(e) => setDecision(e.target.value)}
                  className="w-full border rounded p-2 bg-white"
                >
                  <option value="">— Select outcome —</option>
                  <option value="acceptable">Acceptable</option>
                  <option value="unacceptable">Unacceptable</option>
                </select>
              </div>

              <div className="mb-4">
                <label className="block text-sm font-medium mb-1">
                  Final Review Text
                </label>
                <textarea
                  value={reviewText}
                  onChange={(e) => setReviewText(e.target.value)}
                  rows={16}
                  className="w-full border rounded p-3 font-mono text-sm"
                  placeholder="Paste the final professional review here..."
                />
              </div>

              <button
                onClick={submitFinalReview}
                disabled={!decision || !reviewText.trim() || saving}
                className="px-4 py-2 rounded bg-blue-600 hover:bg-blue-700 text-white text-sm disabled:opacity-50"
              >
                {saving ? "Submitting Final Review..." : "Submit Final Review"}
              </button>
              {submitResult && (
                <div className="mt-4 rounded border border-green-400 bg-green-100 p-3 text-sm">
                  <p><strong>Final review submitted.</strong></p>
                  {DEBUG && (
                    <pre className="mt-2 text-xs overflow-auto whitespace-pre-wrap">
                      {JSON.stringify(submitResult, null, 2)}
                    </pre>
                  )}
                </div>
              )}

            </div>
          </>
        )}

        {DEBUG && (
          <div className="mt-8 rounded-xl border border-red-300 bg-red-50 p-4">
            <h3 className="font-bold mb-2">DEBUG INFORMATION</h3>
            <pre className="text-xs overflow-auto whitespace-pre-wrap">
              {JSON.stringify(trace, null, 2)}
            </pre>
          </div>
        )}
      </div>
    </main>
  );
}
