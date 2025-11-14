// src/pages/library/journal/ManageJournalsPage.jsx
import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

const API = import.meta.env.VITE_API_BASE;

export default function ManageJournalsPage() {
  const nav = useNavigate();
  const [err, setErr] = useState("");

  // Guard: verify library session
  useEffect(() => {
    (async () => {
      try {
        const r = await fetch(`${API}/api/debug/session`, {
          credentials: "include",
        });
        const s = await r.json();
        if (!s?.accountId || !s?.libraryId) {
          nav("/library/login", { replace: true });
        }
      } catch {
        setErr("Could not verify session.");
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="min-h-screen flex flex-col items-center bg-sky-50 p-8">
      <div className="w-full max-w-lg space-y-6">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-semibold">Manage Journals</h1>
          <button
            onClick={() => nav("/library/journal/dashboard")}
            className="px-3 py-2 border rounded-lg"
          >
            Journal Dashboard
          </button>
        </div>

        {err && <p className="text-sm text-red-600">{err}</p>}

        <div className="p-4 border rounded-xl bg-white space-y-3">
          <p className="text-sm text-gray-700">
            Choose a journal belonging to this library, then you can edit its
            settings and terms.
          </p>

          <button
            onClick={() => nav("/library/journal/select")}
            className="w-full py-3 px-6 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-lg shadow"
          >
            Select a Journal to Manage
          </button>

          <p className="text-xs text-gray-500 mt-2">
            To create a new journal, use <strong>&ldquo;Add a Journal&rdquo;</strong> on
            the Journal Dashboard.
          </p>
        </div>
      </div>
    </div>
  );
}
