// src/pages/library/journal/JournalRegistrationPage.jsx
import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

const API = import.meta.env.VITE_API_BASE;

// utils
const isEth = (w) => /^0x[0-9a-fA-F]{40}$/.test(String(w || '').trim());
const norm  = (w) => String(w || '').trim().toLowerCase();
const trimBase = (u) => String(u || '').trim().replace(/\/+$/,'');
const isUrlLike = (u) => /^https?:\/\//i.test(String(u||'').trim());

export default function JournalRegistrationPage() {
  const nav = useNavigate();

  // --- guard (fail-fast) ---
  const [checking, setChecking]     = useState(true);
  const [authorized, setAuthorized] = useState(false);
  useEffect(() => {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 6000);
    (async () => {
      try {
        const r = await fetch(`${API}/api/debug/session`, { credentials: 'include', signal: ac.signal });
        const s = await r.json();
        setAuthorized(!!s?.libraryId);
      } catch {
        setAuthorized(false);
      } finally {
        clearTimeout(timer);
        setChecking(false);
      }
    })();
    return () => { clearTimeout(timer); ac.abort(); };
  }, []);

  // --- form state (single page) ---
  const [name, setName]                 = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [wallet, setWallet]             = useState('');

  const [ojsBase, setOjsBase]           = useState('');
  const [ojsVersion, setOjsVersion]     = useState(''); // free text
  const [ojsAuth, setOjsAuth]           = useState('bearer'); // bearer | x-api-key | cookie
  const [ojsToken, setOjsToken]         = useState('');
  const [timeoutMs, setTimeoutMs]       = useState('15000');
  const [galleyLabel, setGalleyLabel]   = useState('PDF');
  const [contactOjsEmail, setContactOjsEmail] = useState('');
  const [ojsEnabled, setOjsEnabled] = useState(false);
  const [publishMode, setPublishMode]   = useState('continuous'); // continuous | issue
  const [publicationFrequencyDays, setPublicationFrequencyDays] = useState('0');
  const [sectionDefaultId, setSectionDefaultId] = useState('');
  const [sectionUnaccId, setSectionUnaccId]     = useState('');
  const [issueDefaultId, setIssueDefaultId]     = useState('');
  const [notes, setNotes]               = useState('');

  // verify data
  const [sections, setSections] = useState([]);
  const [issues, setIssues]     = useState([]);
  const [detectedAuth, setDetectedAuth] = useState(null);

  // ui flags
  const [err, setErr]           = useState('');
  const [ok, setOk]             = useState('');
  const [working, setWorking]   = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  // metamask
  const connectWallet = async () => {
    try {
      setErr('');
      if (!window.ethereum) {
        setErr('MetaMask not detected. Install MetaMask or enter an address manually.');
        return;
      }
      const accounts = await window.ethereum.request({ method: 'eth_requestAccounts' });
      const acct = Array.isArray(accounts) && accounts[0] ? accounts[0] : '';
      if (!acct) { setErr('No account returned.'); return; }
      setWallet(acct);
    } catch (e) {
      setErr(e?.message || 'Failed to connect wallet.');
    }
  };

  // verify OJS (without leaving the page)
  const runVerify = async (journalId, showErrors = true) => {
    setVerifying(true);
    try {
      const r = await fetch(`${API}/api/journals/${journalId}/ojs/verify`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ojs_base_url: trimBase(ojsBase),
          ojs_api_token: ojsToken.trim(),
          ojs_auth_method: ojsAuth,
          ojs_version_reported: ojsVersion.trim() || null,
          ojs_timeout_ms: Number(timeoutMs) || 15000,
        }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok || !data?.ok) {
        if (showErrors) setErr(data?.error || 'Verification failed.');
        return { ok: false, data };
      }
      setDetectedAuth(data.detectedAuthMethod || null);
      setSections(data.sections || []);
      setIssues(data.issues || []);
      return { ok: true, data };
    } catch (e) {
      if (showErrors) setErr(e?.message || 'Network error during verify.');
      return { ok: false };
    } finally {
      setVerifying(false);
    }
  };

  // SAVE everything in one go; rollback on failure
