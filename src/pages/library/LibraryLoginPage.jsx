// src/pages/library/LibraryLoginPage.jsx
import React, { useMemo, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { api } from '../../api/http';

export default function LibraryLoginPage() {
  const nav = useNavigate();
  const loc = useLocation();
  const debugOn = useMemo(
    () => new URLSearchParams(loc.search).get('debug') === '1',
    [loc.search]
  );

  // form
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  // ui
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  // debug state machine
  // step 0 = form, 1 = show creds, 2 = send login & show response, 3 = /me probe & show, 4 = done
  const [step, setStep] = useState(0);
  const [showPw, setShowPw] = useState(false);

  // debug artifacts
  const [dbgLoginReq, setDbgLoginReq] = useState(null);
  const [dbgLoginRes, setDbgLoginRes] = useState(null);     // {status, text}
  const [dbgMeRes, setDbgMeRes] = useState(null);           // {status, body}

async function doLogin() {
  setMsg('');
  setBusy(true);
  try {
    // 1) perform login
    await api('/api/library-auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });

    // 2) probe /me to see if this account already has a library
    const me = await api('/api/library-auth/me');

    // me should look like: { account: {..., library_id}, library: {id, name,...} | null }
    const hasLibrary =
      me?.library?.id != null || (me?.account && me.account.library_id != null);

    if (hasLibrary) {
      // already linked to a library → straight to dashboard
      nav('/library-dashboard', { replace: true });
    } else {
      // verified account but no library yet → onboarding
      // ⚠️ if your route is named differently, point this to that path
      nav('/library/onboarding', { replace: true });
    }
  } catch (e) {
    setMsg(e?.message || 'Login failed');
  } finally {
    setBusy(false);
  }
}

  async function advanceDebug() {
    try {
      if (step === 1) {
        // about to send login
        const req = {
          url: '/api/library-auth/login',
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: { email, password },
          note: 'credentials: include is enforced by api() wrapper',
        };
        setDbgLoginReq(req);
        setStep(2);
        return;
      }

      if (step === 2) {
        // actually send login
        setBusy(true);
        let status, text;
        try {
          const res = await fetch(`${import.meta.env.VITE_API_BASE}/api/library-auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password }),
            credentials: 'include',
          });
          status = res.status;
          text = await res.text().catch(() => '');
        } finally {
          setBusy(false);
        }
        setDbgLoginRes({ status, text });
        setStep(3);
        return;
      }

      if (step === 3) {
        // probe /me
        setBusy(true);
        let status, body;
        try {
          const res = await fetch(`${import.meta.env.VITE_API_BASE}/api/library-auth/me`, {
            credentials: 'include',
          });
          status = res.status;
          const ct = res.headers.get('content-type') || '';
          if (ct.includes('application/json')) {
            body = await res.json().catch(() => ({}));
          } else {
            body = await res.text().catch(() => '');
          }
        } finally {
          setBusy(false);
        }

        setDbgMeRes({ status, body });

        if (status === 200 && body && typeof body === 'object') {
          const hasLibrary =
            body?.library?.id != null ||
            (body?.account && body.account.library_id != null);
      
          if (hasLibrary) {
            // account+library wired correctly → confirm by jumping to dashboard
            nav('/library-dashboard', { replace: true });
          } else {
            // freshly verified account, no library yet → go to onboarding
            nav('/library/onboarding', { replace: true });
          }
        } else {
          // stay on this step, show the /me response for debugging
          // (UI below will show dbgMeRes.status and dbgMeRes.body)
        }
        return;
      }

      if (step === 4) {
        // success -> navigate
        nav('/library-dashboard', { replace: true });
      }
    } catch (e) {
      setMsg(e?.message || 'Debug step failed');
    }
  }

  function onSubmit(e) {
    e.preventDefault();
    setMsg('');
    if (debugOn) {
      setStep(1); // go to creds step
    } else {
      // normal mode
      void doLogin();
    }
  }

  return (
    <div className="p-6 max-w-sm mx-auto">
      <h1 className="text-xl font-semibold mb-4">Sign in</h1>

      {/* Policy notice */}
      <div className="rounded-md border border-amber-300 bg-amber-50 text-amber-900 p-3 text-sm mb-4">
        <p className="font-semibold mb-1">Alexandria Review Journal – Rescue Policy</p>
        <p className="mb-2">
          If a journal refuses to honor its published charter or to publish content that meets its own
          contract conditions, <strong>Alexandria Review Journal</strong> will provide a transparent rescue path
          for the affected submission and may publicly disassociate from the offending journal — shifting
          prestige toward journals that obey their charters.
        </p>
        <p className="italic">
          By applying for and receiving a login email ID, the library and its representatives agree to this statement.
        </p>
      </div>

      {/* Normal form when step === 0 (or debug but before starting) */}
      {step === 0 && (
        <form onSubmit={onSubmit} className="space-y-3">
          <input
            className="w-full p-2 rounded border"
            placeholder="Email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <input
            className="w-full p-2 rounded border"
            placeholder="Password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <button
            className="w-full px-4 py-2 rounded bg-black text-white disabled:opacity-50"
            disabled={busy}
          >
            {busy ? 'Signing in…' : 'Sign in'}
          </button>

          {msg && <div className="text-sm text-red-600">{msg}</div>}

          <div className="text-sm">
            No account?{' '}
            <button type="button" className="underline" onClick={() => nav('/library/register')}>
              Register
            </button>
          </div>

          {debugOn && (
            <div className="text-xs mt-2 text-slate-500">
              Debug mode is ON (step-by-step). Click “Sign in” to start step 1.
            </div>
          )}
        </form>
      )}

      {/* Debug steps */}
      {debugOn && step === 1 && (
        <div className="mt-4 space-y-3 border rounded p-3">
          <h2 className="font-semibold">Step 1: Verify entered credentials</h2>
          <div className="text-sm">
            <div><strong>Email:</strong> {email || '(empty)'}</div>
            <div className="flex items-center gap-2">
              <strong>Password:</strong>
              <span>{showPw ? (password || '(empty)') : '••••••••'}</span>
              <button className="underline text-blue-700" onClick={() => setShowPw(v => !v)} type="button">
                {showPw ? 'Hide' : 'Reveal'}
              </button>
            </div>
            <div className="text-xs text-slate-500 mt-1">
              (Shown only because debug=1 — don’t use this in production.)
            </div>
          </div>
          <button
            className="px-3 py-1 rounded bg-black text-white"
            onClick={advanceDebug}
            disabled={busy}
          >
            Continue to Step 2
          </button>
        </div>
      )}

      {debugOn && step === 2 && (
        <div className="mt-4 space-y-3 border rounded p-3">
          <h2 className="font-semibold">Step 2: About to send login request</h2>
          <pre className="text-xs bg-slate-100 p-2 rounded overflow-auto">
            {JSON.stringify(dbgLoginReq, null, 2)}
          </pre>
          <button
            className="px-3 py-1 rounded bg-black text-white disabled:opacity-50"
            onClick={advanceDebug}
            disabled={busy}
          >
            {busy ? 'Sending…' : 'Send login'}
          </button>
          {dbgLoginRes && (
            <div className="text-sm">
              <div><strong>Response status:</strong> {dbgLoginRes.status}</div>
              <div className="mt-2">
                <strong>Body (text):</strong>
                <pre className="text-xs bg-slate-100 p-2 rounded overflow-auto">{dbgLoginRes.text}</pre>
              </div>
              <div className="text-xs text-slate-500 mt-1">
                Note: The session cookie is HttpOnly and won’t appear in <code>document.cookie</code>. We’ll verify it via Step 3.
              </div>
            </div>
          )}
          {dbgLoginRes && (
            <button
              className="mt-2 px-3 py-1 rounded bg-black text-white"
              onClick={advanceDebug}
            >
              Continue to Step 3 (/me probe)
            </button>
          )}
        </div>
      )}

      {debugOn && step === 3 && (
        <div className="mt-4 space-y-3 border rounded p-3">
          <h2 className="font-semibold">Step 3: Probe /api/library-auth/me</h2>
          <button
            className="px-3 py-1 rounded bg-black text-white disabled:opacity-50"
            onClick={advanceDebug}
            disabled={busy}
          >
            {busy ? 'Probing…' : 'Send /me request'}
          </button>

          {dbgMeRes && (
            <>
              <div className="text-sm mt-3">
                <div><strong>Response status:</strong> {dbgMeRes.status}</div>
              </div>
              <div className="mt-2">
                <strong>Body:</strong>
                <pre className="text-xs bg-slate-100 p-2 rounded overflow-auto">
                  {typeof dbgMeRes.body === 'string'
                    ? dbgMeRes.body
                    : JSON.stringify(dbgMeRes.body, null, 2)}
                </pre>
              </div>

              {dbgMeRes.status === 200 ? (
                <button className="mt-2 px-3 py-1 rounded bg-emerald-600 text-white" onClick={advanceDebug}>
                  Continue to Dashboard
                </button>
              ) : (
                <div className="text-sm text-red-600 mt-2">
                  Not authenticated. If Step 2 returned 200, check that:
                  <ul className="list-disc ml-5">
                    <li>Nginx passes cookies through (no extra CORS headers conflicting).</li>
                    <li>Cookie has <code>Secure; SameSite=Lax</code> (works for same-site top-level nav).</li>
                    <li>Clock skew / domain mismatches aren’t present.</li>
                  </ul>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
