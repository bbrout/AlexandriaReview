// src/pages/library/journal/JournalDashboardPage.jsx
import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';

const API = import.meta.env.VITE_API_BASE;

export default function JournalDashboardPage() {
  const nav = useNavigate();
  const [err, setErr] = useState('');

  // Guard: must be signed in and have a library session
  useEffect(() => {
    (async () => {
      try {
        const r = await fetch(`${API}/api/debug/session`, { credentials: 'include' });
        const s = await r.json();
        if (!s?.accountId || !s?.libraryId) {
          nav('/library/login', { replace: true });
        }
      } catch {
        setErr('Could not verify session.');
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="min-h-screen flex flex-col items-center bg-sky-50 p-8">
      <div className="w-full max-w-md space-y-6">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-semibold">Journal Dashboard</h1>
          <button
            onClick={() => nav('/library-dashboard')}
            className="px-3 py-2 border rounded-lg"
          >
            Library Portal
          </button>
        </div>

        {err && <p className="text-sm text-red-600">{err}</p>}

        <div className="p-4 border rounded-xl bg-white space-y-3">
          <button
            onClick={() => nav('/library/journal/register')}
            className="w-full py-3 px-6 bg-black hover:bg-gray-900 text-white rounded-lg text-lg shadow"
          >
            Add a Journal
          </button>

          <button
            onClick={() => nav('/library/journal/manage')}
            className="w-full py-3 px-6 bg-white hover:bg-gray-50 border rounded-lg text-lg shadow"
          >
            Modify a Journal
          </button>

          <button
            onClick={() => nav('/library/journal/reviewers')}
            className="w-full py-3 px-6 bg-white hover:bg-gray-50 border rounded-lg text-lg shadow"
          >
            Manage Reviewers
          </button>

          <button
            onClick={() => nav('/')}
            className="w-full py-3 px-6 bg-white hover:bg-gray-50 border rounded-lg text-lg shadow"
          >
            Return to Main Page
          </button>
        </div>
      </div>
    </div>
  );
}