const onRegister = async (e) => {
  e.preventDefault();
  setErr('');
  setOk('');

  if (!name.trim()) return setErr('Journal name is required.');

  if (!contactEmail.trim()) {
    return setErr('A valid journal contact email is required.');
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail.trim())) {
    return setErr('Enter a valid journal contact email.');
  }

  if (!isEth(wallet)) {
    return setErr('Enter a valid Ethereum address (0x…40 hex).');
  }

  if (!ojsEnabled) {
    return setErr(
      'You must authorize OJS automation to register a journal with Alexandria Review.'
    );
  }

  if (!isUrlLike(ojsBase)) {
    return setErr('Enter a valid OJS Base URL starting with http/https.');
  }

  if (ojsAuth === 'cookie') {
    const okCookie = window.confirm(
      'Cookie authentication is not recommended for automated journal workflows. Bearer token authentication is preferred. Continue anyway?'
    );
    if (!okCookie) return;
  }

  if (!ojsToken.trim()) return setErr('API token/key is required.');
  if (!sectionDefaultId) return setErr('Select acceptable (default) Section.');
  if (!sectionUnaccId) return setErr('Select Unacceptable Section.');

  if (publishMode === 'issue' && !issueDefaultId) {
    return setErr('Select a Default Issue for Issue mode.');
  }

  if (
    publishMode === 'issue' &&
    (!publicationFrequencyDays || Number(publicationFrequencyDays) <= 0)
  ) {
    return setErr(
      'Issue mode journals must specify the number of days between publications.'
    );
  }

  try {
    setWorking(true);
    setOk('Submitting journal registration…');

    const r = await fetch(`${API}/api/journals/register-pending`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: name.trim(),
        contact_email: contactEmail.trim(),
        wallet_address: norm(wallet),

        ojs_base_url: trimBase(ojsBase),
        ojs_version_reported: ojsVersion.trim() || null,
        ojs_auth_method: ojsAuth,
        ojs_api_token: ojsToken.trim(),

        ojs_section_default_id: Number(sectionDefaultId),
        ojs_section_unacceptable_id: Number(sectionUnaccId),

        ojs_publish_mode: publishMode,
        publication_frequency_days:
          publishMode === 'continuous'
            ? 0
            : Number(publicationFrequencyDays),

        ojs_issue_default_id:
          publishMode === 'issue'
            ? Number(issueDefaultId)
            : null,

        ojs_galley_label_default: (galleyLabel.trim() || 'PDF').slice(0, 50),
        ojs_enabled: !!ojsEnabled,
        ojs_timeout_ms: Number(timeoutMs) || 15000,
        ojs_contact_email: contactOjsEmail.trim() || null,
        ojs_notes: notes.trim() || null,
      }),
    });

    const data = await r.json().catch(() => ({}));

    if (!r.ok || data?.error) {
      if (data?.error === 'journal_name_already_registered') {
        throw new Error('A journal with that name is already registered.');
      }

      if (data?.error === 'journal_name_pending_verification') {
        throw new Error(
          'A journal with that name is already pending email verification.'
        );
      }

      if (data?.error === 'valid_contact_email_required') {
        throw new Error('A valid journal contact email is required.');
      }

      throw new Error(data?.error || 'Journal registration failed.');
    }

    setOk(
      'Verification email sent. The journal will be registered after the contact email is verified.'
    );

    setName('');
    setContactEmail('');
    setWallet('');
    setOjsBase('');
    setOjsVersion('');
    setOjsAuth('bearer');
    setOjsToken('');
    setTimeoutMs('15000');
    setGalleyLabel('PDF');
    setContactOjsEmail('');
    setOjsEnabled(false);
    setPublishMode('continuous');
    setPublicationFrequencyDays('0');
    setSectionDefaultId('');
    setSectionUnaccId('');
    setIssueDefaultId('');
    setNotes('');
    setSections([]);
    setIssues([]);
    setDetectedAuth(null);
  } catch (e) {
    setErr(e?.message || 'Registration failed.');
  } finally {
    setWorking(false);
  }
};

  // Allow the user to manually “Verify & Load” sections/issues before submitting

