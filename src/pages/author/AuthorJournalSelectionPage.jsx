// src/pages/author/AuthorManageMarketPage.jsx
import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "@/lib/api";

export default function AuthorManageMarketPage() {
  const navigate = useNavigate();

  const [phase, setPhase] = useState("checking");
  const [errorMsg, setErrorMsg] = useState("");

  const [wallet, setWallet] = useState("");
  const [author, setAuthor] = useState(null);
  const [submission, setSubmission] = useState(null);
  const [eligibleJournals, setEligibleJournals] = useState([]);
  const [selection, setSelection] = useState(null);

  const [search, setSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState([]);
  const [statusMsg, setStatusMsg] = useState("");
  const [saving, setSaving] = useState(false);

  async function loadEligible(w, q = "") {
    const url =
      `/api/author/market/eligible-journals?wallet=${encodeURIComponent(w)}` +
      (q ? `&search=${encodeURIComponent(q)}` : "");

    const resp = await api(url);
    const json = await resp.json();

    if (!resp.ok || !json.ok) {
      throw new Error(json.error || "Failed to load eligible journals.");
    }

    setSubmission(json.submission);
    setEligibleJournals(json.journals || []);
  }

  async function loadSelection(w) {
    const resp = await api(
      `/api/author/market/journal-selection?wallet=${encodeURIComponent(w)}`
    );
    const json = await resp.json();

    if (!resp.ok || !json.ok) {
      throw new Error(json.error || "Failed to load journal selection.");
    }

    setAuthor(json.author);
    setSubmission(json.submission);
    setSelection(json.selection || null);

    const ids = [
      json.selection?.journal_id1,
      json.selection?.journal_id2,
      json.selection?.journal_id3,
    ].filter(Boolean);

    setSelectedIds(ids);
  }

  useEffect(() => {
    (async () => {
      try {
        const w = (sessionStorage.getItem("wallet") || "").trim().toLowerCase();

        if (!w) {
          setErrorMsg("No wallet connected. Please sign in as an author first.");
          setPhase("error");
          return;
        }

        setWallet(w);

        const checkResp = await api(`/api/check-author/${w}`);
        const checkJson = await checkResp.json();

        if (!checkResp.ok || !checkJson?.exists || !(checkJson.orcidId || checkJson.orcid_id)) {
          setErrorMsg("Author record not found or ORCID not linked.");
          setPhase("error");
          return;
        }

        await loadSelection(w);
        await loadEligible(w);

        setPhase("ready");
      } catch (err) {
        console.error(err);
        setErrorMsg("Could not load author market page.");
        setPhase("error");
      }
    })();
  }, []);

  function toggleJournal(id) {
    setStatusMsg("");

    setSelectedIds((prev) => {
      if (prev.includes(id)) {
        return prev.filter((x) => x !== id);
      }

      if (prev.length >= 3) {
        setStatusMsg("You may select a maximum of three journals.");
        return prev;
      }

      return [...prev, id];
    });
  }

  async function saveSelection() {
    try {
      setSaving(true);
      setStatusMsg("");

      if (selectedIds.length < 1) {
        setStatusMsg("Please select at least one journal.");
        return;
      }

      const resp = await api("/api/author/market/journal-selection", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          wallet,
          journal_id1: selectedIds[0] || null,
          journal_id2: selectedIds[1] || null,
          journal_id3: selectedIds[2] || null,
        }),
      });

      const json = await resp.json();

      if (!resp.ok || !json.ok) {
        throw new Error(json.error || "Failed to save selection.");
      }

      await loadSelection(wallet);
      setStatusMsg("Journal selection saved.");
    } catch (err) {
      console.error(err);
      setStatusMsg(err.message || "Could not save journal selection.");
    } finally {
      setSaving(false);
    }
  }

  async function runSearch() {
    try {
      setStatusMsg("");
      await loadEligible(wallet, search);
    } catch (err) {
      console.error(err);
      setStatusMsg("Search failed.");
    }
  }

  if (phase === "checking") {
    return <div className="p-6">Checking author market access…</div>;
  }

  if (phase === "error") {
    return (
      <div className="p-6 text-red-700">
        <p className="mb-4">{errorMsg}</p>
        <button
          onClick={() => navigate("/")}
          className="py-2 px-4 bg-red-600 text-white rounded-lg"
        >
          Return to Main Menu
        </button>
      </div>
    );
  }

  return (
    <div className="p-6 max-w-5xl">
      <h1 className="text-2xl font-bold mb-4">Manage Author Market</h1>

      <div className="rounded-xl border bg-white p-4 shadow-sm mb-6">
        <p>
          <strong>Wallet:</strong>{" "}
          <span className="font-mono break-all">{wallet}</span>
        </p>
        <p>
          <strong>Author ID:</strong> {author?.id || "—"}
        </p>
        <p>
          <strong>Submission:</strong>{" "}
          {submission
            ? `${submission.class_code} / ${submission.division_code} / ${submission.section_code || "all sections"}`
            : "—"}
        </p>
        <p>
          <strong>Status:</strong> {submission?.status || "—"}
        </p>
      </div>

      {selection && (
        <div className="rounded-xl border bg-green-50 p-4 shadow-sm mb-6">
          <h2 className="text-lg font-semibold mb-2">Saved Journal Selection</h2>
          <ul className="list-disc ml-6">
            {selection.journal_name1 && <li>{selection.journal_name1}</li>}
            {selection.journal_name2 && <li>{selection.journal_name2}</li>}
            {selection.journal_name3 && <li>{selection.journal_name3}</li>}
          </ul>
        </div>
      )}

      <div className="rounded-xl border bg-white p-4 shadow-sm mb-6">
        <h2 className="text-lg font-semibold mb-3">Find Eligible Journals</h2>

        <div className="flex gap-2 mb-4">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search journal name"
            className="border rounded p-2 flex-1"
          />
          <button
            onClick={runSearch}
            className="py-2 px-4 bg-blue-600 text-white rounded-lg"
          >
            Search
          </button>
          <button
            onClick={async () => {
              setSearch("");
              await loadEligible(wallet, "");
            }}
            className="py-2 px-4 bg-gray-200 rounded-lg"
          >
            Show All
          </button>
        </div>

        <p className="text-sm text-gray-600 mb-3">
          Select up to three journals.
        </p>

        {eligibleJournals.length === 0 ? (
          <p className="text-gray-500">No eligible journals found.</p>
        ) : (
          <div className="space-y-2">
            {eligibleJournals.map((j) => {
              const checked = selectedIds.includes(j.journal_id);

              return (
                <label
                  key={j.journal_id}
                  className="flex items-center justify-between border rounded p-3"
                >
                  <div>
                    <div className="font-semibold">{j.journal_name}</div>
                    <div className="text-sm text-gray-600">
                      Qualified reviewers: {j.reviewer_count}
                    </div>
                  </div>

                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleJournal(j.journal_id)}
                  />
                </label>
              );
            })}
          </div>
        )}
      </div>

      {statusMsg && (
        <div className="mb-4 rounded border bg-yellow-50 p-3 text-yellow-800">
          {statusMsg}
        </div>
      )}

      <div className="flex flex-wrap gap-3">
        <button
          onClick={saveSelection}
          disabled={saving}
          className="py-2 px-4 bg-green-600 text-white rounded-lg disabled:bg-gray-400"
        >
          {saving ? "Saving…" : "Save Journal Selection"}
        </button>

        <button
          onClick={() => navigate("/author-dashboard")}
          className="py-2 px-4 bg-gray-200 rounded-lg"
        >
          Return to Author Dashboard
        </button>
      </div>
    </div>
  );
}
