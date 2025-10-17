// src/pages/library/LibraryRegisterPage.jsx
import React, { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';

const API = import.meta.env.VITE_API_BASE;

export default function LibraryRegisterPage() {
  const nav = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  async function onSubmit(e) {
    e.preventDefault();
    setMsg('');
    setBusy(true);
    try {
      const res = await fetch(`${API}/api/library-auth/register`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });

      // Friendly messages based on status codes
      if (res.status === 200) {
        const data = await res.json().catch(() => ({}));
        setMsg(data.message || 'Check your inbox to verify your email.');
      } else if (res.status === 409) {
        setMsg('That email is already registered. If you’ve verified it, please sign in.');
      } else if (res.status === 403) {
        setMsg('Please verify your email before signing in.');
      } else if (res.status === 400) {
        setMsg('Missing email or password.');
      } else {
        const text = await res.text().catch(() => '');
        setMsg(text || 'Registration failed. Please try again.');
      }
    } catch (err) {
      setMsg('Network error. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-start p-6">
      <div className="w-full max-w-sm">
        <h1 className="text-xl font-semibold mb-4">Register library admin</h1>

        <form onSubmit={onSubmit} className="space-y-3">
          <input
            className="w-full p-2 rounded border"
            placeholder="Email"
            type="email"
            value={email}
            onChange={e=>setEmail(e.target.value)}
            required
          />
          <input
            className="w-full p-2 rounded border"
            placeholder="Password"
            type="password"
            value={password}
            onChange={e=>setPassword(e.target.value)}
            required
          />

          <button
            disabled={busy}
            className="w-full py-3 px-6 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-lg shadow"
          >
            {busy ? 'Sending…' : 'Create account'}
          </button>

          {msg && (
            <div className="text-sm mt-2">{msg}</div>
          )}

          <div className="text-sm mt-4">
            Already verified?{' '}
            <button
              type="button"
              className="underline"
              onClick={() => nav('/library/login')}
            >
              Continue to sign in
            </button>
          </div>
          <div className="text-sm mt-2">
            <Link className="underline" to="/">Return to Main Page</Link>
          </div>
        </form>
      </div>
    </div>
  );
}