const handleVerifyClick = async () => {
  setErr(''); setOk('');
  if (!isEth(wallet)) { setErr('A valid Ethereum wallet address is required to verify.'); return; }
  if (!isUrlLike(ojsBase))   { setErr('Enter a valid OJS Base URL starting with http/https.'); return; }
  if (!ojsToken.trim())      { setErr('API token/key is required.'); return; }

  try {
    setVerifying(true);
    setOk('');
    setOk('Verifying OJS connection… please wait a few seconds.');
    const r = await fetch(`${API}/api/journals/verify`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ojs_base_url: trimBase(ojsBase),
        ojs_api_token: ojsToken.trim(),
        ojs_auth_method: ojsAuth,
        ojs_version_reported: ojsVersion.trim() || null,
        ojs_timeout_ms: Number(timeoutMs) || 15000,
      }),
    });
    const data = await r.json().catch(() => ({}));

    if (!r.ok || !data?.ok) {
      setErr(data?.error || 'Verification failed.');
      setSections([]); setIssues([]); setDetectedAuth(null);
      return;
    }

    setOk('');
    setDetectedAuth(data.detectedAuthMethod || null);
    setSections(Array.isArray(data.sections) ? data.sections : []);
    if (!Array.isArray(data.sections) || !data.sections.length) {
      setErr('No sections found in your OJS journal. Please create at least one section in OJS, then click Verify again.');
    }
    setIssues(Array.isArray(data.issues) ? data.issues : []);
    setOk('OJS verified. Sections & issues loaded.');

    setOk('OJS verified. Sections & issues loaded.');
  } catch (e) {
    setErr(e?.message || 'Network error during verify.');
  } finally {
    setVerifying(false);
  }
};

  if (checking) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-sky-50 p-8">
        <div className="text-gray-600">Checking your session…</div>
      </div>
    );
  }

  if (!authorized) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-sky-50 p-8">
        <div className="max-w-md w-full p-6 bg-white border rounded-xl text-center space-y-4">
          <h1 className="text-xl font-semibold">Sign-in required</h1>
          <p className="text-gray-700">You must sign in to the Library portal before registering a journal.</p>
          <div className="flex gap-3 justify-center">
            <button onClick={() => nav('/')} className="px-4 py-2 border rounded-lg">Return to Main Page</button>
            <button onClick={() => nav('/library/login')} className="px-4 py-2 bg-black text-white rounded-lg">Go to Library Login</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col items-center bg-sky-50 p-8">
      <div className="w-full max-w-3xl space-y-6">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-semibold">Register a Journal</h1>
          <div className="flex gap-2">
            <button onClick={() => setHelpOpen(true)} className="px-3 py-2 border rounded-lg">Help</button>
            <button onClick={() => nav('/library/journal/dashboard')} className="px-3 py-2 border rounded-lg">Journal Dashboard</button>
          </div>
        </div>

        <form onSubmit={onRegister} className="p-4 border rounded-xl bg-white space-y-6">
          {/* BASIC */}
          <div className="grid sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-sm font-medium">Journal name</label>
              <input className="w-full border rounded-lg p-2" placeholder="Journal name here"
                value={name} onChange={(e)=>setName(e.target.value)} />
            </div>
            <div className="space-y-1">
              <label className="text-sm font-medium">Contact email (required)</label>
              <input className="w-full border rounded-lg p-2" type="email" placeholder="editor@yourjournal.org"
                value={contactEmail} onChange={(e)=>setContactEmail(e.target.value)} />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-sm font-medium">Wallet address (required to verify & register)</label>
            <div className="flex gap-2">
              <input className="flex-1 border rounded-lg p-2 font-mono"
                placeholder="0x0000000000000000000000000000000000000000"
                value={wallet} onChange={(e)=>setWallet(e.target.value)} />
              <button type="button" onClick={connectWallet} className="px-3 py-2 border rounded-lg">Connect</button>
            </div>
            <p className="text-xs text-gray-600">Paste an address or click Connect to use a MetaMask account.</p>
          </div>

          {/* OJS */}
          <div className="grid sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-sm font-medium">OJS Base URL (context)</label>
              <input className="w-full border rounded-lg p-2"
                placeholder="https://yourjournal.org"
                value={ojsBase} onChange={(e)=>setOjsBase(e.target.value)} />
              <p className="text-xs text-gray-600">For subdomain installs, the base is the journal URL (no /index.php needed).</p>
            </div>

            <div className="space-y-1">
              <label className="text-sm font-medium">OJS Version (reported)</label>
              <input className="w-full border rounded-lg p-2" placeholder="3.4.0-2"
                value={ojsVersion} onChange={(e)=>setOjsVersion(e.target.value)} />
            </div>

            <div className="space-y-1">
              <label className="text-sm font-medium">
                Authentication Method
              </label>

              <select
                className="w-full border rounded-lg p-2"
                value={ojsAuth}
                onChange={(e) => setOjsAuth(e.target.value)}
              >
              <option value="bearer">Bearer Token (recommended)</option>
              <option value="x-api-key">X-API-Key</option>
              <option value="cookie">Cookie (not recommended)</option>
              </select>

              {ojsAuth === 'cookie' && (
                <p className="text-xs text-amber-700">
                  Cookie authentication is not recommended. Alexandria Review requires
                  reliable unattended access to verify sections, upload files, monitor
                  publication status, and perform automated publication workflows.
                  Bearer token authentication is preferred.
                </p>
              )}
            </div>

            <div className="space-y-1">
              <label className="text-sm font-medium">API Token / Key</label>
              <input className="w-full border rounded-lg p-2" placeholder="Paste token or API key"
                value={ojsToken} onChange={(e)=>setOjsToken(e.target.value)} />
            </div>

            <div className="space-y-1">
              <label className="text-sm font-medium">Publish Mode</label>
              <select
                className="w-full border rounded-lg p-2"
                value={publishMode}
                onChange={(e) => {
                  const mode = e.target.value;
                  setPublishMode(mode);

                  if (mode === 'continuous') {
                    setPublicationFrequencyDays('0');
                    setIssueDefaultId('');
                  }
                }}
              >
                <option value="continuous">Continuous</option>
                <option value="issue">Issue</option>
              </select>
            </div>

            {publishMode === 'issue' && (
              <div className="space-y-1">
                <label className="text-sm font-medium">
                  Publication frequency days
                </label>
                <input
                  className="w-full border rounded-lg p-2"
                  type="number"
                  min="1"
                  step="1"
                  placeholder="31"
                  value={publicationFrequencyDays}
                  onChange={(e) => setPublicationFrequencyDays(e.target.value)}
                />
                <p className="text-xs text-gray-600">
                  Number of days between issue publications. Example: 31 for monthly, 62 for bi-monthly.
                </p>
              </div>
            )}

            <div className="space-y-1">
              <label className="text-sm font-medium">Default Galley Label</label>
              <input className="w-full border rounded-lg p-2" placeholder="PDF"
                value={galleyLabel} onChange={(e)=>setGalleyLabel(e.target.value)} />
            </div>

            <div className="space-y-1">
              <label className="text-sm font-medium">Timeout (ms)</label>
              <input className="w-full border rounded-lg p-2" placeholder="15000"
                value={timeoutMs} onChange={(e)=>setTimeoutMs(e.target.value)} />
            </div>

            <div className="space-y-1">
              <label className="text-sm font-medium">OJS Contact Email (optional)</label>
              <input className="w-full border rounded-lg p-2" type="email" placeholder="journal-admin@…"
                value={contactOjsEmail} onChange={(e)=>setContactOjsEmail(e.target.value)} />
            </div>

            <div className="space-y-1 sm:col-span-2">
              <label className="text-sm font-medium">Notes (optional)</label>
              <textarea className="w-full border rounded-lg p-2" rows={3}
                placeholder="Any instructions or context for your OJS integration…"
                value={notes} onChange={(e)=>setNotes(e.target.value)} />
            </div>
          </div>

          {/* instruction above sections */}
          <p className="text-sm text-gray-600 -mt-2">
            Press <em>Verify &amp; Load Sections</em> to import your journal’s sections from OJS, then choose the appropriate ones below.
          </p>

          {/* section pickers */}
          <div className="grid sm:grid-cols-2 gap-3 mt-1">
            <div className="space-y-1">
              <label className="text-sm font-medium">Section (acceptable)</label>
              <select className="w-full border rounded-lg p-2"
                value={sectionDefaultId} onChange={(e)=>setSectionDefaultId(e.target.value)}>
                <option value="">— select —</option>
                {sections.map(s => (
                  <option key={s.id} value={String(s.id)}>
                    {(s.title && s.title.trim()) ? s.title : String(s.id)}
                  </option>
                ))}
             </select>
            </div>

            <div className="space-y-1">
              <label className="text-sm font-medium">Section (unacceptable)</label>
              <select className="w-full border rounded-lg p-2"
                value={sectionUnaccId} onChange={(e)=>setSectionUnaccId(e.target.value)}>
                <option value="">— select —</option>
                {sections.map(s => (
                  <option key={s.id} value={String(s.id)}>
                    {(s.title && s.title.trim()) ? s.title : String(s.id)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2">
              <input type="checkbox" className="accent-black"
                checked={ojsEnabled} onChange={(e)=>setOjsEnabled(e.target.checked)} />
               <span className="text-sm">
                 I authorize Alexandria Review to automate OJS submission, production,
                 galley, scheduling, publication-status monitoring, and related workflow
                 actions for this journal.
              </span>
            </label>
            <button type="button" onClick={handleVerifyClick} className="px-3 py-2 border rounded-lg">
              Verify & Load Sections (info)
            </button>
          </div>

          {err && <p className="text-sm text-red-600">{err}</p>}
          {ok  && <p className="text-sm text-green-700">{ok}</p>}

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => nav('/library/journal/dashboard')} className="px-3 py-2 border rounded-lg">
              Cancel
            </button>
            <button type="submit" disabled={working || verifying || !sections.length || !sectionDefaultId || !sectionUnaccId || !ojsEnabled}
              className="px-4 py-2 rounded-lg text-white bg-black hover:bg-gray-900 disabled:opacity-60">
              {working ? 'Registering…' : 'Register Journal'}
            </button>
          </div>
        </form>
      </div>

      {/* HELP MODAL */}
      {helpOpen && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50" onClick={() => setHelpOpen(false)}>
          <div className="w-full max-w-2xl bg-white rounded-xl p-6 space-y-4" onClick={(e)=>e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">Journal Registration — Help</h2>
              <button onClick={() => setHelpOpen(false)} className="px-3 py-1 border rounded-lg">Close</button>
            </div>
            <div className="space-y-3 text-gray-800">
              <p><strong>OJS Base URL:</strong> For subdomain installs like <span className="font-mono">journal.alexandriareview.org</span>, use the full journal URL (no <span className="font-mono">/index.php/&lt;context&gt;</span>). For multi-journal path installs, include the context, e.g. <span className="font-mono">https://ojs.example.edu/index.php/journal</span>.</p>
              <p><strong>Auth Method:</strong> OJS 3.4 often uses <em>Bearer</em>. OJS 3.3 often uses <em>X-API-Key</em>.</p>
              <p><strong>API Token:</strong> Use a service token/key with permission to upload files, create galleys, and publish.</p>
              <p><strong>Sections:</strong> Section names are loaded directly from your OJS journal when you click <em>Verify &amp; Load Sections</em>. If no sections are returned, create at least one section in OJS and try again.</p>
              <p><strong>Publish Mode:</strong> “Continuous” or “Issue” (choose default issue if Issue mode).</p>
              <p><strong>Wallet:</strong> Paste any valid Ethereum address or connect with MetaMask.</p>
              <p>During registration we verify the OJS connection and save settings. If any step fails, we cancel the registration so no partial journal remains.</p>
            </div>
            <div className="text-right">
              <button onClick={() => setHelpOpen(false)} className="px-4 py-2 bg-black text-white rounded-lg">Got it</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
