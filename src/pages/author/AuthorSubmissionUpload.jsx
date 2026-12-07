import { useRef as useUploadRef } from "react";
// src/pages/author/AuthorSubmissionUpload.jsx
import React, { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, apiJson, API_BASE } from "@/lib/api";

export default function AuthorSubmissionUpload() {
  const navigate = useNavigate();
  const DEBUG = import.meta.env.VITE_DEBUG_UI === "1" || import.meta.env.DEV;

  // ----------------------------
  // Standard Author Guard
  // ----------------------------
  const [loading, setLoading] = useState(true);
  const [statusMsg, setStatusMsg] = useState("Initializing…");
  const [wallet, setWallet] = useState(null);
  const [orcidLocal, setOrcidLocal] = useState(null);
  const [db, setDb] = useState({ fetched: false, found: null, orcid_id: null });
  const [guardFailed, setGuardFailed] = useState(false);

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

        const data = await checkAuthor(w);
        if (!data?.exists || !data?.orcid_id) {
          fatal("Author record not found or ORCID not linked.");
          return;
        }

        localStorage.setItem("orcid_id", data.orcid_id);
        if (ol && data.orcid_id && ol !== data.orcid_id) {
          fatal("ORCID mismatch detected between local and database.");
          return;
        }

        if (!cancelled) {
          setDb({ fetched: true, found: true, orcid_id: data.orcid_id });
          setLoading(false);
        }
      } catch {
        fatal("Network or server error while validating author session.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const isReady = useMemo(
    () => !loading && wallet && db?.found === true && (db?.orcid_id || orcidLocal),
    [loading, wallet, db, orcidLocal]
  );

  // ----------------------------
  // Dewey pickers
  // ----------------------------
  const [deweyClasses, setDeweyClasses] = useState([]);
  const [deweyDivisions, setDeweyDivisions] = useState([]);
  const [deweySections, setDeweySections] = useState([]);

  const [classCode, setClassCode] = useState("");
  const [divisionCode, setDivisionCode] = useState("");
  const [sectionCode, setSectionCode] = useState("");

  const [deweyError, setDeweyError] = useState("");

  useEffect(() => {
    if (!isReady) return;
    let cancelled = false;
    (async () => {
      try {
        const { ok, json, status } = await apiJson("/api/dewey/classes");
        if (!ok) {
          if (!cancelled) setDeweyError(`Failed to load Dewey classes (status ${status ?? "?"})`);
          return;
        }
        if (!cancelled) setDeweyClasses(Array.isArray(json?.classes) ? json.classes : []);
      } catch (e) {
        if (!cancelled) setDeweyError(`Error loading Dewey classes: ${e?.message || String(e)}`);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isReady]);

  useEffect(() => {
    if (!isReady) return;

    if (!classCode) {
      setDeweyDivisions([]);
      setDivisionCode("");
      setDeweySections([]);
      setSectionCode("");
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const { ok, json, status } = await apiJson(`/api/dewey/divisions/${classCode}`);
        if (!ok) {
          if (!cancelled) setDeweyError(`Failed to load divisions (status ${status ?? "?"})`);
          setDeweyDivisions([]);
          return;
        }
        if (!cancelled) {
          setDeweyDivisions(Array.isArray(json?.divisions) ? json.divisions : []);
          setDivisionCode("");
          setDeweySections([]);
          setSectionCode("");
        }
      } catch (e) {
        if (!cancelled) setDeweyError(`Error loading divisions: ${e?.message || String(e)}`);
        setDeweyDivisions([]);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [classCode, isReady]);

  useEffect(() => {
    if (!isReady) return;

    if (!divisionCode) {
      setDeweySections([]);
      setSectionCode("");
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const { ok, json, status } = await apiJson(`/api/dewey/sections/${divisionCode}`);
        if (!ok) {
          if (!cancelled) setDeweyError(`Failed to load sections (status ${status ?? "?"})`);
          setDeweySections([]);
          return;
        }
        if (!cancelled) {
          setDeweySections(Array.isArray(json?.sections) ? json.sections : []);
          setSectionCode("");
        }
      } catch (e) {
        if (!cancelled) setDeweyError(`Error loading sections: ${e?.message || String(e)}`);
        setDeweySections([]);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [divisionCode, isReady]);

  // ----------------------------
  // Upload form
  // ----------------------------
  const [paperFile, setPaperFile] = useState(null);
  const [abstractFile, setAbstractFile] = useState(null);
  const [title, setTitle] = useState("");
  const [authorNames, setAuthorNames] = useState("");

  const [saving, setSaving] = useState(false);
  const uploadInProgress = useUploadRef(false);
  const uploadBlocked = useUploadRef(false);
  const [uploadLocked, setUploadLocked] = useState(false);
  const [fieldError, setFieldError] = useState("");
  const [okMsg, setOkMsg] = useState("");

  const uploadSubmission = async () => {
    if (uploadInProgress.current || uploadBlocked.current) {
      return;
    }
    setFieldError("");
    setOkMsg("");

    if (!classCode || !divisionCode) {
      setFieldError("Please choose a Dewey class and division.");
      return;
    }
    if (!paperFile || !abstractFile) {
      setFieldError("Paper PDF and Abstract PDF are required.");
      return;
    }
    if (!title.trim() || !authorNames.trim()) {
      setFieldError("Title and author names/affiliations are required.");
      return;
    }

    uploadInProgress.current = true;
    setSaving(true);

    try {
      const form = new FormData();
      form.append("wallet", wallet);
      form.append("orcid_id", db.orcid_id);
      form.append("class_code", classCode);
      form.append("division_code", divisionCode);
      form.append("section_code", sectionCode || "");

      form.append("paper", paperFile);
      form.append("abstract", abstractFile);
      form.append("title", title.trim());
      form.append("author_names", authorNames.trim());

      const resp = await api("/api/author/submissions/upload", {
        method: "POST",
        body: form,
      });

      const json = await resp.json().catch(() => null);

      if (
        resp.status >= 500 ||
        resp.status === 408 ||
        json?.error === "submission_commit_outcome_unknown" ||
        (resp.ok && (
          json?.ok !== true ||
          !/^[1-9][0-9]*$/.test(String(json?.submission_id))
        ))
      ) {
        uploadBlocked.current = true;
        setUploadLocked(true);

        setFieldError(
          "The upload outcome could not be confirmed. " +
          "Open Manage Submissions and check whether your paper " +
          "was stored before attempting another upload."
        );

        return;
      }

      if (!resp.ok) {
        setFieldError(
          `Upload failed (status ${resp.status}). ${json?.error || ""}`
        );

        return;
      }

      uploadBlocked.current = true;
      setUploadLocked(true);

      setOkMsg(
        "Upload complete. Your submission is now stored. " +
        `Submission reference: ${json.submission_id}.`
      );

    } catch (e) {
      uploadBlocked.current = true;
      setUploadLocked(true);

      setFieldError(
        "The upload outcome could not be confirmed. " +
        "Check Manage Submissions before retrying. " +
        (e?.message || "")
      );

    } finally {
      uploadInProgress.current = false;
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-gray-50 text-gray-900 px-4 py-10">
      <div className="max-w-4xl mx-auto">
        <h1 className="text-3xl font-bold mb-2">Upload Submission</h1>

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
              <p className="mb-1">
                <span className="font-semibold">Wallet:</span>{" "}
                <span className="font-mono break-all">{wallet}</span>
              </p>
              <p>
                <span className="font-semibold">ORCID ID:</span> {db.orcid_id}
              </p>
            </div>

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

            <div className="rounded-xl border bg-white p-6 shadow-sm mb-6">
              <h2 className="text-lg font-semibold mb-4">Title and Authors</h2>

              <p className="text-sm text-gray-700 mb-4">
                Do not include author names, affiliations, ORCID IDs, email addresses,
                acknowledgements, or other identity markers in the submission or abstract.
                Do not include the abstract inside the submission PDF. Keep title, author
                information, abstract, and anonymous submission separate.
              </p>

              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium mb-1">Title *</label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="w-full border rounded p-2 text-sm"
                    placeholder="Enter submission title"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium mb-1">
                    Author names and affiliations *
                  </label>
                  <textarea
                    value={authorNames}
                    onChange={(e) => setAuthorNames(e.target.value)}
                    rows={6}
                    className="w-full border rounded p-2 text-sm"
                    placeholder={"Example:\nBruce Rout — Independent Researcher\nJane Doe — University X"}
                  />
                </div>
              </div>
            </div>

            <div className="rounded-xl border bg-white p-6 shadow-sm mb-6">
              <h2 className="text-lg font-semibold mb-4">Submission Category</h2>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-sm font-medium mb-1">Main Class</label>
                  <select
                    value={classCode}
                    onChange={(e) => setClassCode(e.target.value)}
                    className="w-full border rounded p-2 text-sm bg-white"
                  >
                    <option value="">— Select a class —</option>
                    {deweyClasses.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.code} — {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-sm font-medium mb-1">Division</label>
                  <select
                    value={divisionCode}
                    onChange={(e) => setDivisionCode(e.target.value)}
                    className="w-full border rounded p-2 text-sm bg-white"
                    disabled={!classCode}
                  >
                    <option value="">— Select a division —</option>
                    {deweyDivisions.map((d) => (
                      <option key={d.code} value={d.code}>
                        {d.code} — {d.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-sm font-medium mb-1">Section (optional)</label>
                  <select
                    value={sectionCode}
                    onChange={(e) => setSectionCode(e.target.value)}
                    className="w-full border rounded p-2 text-sm bg-white"
                    disabled={!divisionCode}
                  >
                    <option value="">— Any section —</option>
                    {deweySections.map((s) => (
                      <option key={s.code} value={s.code}>
                        {s.code} — {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {deweyError && <div className="text-xs text-red-600 mt-3">{deweyError}</div>}
            </div>

            <div className="rounded-xl border bg-white p-6 shadow-sm mb-6">
              <h2 className="text-lg font-semibold mb-4">Files</h2>

              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium mb-1">Paper (PDF) *</label>
                  <input
                    type="file"
                    accept="application/pdf"
                    onChange={(e) => setPaperFile(e.target.files?.[0] || null)}
                  />
                </div>

            <div>
              <label className="block text-sm font-medium mb-1">Abstract (PDF) *</label>
              <input
                type="file"
                accept="application/pdf"
                onChange={(e) => setAbstractFile(e.target.files?.[0] || null)}
              />
            </div>

            </div>

            {fieldError && (
                <div className="bg-red-100 border border-red-400 text-red-700 text-sm p-2 rounded mt-4">
                  {fieldError}
                </div>
              )}
              {okMsg && (
                <div className="bg-emerald-100 border border-emerald-400 text-emerald-800 text-sm p-2 rounded mt-4">
                  {okMsg}
                </div>
              )}

              <div className="flex flex-wrap gap-3 mt-6">
                <button
                  onClick={uploadSubmission}
                  disabled={saving || uploadLocked}
                  className="px-4 py-2 rounded bg-blue-600 hover:bg-blue-700 text-white text-sm disabled:opacity-50"
                >
                  {saving ? "Uploading…" : "Upload"}
                </button>

                <button
                  onClick={() => navigate("/author/manage-submissions")}
                  className="px-4 py-2 rounded bg-gray-300 hover:bg-gray-400 text-sm"
                >
                  Back to Manage Submissions
                </button>
              </div>
            </div>

            {DEBUG && (
              <pre className="mt-6 p-3 bg-gray-50 border text-xs text-gray-600 overflow-auto">
                {JSON.stringify(
                  {
                    apiBaseAtRuntime: API_BASE,
                    wallet,
                    orcid: db.orcid_id,
                    classCode,
                    divisionCode,
                    sectionCode,
                    paper: paperFile?.name || null,
                    abstract: abstractFile?.name || null,
                  },
                  null,
                  2
                )}
              </pre>
            )}
          </>
        ) : null}
      </div>
    </div>
  );
}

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
