
import {
    ensureWalletIdentity,
    getAuthenticatedContractStatus
} from "@/lib/wallet-auth";
import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, apiJson, API_BASE } from "@/lib/api";

export default function AuthorRevisionUploadPage() {
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [wallet, setWallet] = useState("");
  const [revisions, setRevisions] = useState([]);
  const [selectedContractId, setSelectedContractId] = useState("");
  const [paperFile, setPaperFile] = useState(null);
  const [abstractFile, setAbstractFile] = useState(null);
  const [saving, setSaving] = useState(false);
  const uploadInProgress = React.useRef(false);
  const [uploadUncertain, setUploadUncertain] = useState(false);
  const [err, setErr] = useState("");
  const [okMsg, setOkMsg] = useState("");

  const DEBUG = import.meta.env.VITE_DEBUG_UI === "1" || import.meta.env.DEV;
  const [trace, setTrace] = useState({
    apiBaseAtRuntime: API_BASE || "(empty)",
    revisionsResponse: null,
    revisionsRows: null,
    wallet: null,
    orcidLocal: null,
    dbAuthor: null,
  });
  const [statusMsg, setStatusMsg] = useState("Initializing…");
  const [orcidLocal, setOrcidLocal] = useState(null);
  const [db, setDb] = useState({
    fetched: false,
    found: null,
    orcid_id: null,
  });

const checkAuthor = async (w) => {
  const resp = await api(`/api/check-author/${w}`);
  const json = await resp.json();

  if (!resp.ok) {
    throw new Error(`check-author failed: ${resp.status}`);
  }

  return {
    exists: !!json?.exists,
    orcid_id: json?.orcidId || json?.orcid_id || null,
  };
};

useEffect(() => {
  async function load() {
    try {
      const w = (sessionStorage.getItem("wallet") || "").trim();
      const ol = localStorage.getItem("orcid_id") || null;

      setTrace((t) => ({
        ...t,
        wallet: w,
        orcidLocal: ol,
      }));

      if (!w || !ol) {
        setStatusMsg("You must connect your wallet and ORCID iD before proceeding.");
        setLoading(false);
        navigate("/", { replace: true });
        return;
      }

      setWallet(w);
      setOrcidLocal(ol);

      await ensureWalletIdentity("author", w);

      const data = await checkAuthor(w);

      setTrace((t) => ({
        ...t,
        dbAuthor: data,
      }));

      if (!data?.exists || !data?.orcid_id) {
        setStatusMsg("Author record not found or ORCID not linked.");
        setLoading(false);
        navigate("/", { replace: true });
        return;
      }

      if (ol && data.orcid_id && ol !== data.orcid_id) {
        setStatusMsg("ORCID mismatch detected.");
        setLoading(false);
        navigate("/", { replace: true });
        return;
      }

      setDb({
        fetched: true,
        found: true,
        orcid_id: data.orcid_id,
      });

      const { ok, json, status } = await apiJson(
        `/api/author/submissions/revisions/pending?wallet=${encodeURIComponent(w)}`
      );

      setTrace((t) => ({
        ...t,
        revisionsResponse: { ok, status, json },
      }));

      if (!ok || !json?.ok) {
        setErr(json?.error || `Failed to load revisions. Status ${status}`);
        return;
      }

      const rows = Array.isArray(json?.revisions) ? json.revisions : [];

      setTrace((t) => ({
        ...t,
        revisionsRows: rows,
      }));

      setRevisions(rows);

      if (rows.length === 1) {
        setSelectedContractId(String(rows[0].contract_id));
      }
    } catch (e) {
      console.error("AuthorRevisionUploadPage load error:", e);
      setErr("Unable to load pending revision requests.");
    } finally {
      setLoading(false);
    }
  }

  load();
}, [navigate]);

  const submitRevision = async () => {
    if (uploadInProgress.current || uploadUncertain) return;
    setErr("");
    setOkMsg("");

    if (!selectedContractId) {
      setErr("Please select a contract.");
      return;
    }

    if (!paperFile && !abstractFile) {
      setErr("Upload a revised submission PDF and/or revised abstract PDF.");
      return;
    }

    try {
      uploadInProgress.current = true;
      setSaving(true);

      try {
        await ensureWalletIdentity("author", wallet);
      } catch (error) {
        setErr(error?.message || "Wallet authentication failed.");
        return;
      }

      const form = new FormData();
      form.append("wallet", wallet);
      form.append("contract_id", selectedContractId);

      if (paperFile) form.append("paper", paperFile);
      if (abstractFile) form.append("abstract", abstractFile);

      const resp = await api("/api/author/submissions/revisions/upload", {
        method: "POST",
        body: form,
      });

      const json = await resp.json().catch(() => ({}));

      if (!resp.ok || !json?.ok) {
        if (resp.status >= 500 || resp.ok) {
          setUploadUncertain(true);
          setErr(
            "The upload outcome could not be confirmed. " +
            "Return to Manage Submissions and check its status before retrying."
          );
        } else {
          setErr(json?.error || `Revision upload failed. Status ${resp.status}`);
        }
        return;
      }

      setOkMsg(`Revision ${json.revision_number} uploaded successfully.`);
      const remaining = revisions.filter(
        r => String(r.contract_id) !== String(selectedContractId)
      );
      setRevisions(remaining);
      setSelectedContractId(
        remaining.length === 1 ? String(remaining[0].contract_id) : ""
      );
      setPaperFile(null);
      setAbstractFile(null);
    } catch (e) {
      console.error("revision upload error:", e);
      setUploadUncertain(true);
      setErr(
        "The server response was interrupted. Check the submission status before retrying."
      );
    } finally {
      uploadInProgress.current = false;
      setSaving(false);
    }
  };

  return (
    <main className="min-h-screen bg-gray-50 text-gray-900 px-4 py-10">
      <div className="max-w-4xl mx-auto">
        <h1 className="text-3xl font-bold mb-4">Upload Revision</h1>

        <div className="flex flex-wrap gap-3 mb-6">
          <button
            onClick={() => navigate("/author-dashboard")}
            className="px-4 py-2 rounded bg-gray-300 hover:bg-gray-400 text-sm"
          >
            Back to Author Dashboard
          </button>

          <button
            onClick={() => navigate("/author/manage-submissions")}
            className="px-4 py-2 rounded bg-gray-300 hover:bg-gray-400 text-sm"
          >
            Back to Manage Submissions
          </button>
        </div>

        {err && (
          <div role="alert" className="mb-4 rounded border border-red-400 bg-red-100 p-3">
            {err}
          </div>
        )}

        {okMsg && (
          <div role="status" className="mb-4 rounded border border-green-400 bg-green-100 p-3">
            {okMsg}
          </div>
        )}

        {loading ? (
          <p>Loading pending revision requests...</p>
        ) : revisions.length === 0 ? (
          <div className="rounded-xl border bg-white p-6 shadow-sm">
            <p>No pending revision request was found.</p>
          </div>
        ) : (
          <>
            <div className="rounded-xl border bg-white p-6 shadow-sm mb-6">
              <h2 className="text-lg font-semibold mb-4">Pending Revision Request</h2>

              {revisions.length > 1 && (
                <div className="mb-4">
                  <label className="block text-sm font-medium mb-1">Contract</label>
                  <select
                    disabled={saving || uploadUncertain}
                    value={selectedContractId}
                    onChange={(e) => {
                      setSelectedContractId(e.target.value);
                      setPaperFile(null);
                      setAbstractFile(null);
                    }}
                    className="w-full border rounded p-2 text-sm bg-white"
                  >
                    <option value="">— Select contract —</option>
                    {revisions.map((r) => (
                      <option key={r.contract_id} value={r.contract_id}>
                        Contract #{r.contract_id} — Revision {r.revision_number}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {revisions
                .filter(
                  (r) =>
                    !selectedContractId ||
                    String(r.contract_id) === String(selectedContractId)
                )
                .map((r) => (
                  <div key={r.contract_id}>
                    <p>
                      <strong>Contract:</strong> #{r.contract_id}
                    </p>
                    <p>
                      <strong>Submission:</strong> {r.paper_original_name || "N/A"}
                    </p>
                    <p>
                      <strong>Revision:</strong> {r.revision_number}
                    </p>
                    <p>
                      <strong>Requested:</strong>{" "}
                      {r.requested_at
                        ? new Date(r.requested_at).toLocaleString()
                        : "N/A"}
                    </p>

                    <div className="mt-4 p-3 border rounded bg-gray-50 whitespace-pre-wrap">
                      {r.revision_message || "No reviewer instructions provided."}
                    </div>
                  </div>
                ))}
            </div>

            <div className="rounded-xl border bg-white p-6 shadow-sm mb-6">
              <h2 className="text-lg font-semibold mb-4">Upload Revised Files</h2>

              <p className="text-sm text-gray-700 mb-4">
                Upload a revised anonymous submission PDF, a revised abstract PDF,
                or both. Uploaded files overwrite the current working files.
              </p>

              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium mb-1">
                    Revised Submission PDF
                  </label>
                  <input
                    type="file"
                    accept="application/pdf"
                    disabled={saving || uploadUncertain}
                    key={`paper-${selectedContractId}`}
                    onChange={(e) => setPaperFile(e.target.files?.[0] || null)}
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium mb-1">
                    Revised Abstract PDF
                  </label>
                  <input
                    type="file"
                    accept="application/pdf"
                    disabled={saving || uploadUncertain}
                    key={`abstract-${selectedContractId}`}
                    onChange={(e) => setAbstractFile(e.target.files?.[0] || null)}
                  />
                </div>
              </div>

              <button
                onClick={submitRevision}
                disabled={
                  saving || uploadUncertain || !selectedContractId ||
                  (!paperFile && !abstractFile)
                }
                className="mt-6 px-4 py-2 rounded bg-blue-600 hover:bg-blue-700 text-white text-sm disabled:opacity-50"
              >
                {saving ? "Uploading..." : "Upload Revision"}
              </button>
            </div>
          </>
        )}
{DEBUG && (
  <div className="mt-8 rounded-xl border border-red-300 bg-red-50 p-4">
    <h3 className="font-bold mb-2">
      DEBUG INFORMATION
    </h3>

    <pre className="text-xs overflow-auto whitespace-pre-wrap">
      {JSON.stringify(trace, null, 2)}
    </pre>
  </div>
)}
      </div>
    </main>
  );
}
