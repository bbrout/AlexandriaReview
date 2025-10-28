// src/pages/library/journal/ManageJournalsPage.jsx
import React from 'react';
import { useNavigate } from 'react-router-dom';

export default function ManageJournalsPage() {
  const navigate = useNavigate();

  return (
    <div className="min-h-screen flex flex-col items-center bg-sky-50 p-8">
      <div className="w-full max-w-2xl space-y-6">
        <h1 className="text-2xl font-semibold">Manage Journals</h1>

        <div className="p-4 border rounded-xl bg-white space-y-3 text-gray-800">
          <p>
            This page is a <strong>placeholder</strong> while the lower-level database (submissions, reviewers, etc.) is under development.
          </p>
          <ul className="list-disc ml-5 space-y-1">
            <li>Later: select a journal, then edit its metadata (including wallet) if no dependent data exists.</li>
            <li>For now: use the buttons below to register a new journal or go to the (placeholder) selection page.</li>
          </ul>
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          <button
            onClick={() => navigate('/library/journal/select')}
            className="w-full py-3 px-6 bg-sky-600 hover:bg-sky-700 text-white rounded-lg text-lg shadow"
          >
            Select Journal (placeholder)
          </button>

          <button
            onClick={() => navigate('/library/journal/register')}
            className="w-full py-3 px-6 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-lg shadow"
          >
            Add / Register Journal
          </button>
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          <button
            onClick={() => navigate('/library/journal/dashboard')}
            className="w-full py-3 px-6 bg-white hover:bg-gray-50 border rounded-lg text-lg shadow"
          >
            Journal Dashboard
          </button>
          <button
            onClick={() => navigate('/')}
            className="w-full py-3 px-6 bg-black hover:bg-gray-900 text-white rounded-lg text-lg shadow"
          >
            Return to Main Page
          </button>
        </div>

        <p className="text-sm text-gray-600">
          Note: No wallet connection is required on this page. Wallet attachment/editing will be enabled in a later phase.
        </p>
      </div>
    </div>
  );
}
