// src/pages/library/journal/SelectJournalsPage.jsx
import React from 'react';
import { useNavigate } from 'react-router-dom';

export default function SelectJournalsPage() {
  const navigate = useNavigate();

  return (
    <div className="min-h-screen flex flex-col items-center bg-sky-50 p-8">
      <div className="w-full max-w-2xl space-y-6">
        <h1 className="text-2xl font-semibold">Select a Journal</h1>

        <div className="p-4 border rounded-xl bg-white space-y-3 text-gray-800">
          <p>
            This page is a <strong>placeholder</strong>. In a future iteration, you’ll see a list of journals and be able to pick one
            to manage. For now, proceed to register a journal or return to Manage Journals.
          </p>
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          <button
            onClick={() => navigate('/library/journal/register')}
            className="w-full py-3 px-6 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-lg shadow"
          >
            Add / Register Journal
          </button>
          <button
            onClick={() => navigate('/library/journal/manage')}
            className="w-full py-3 px-6 bg-white hover:bg-gray-50 border rounded-lg text-lg shadow"
          >
            Back to Manage Journals
          </button>
        </div>
      </div>
    </div>
  );
}
