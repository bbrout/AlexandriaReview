import ContractStatusList from "@/components/ContractStatusList";

import {
    ensureWalletIdentity,
    getAuthenticatedContractStatus
} from "@/lib/wallet-auth";
import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, API_BASE } from "@/lib/api";

export default function AuthorManageSubmissions() {
  const navigate = useNavigate();
  const DEBUG = (import.meta.env.VITE_DEBUG_UI === "1") || import.meta.env.DEV;

  const [loading, setLoading] = useState(true);
  const [statusMsg, setStatusMsg] = useState("Initializing…");
  const [wallet, setWallet] = useState(null);
  const [orcidLocal, setOrcidLocal] = useState(null);
  const [db, setDb] = useState({
    fetched: false,
    found: null,
    orcid_id: null,
    date_registered: null,
  });
  const [guardFailed, setGuardFailed] = useState(false);
  const [submissions, setSubmissions] = useState([]);
  const [contractStatuses, setContractStatuses] = useState([]);
  const [submissionsError, setSubmissionsError] = useState(null);
  const [deleteCandidate, setDeleteCandidate] = useState(null);
  const [deleteVerifying, setDeleteVerifying] = useState(false);
  const [deleteVerified, setDeleteVerified] = useState(false);

  const fatal = (msg) => {
    setStatusMsg(msg);
    setGuardFailed(true);
    setLoading(false);
  };

  const checkAuthor = async (w) => {
    const resp = await api(`/api/check-author/${w}`);
    const json = await resp.json();
    if (!resp.ok) throw new Error(`check-author failed: ${resp.status}`);
    return {
      exists: !!json?.exists,
      orcid_id: json?.orcidId || json?.orcid_id || null,
      date_registered: json?.date_registered || null,
    };
  };

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        setLoading(true);

        const w = (sessionStorage.getItem("wallet") || "").toLowerCase();
        const ol = localStorage.getItem("orcid_id") || null;

        if (!w || !ol) {
          fatal("You must connect your wallet and ORCID iD before proceeding.");
          return;
        }

        setWallet(w);
        setOrcidLocal(ol);

        await ensureWalletIdentity("author", w);

        const data = await checkAuthor(w);

        if (!data?.exists || !data?.orcid_id) {
          fatal("Author record not found or ORCID not linked.");
          return;
        }

        // Sync local ORCID to DB (same behavior as dashboard/submission page)
        localStorage.setItem("orcid_id", data.orcid_id);

        if (ol && data.orcid_id && ol !== data.orcid_id) {
          fatal("ORCID mismatch detected between local and database.");
          return;
        }
        // Retrieve this author's submissions
        try {
          const statuses = await getAuthenticatedContractStatus(
            "author", w
          );

          if (!cancelled) setContractStatuses(statuses);

          const resp = await api(
            `/api/author/submissions/list?wallet=${encodeURIComponent(w)}`
          );

          if (!resp.ok) {
             throw new Error(`HTTP ${resp.status}`);
          } 

          const result = await resp.json();

          if (!result.ok) {
              throw new Error("Submission retrieval failed");
          }

          if (!cancelled) {
            setSubmissions(result.submissions || []);
            setSubmissionsError(null);
          }
        } catch (err) {
          console.error("Unable to load submissions:", err);

          if (!cancelled) {
            setSubmissionsError("Unable to retrieve your submissions.");
          }
        }

        if (!cancelled) {
          setDb({
            fetched: true,
            found: true,
            orcid_id: data.orcid_id,
            date_registered: data.date_registered,
          });
          setLoading(false);
        }
      } catch (e) {
        fatal("Network or server error while validating author session.");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

const verifyDeletionWallet = async () => {
  if (!deleteCandidate || deleteVerifying) return;

  setDeleteVerifying(true);
  setDeleteVerified(false);

  try {
    if (!window.ethereum?.request) {
      throw new Error("MetaMask is not available.");
    }

    const accounts = await window.ethereum.request({
      method: "eth_requestAccounts",
    });

    const connectedWallet = String(accounts?.[0] || "").toLowerCase();

    if (connectedWallet !== wallet) {
      throw new Error(
        "The connected MetaMask wallet does not match your registered author wallet."
      );
    }

    // Request a challenge tied to this particular submission.
    const challengeResponse = await api(
      "/api/author/submissions/delete/challenge",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          submissionId: deleteCandidate.id,
          wallet,
        }),
      }
    );

    const challenge = await challengeResponse.json();

    if (!challengeResponse.ok || !challenge.message) {
      throw new Error(challenge.error || "Unable to obtain deletion challenge.");
    }

    // MetaMask asks the author to sign the challenge message.
    const signature = await window.ethereum.request({
      method: "personal_sign",
      params: [challenge.message, connectedWallet],
    });

    // Verify the signature on the backend.
    const verifyResponse = await api(
      "/api/author/submissions/delete/verify",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ signature }),
      }
    );

    const result = await verifyResponse.json();

    if (!verifyResponse.ok || !result.verified) {
      throw new Error(result.error || "Wallet verification failed.");
    }

    setDeleteVerified(true);
    alert("MetaMask verification successful. No submission was deleted.");
  } catch (err) {
    console.error("Deletion wallet verification failed:", err);
    alert(err.message || "MetaMask verification failed.");
  } finally {
    setDeleteVerifying(false);
  }
};
const executeDeletion = async () => {
  if (!deleteCandidate || !deleteVerified || deleteVerifying) return;

  const id = deleteCandidate.id;
  const filename = deleteCandidate.paper_original_name || `Submission ${id}`;

  if (!window.confirm(`Permanently remove submission ${id}: ${filename}?`)) {
    return;
  }

  setDeleteVerifying(true);

  try {
    const response = await api(
      `/api/author/submissions/${encodeURIComponent(id)}`,
      { method: "DELETE" }
    );

    const result = await response.json();

    if (!response.ok || !result.ok) {
      throw new Error(result.error || "Deletion failed.");
    }

    setSubmissions((previous) =>
      previous.filter((submission) => Number(submission.id) !== Number(id))
    );

    setDeleteCandidate(null);
    setDeleteVerified(false);

    alert(`Submission ${id} has been deleted.`);
  } catch (err) {
    console.error("Submission deletion failed:", err);
    setDeleteVerified(false);
    alert(`Deletion failed: ${err.message}. Please verify with MetaMask again.`);
  } finally {
    setDeleteVerifying(false);
  }
};
  const isReady =
    !loading &&
    wallet &&
    db?.found === true &&
    (db?.orcid_id || orcidLocal);

  return (
    <div className="min-h-screen bg-gray-50 text-gray-900 px-4 py-10">
      <div className="max-w-3xl mx-auto">
        <h1 className="text-3xl font-bold mb-2">Manage Submissions</h1>

        {/* Guard failure modal */}
        {guardFailed && (
          <Modal
            title="Sign-in required"
            message={statusMsg}
            onConfirm={() => navigate("/", { replace: true })}
          />
        )}

        {loading ? (
          <p>Validating author credentials…</p>
        ) : isReady ? (
          <>
            <div className="rounded-xl border bg-white p-4 shadow-sm mb-6">
              <p className="mb-2">
                <span className="font-semibold">Wallet:</span>{" "}
                <span className="font-mono break-all">{wallet}</span>
              </p>
              <p>
                <span className="font-semibold">ORCID ID:</span>{" "}
                {db.orcid_id}
              </p>
            </div>

            <div className="flex flex-wrap justify-center gap-3 mt-6">
              <button
                onClick={() => {
  if (submissionsError) {
    alert("Unable to verify your submissions. Please try again later.");
    return;
  }

  const active = submissions.find(
    (s) => s.status !== "published"
  );

  if (active) {
    alert(
      `You already have an active submission: ${
        active.paper_original_name || `Submission ${active.id}`
      }.\n\nYou must complete or delete this submission before uploading another manuscript.`
    );
    return;
  }

  navigate("/author/submission-upload");
}}
                className="py-2 px-4 bg-blue-600 hover:bg-blue-700 text-white rounded-lg"
              >
                Upload Submission
              </button>
              <button
                onClick={() => navigate("/author/revision-upload")}
                className="px-4 py-2 rounded bg-blue-600 hover:bg-blue-700 text-white text-sm"
              >
                Upload Revision
              </button>
              <button
                onClick={() => navigate("/author/submission")}
                className="py-2 px-4 bg-green-600 hover:bg-green-700 text-white rounded-lg"
              >
                Return to Author Submission
              </button>
              <button
                onClick={() => navigate("/author-dashboard")}
                className="py-2 px-4 bg-blue-600 hover:bg-blue-700 text-white rounded-lg"
              >
                Back to Dashboard
              </button>
              <button
                onClick={() => navigate("/")}
                className="py-2 px-4 bg-gray-200 hover:bg-gray-300 text-gray-900 rounded-lg"
              >
                Main Menu
              </button>
            </div>

<div className="rounded-xl border bg-white p-4 shadow-sm mb-6"
     style={{ marginTop: "24px", marginBottom: "24px" }}>
  <h2 className="text-xl font-semibold mb-4">
    Publication and Settlement Status
  </h2>
  <ContractStatusList contracts={contractStatuses} compact />
</div>

{/* Author submissions */}
<div className="rounded-xl border bg-white p-4 shadow-sm mb-6">
  <h2 className="text-xl font-semibold mb-4">
    Your Submissions
  </h2>

  {submissionsError && (
    <p className="text-red-600 mb-3">{submissionsError}</p>
  )}

  {!submissionsError && submissions.length === 0 && (
    <p className="text-gray-600">
      No submissions found.
    </p>
  )}

  {submissions.length > 0 && (
    <div className="overflow-x-auto">
      <table
        className="w-full text-sm text-left"
        style={{
          width: "100%",
          borderCollapse: "collapse",
          textAlign: "left"
        }}
      >
        <thead className="border-b bg-gray-50">
          <tr>
            <th className="p-2" style={{
              padding: "8px 12px",
              textAlign: "left",
              borderBottom: "1px solid #9ca3af"
            }}>Manuscript</th>
            <th className="p-2" style={{
              padding: "8px 12px",
              textAlign: "left",
              borderBottom: "1px solid #9ca3af"
            }}>Status</th>
            <th className="p-2" style={{
              padding: "8px 12px",
              textAlign: "left",
              borderBottom: "1px solid #9ca3af"
            }}>Date</th>
            <th className="p-2" style={{
              padding: "8px 12px",
              textAlign: "left",
              borderBottom: "1px solid #9ca3af"
            }}>Actions</th>
          </tr>
        </thead>
        <tbody>
          {submissions.map((s) => (
            <tr key={s.id} className="border-b"
                style={{ borderBottom: "1px solid #e5e7eb" }}>
              <td className="p-2" style={{ padding: "6px 12px" }}>
                {s.paper_original_name || `Submission ${s.id}`}
              </td>
              <td className="p-2 capitalize"
                  style={{ padding: "6px 12px" }}>
                {s.status?.replaceAll("_", " ")}
              </td>
              <td className="p-2" style={{ padding: "6px 12px" }}>
                {s.status === "published" && s.published_at
                  ? s.published_at.slice(0, 10)
                  : s.created_at
                    ? new Date(s.created_at).toLocaleDateString()
                    : "—"}
              </td>
<td className="p-2" style={{ padding: "6px 12px" }}>
  {Boolean(Number(s.can_delete)) && (
<button
  type="button"
  onClick={() => setDeleteCandidate(s)}
  className="px-3 py-1 rounded bg-red-600 hover:bg-red-700 text-white"
>
  Delete
</button>
  )}
</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )}
</div>

          </>
        ) : null}

{deleteCandidate && (
  <div className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50 px-4">
    <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
      <h2 className="text-lg font-bold mb-3">
        Delete Submission?
      </h2>

      <p className="text-sm text-gray-700 mb-4">
        You are requesting deletion of:
      </p>

      <p className="font-semibold break-all mb-4">
        {deleteCandidate.paper_original_name ||
          `Submission ${deleteCandidate.id}`}
      </p>

      <p className="text-sm text-gray-700 mb-6">
        Deletion requires verification with your MetaMask wallet.
        The manuscript file will be preserved.
      </p>

      <div className="flex justify-end gap-3">
        <button
          type="button"
          onClick={() => { setDeleteCandidate(null); setDeleteVerified(false); }}
          className="px-4 py-2 rounded bg-gray-200 hover:bg-gray-300"
        >
          Cancel
        </button>
<button
  type="button"
  onClick={verifyDeletionWallet}
  disabled={deleteVerifying || deleteVerified}
  className="px-4 py-2 rounded bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50"
>
  {deleteVerifying
    ? "Verifying..."
    : deleteVerified
      ? "Wallet Verified"
      : "Verify with MetaMask"}
</button>

{deleteVerified && (
  <button
    type="button"
    onClick={executeDeletion}
    disabled={deleteVerifying}
    className="px-4 py-2 rounded bg-red-600 hover:bg-red-700 text-white disabled:opacity-50"
  >
    Delete Submission
  </button>
)}


      </div>
    </div>
  </div>
)}

        {/* Debug block */}
        {DEBUG && (
          <div className="mt-8 w-full max-w-3xl text-left">
            <h2 className="text-lg font-semibold mb-2">Debug</h2>
            <div className="rounded-md border bg-white p-3 overflow-auto">
              <pre className="text-xs leading-5 whitespace-pre-wrap break-words">
                {JSON.stringify(
                  {
                    apiBaseAtRuntime: API_BASE,
                    loading,
                    wallet,
                    orcidLocal,
                    db,
                    statusMsg,
                  },
                  null,
                  2
                )}
              </pre>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/* ---------- Modal ---------- */
function Modal({ title, message, onConfirm }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50 px-4">
      <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
        <h2 className="text-lg font-bold mb-3">{title}</h2>
        <p className="text-sm text-gray-700 mb-6">{message}</p>
        <div className="flex justify-end">
          <button
            onClick={onConfirm}
            className="py-2 px-4 bg-blue-600 hover:bg-blue-700 text-white rounded-lg"
          >
            Return to Main Menu
          </button>
        </div>
      </div>
    </div>
  );
}
