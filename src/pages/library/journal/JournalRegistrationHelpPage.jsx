// src/pages/library/journal/JournalRegistrationHelpPage.jsx
import React from 'react';
import { useNavigate } from 'react-router-dom';

export default function JournalRegistrationHelpPage() {
  const nav = useNavigate();
  return (
    <div className="min-h-screen flex flex-col items-center bg-sky-50 p-8">
      <div className="w-full max-w-3xl space-y-6">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-semibold">Journal Registration — Help</h1>
          <button onClick={() => nav('/library/journal/register')} className="px-3 py-2 border rounded-lg">
            Back to Registration
          </button>
        </div>

        <div className="p-4 border rounded-xl bg-white space-y-4">
          <section>
            <h2 className="font-semibold mb-2">What you’ll need</h2>
            <ul className="list-disc pl-6 space-y-1 text-gray-700">
              <li><strong>OJS Base URL (context)</strong> — e.g. <span className="font-mono">https://ojs.example.edu/index.php/journal</span></li>
              <li><strong>OJS Version (reported)</strong> — 3.4.x or 3.3.x</li>
              <li><strong>API Token/Key</strong> — from a service account with permission to upload files, create galleys, and publish</li>
              <li><strong>Sections</strong> — IDs for “Articles” (acceptable) and “Unacceptable”</li>
              <li><strong>Publish Mode</strong> — Continuous or Issue; if Issue, a default Issue ID</li>
            </ul>
          </section>

          <section>
            <h2 className="font-semibold mb-2">Verify vs Save</h2>
            <p className="text-gray-700">
              <strong>Verify</strong> checks the connection, detects the auth method, and fetches Sections/Issues.  
              <strong>Save</strong> stores the settings to this journal so automation can publish articles.
            </p>
          </section>

          <section>
            <h2 className="font-semibold mb-2">Troubleshooting</h2>
            <ul className="list-disc pl-6 space-y-1 text-gray-700">
              <li><em>401/403:</em> wrong token, wrong auth method, or insufficient permissions.</li>
              <li><em>404:</em> base URL missing the journal context (must include <span className="font-mono">/index.php/&lt;journal&gt;</span>).</li>
              <li><em>Timeout:</em> increase Timeout (ms) or check the OJS server/firewall.</li>
              <li>Ask the OJS admin for Section and Issue IDs if you’re unsure.</li>
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}
