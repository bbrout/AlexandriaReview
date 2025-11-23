// src/pages/library/journal/SelectJournalsPage.jsx
import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

const API = import.meta.env.VITE_API_BASE;

export default function SelectJournalsPage() {
  const nav = useNavigate();
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [journals, setJournals] = useState([]);
  const [selectedId, setSelectedId] = useState(null);

  // Load journals for this library
  useEffect(() => {
    let cancelled = false;

    (async () => {
      setLoading(true);
      setErr("");
      try {
        const res = await fetch(`${API}/api/journals`, {
          credentials: "include",
        });
        const json = await res.json();
        if (!res.ok) {
          if (!cancelled) {
            setErr(json?.error || "Failed to load journals.");
            setJournals([]);
          }
          return;
        }
        if (!cancelled) {
          setJournals(Array.isArray(json?.journals) ? json.journals : []);
        }
      } catch (e) {
        if (!cancelled) {
          setErr(e?.message || "Network error loading journals.");
          setJournals([]);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const handleEditTerms = () => {
    if (!selectedId) return;

    const journal = journals.find((j) => j.id === selectedId);
    if (journal) {
      sessionStorage.setItem("selectedJournalId", String(journal.id));
      sessionStorage.setItem("selectedJournalName", journal.name);
    }

    nav(`/library/journal/terms/${selectedId}`);
  };

  const handleOpenJournalMarket = () => {
    if (!selectedId) return;

    const journal = journals.find((j) => j.id === selectedId);
    if (journal) {
      sessionStorage.setItem("selectedJournalId", String(journal.id));
      sessionStorage.setItem("selectedJournalName", journal.name);
    }

    nav("/library/journal/market"); // or whatever route you mounted JournalMarketPage on
  };

  return (
    <div className="min-h-screen flex flex-col items-center bg-sky-50 p-8">
      <div className="w-full max-w-2xl space-y-6">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-semibold">Select a Journal</h1>
          <button
            onClick={() => nav("/library/journal/manage")}
            className="px-3 py-2 border rounded-lg"
          >
            Back to Manage Journals
          </button>
        </div>

        {loading && (
          <div className="p-4 border rounded-xl bg-white text-sm text-gray-600">
            Loading journals…
          </div>
        )}

        {err && !loading && (
          <div className="p-4 border rounded-xl bg-red-100 text-sm text-red-700">
            {err}
          </div>
        )}

        {!loading && !err && journals.length === 0 && (
          <div className="p-4 border rounded-xl bg-white text-sm text-gray-700">
            <p className="mb-2">
              This library doesn&apos;t have any journals yet.
            </p>
            <p className="text-xs text-gray-500">
              Use <strong>“Add a Journal”</strong> on the Journal Dashboard to
              create one.
            </p>
            <div className="mt-4 flex gap-2">
              <button
                onClick={() => nav("/library/journal/dashboard")}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded text-sm"
              >
                Go to Journal Dashboard
              </button>
            </div>
          </div>
        )}

        {!loading && !err && journals.length > 0 && (
          <div className="p-4 border rounded-xl bg-white space-y-3">
            <p className="text-sm text-gray-700 mb-2">
              Choose one journal to edit its terms.
            </p>

            {/* Journal list with radio select */}
            <div className="space-y-3 mt-2">
              {journals.map((j) => (
                <label
                  key={j.id}
                  className="flex items-center justify-between p-3 border rounded-lg bg-gray-50 hover:bg-gray-100 cursor-pointer"
                >
                  <div className="flex items-center gap-3">
                    <input
                      type="radio"
                      name="journal"
                      value={j.id}
                      checked={selectedId === j.id}
                      onChange={() => setSelectedId(j.id)}
                      className="h-4 w-4"
                    />
                    <span className="text-sm">
                      <span className="font-medium">{j.name}</span>
                      <span className="text-gray-500"> : {j.slug}</span>
                    </span>
                  </div>
                </label>
              ))}
            </div>

            <div className="flex justify-between items-center pt-4">
              <button
                onClick={() => nav("/library/journal/manage")}
                className="px-4 py-2 bg-gray-200 hover:bg-gray-300 rounded text-sm"
              >
                Back to Manage Journals
              </button>
              <button
                onClick={handleEditTerms}
                disabled={!selectedId}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-sm disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Edit / Add Terms
              </button>

              <button
                className="px-4 py-2 rounded bg-indigo-600 text-white text-sm disabled:opacity-50"
                disabled={!selectedId}
                onClick={handleOpenJournalMarket}
              >
                Open Journal Market
              </button>

            </div>
          </div>
        )}
      </div>
    </div>
  );
}
