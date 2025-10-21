import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';

const WALLET_KEY = 'library_wallet';
const API = import.meta.env.VITE_API_BASE;

export default function JournalDashboardPage() {
  const nav = useNavigate();
  const [wallet, setWallet] = useState('');
  const [journals, setJournals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [form, setForm] = useState({ name: '', contact_email: '' });

  // guard: must be signed in and wallet present
  useEffect(() => {
    (async () => {
      const w = localStorage.getItem(WALLET_KEY) || '';
      setWallet(w);
      if (!w) { nav('/library/journal/landing', { replace: true }); return; }

      try {
        const r = await fetch(`${API}/api/debug/session`, { credentials: 'include' });
        const s = await r.json();
        if (!s?.accountId || !s?.libraryId) { nav('/library/login', { replace: true }); return; }
      } catch {
        nav('/library/login', { replace: true }); return;
      }

      load();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const load = async () => {
    setLoading(true); setErr('');
    try {
      const r = await fetch(`${API}/api/journals`, { credentials: 'include' });
      if (!r.ok) throw new Error('Failed to load journals');
      const data = await r.json();
      setJournals(data?.journals || data || []);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  };

  const addJournal = async (e) => {
    e.preventDefault(); setErr('');
    if (!form.name.trim()) { setErr('Name required'); return; }
    const body = {
      name: form.name,
      contact_email: form.contact_email || undefined,
      wallet_address: wallet
    };
    const r = await fetch(`${API}/api/journals`, {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (r.status === 409) { setErr('A journal with that slug already exists.'); return; }
    if (!r.ok) { setErr('Create failed'); return; }
    setForm({ name: '', contact_email: '' });
    load();
  };

  const deleteJournal = async (id) => {
    if (!confirm('Delete this journal?')) return;
    const r = await fetch(`${API}/api/journals/${id}`, { method: 'DELETE', credentials: 'include' });
    if (!r.ok) { setErr('Delete failed'); return; }
    load();
  };

  const disconnect = () => {
    localStorage.removeItem(WALLET_KEY);
    nav('/library/journal/landing', { replace: true });
  };

  return (
    <div className="min-h-screen flex flex-col items-center bg-sky-50 p-8">
      <div className="w-full max-w-3xl space-y-8">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-semibold">Journal Dashboard</h1>
          <button onClick={() => nav('/library-dashboard')} className="px-3 py-2 border rounded-lg">
            Library Portal
          </button>
        </div>

        <div className="p-4 border rounded-xl bg-white">
          <div className="text-sm text-gray-600">Connected wallet</div>
          <div className="font-mono break-all">{wallet}</div>
          <div className="mt-3">
            <button onClick={disconnect} className="px-3 py-2 border rounded-lg">Disconnect Wallet</button>
          </div>
        </div>

        <form onSubmit={addJournal} className="p-4 border rounded-xl bg-white space-y-3">
          <div className="grid sm:grid-cols-3 gap-3">
            <input className="border rounded-lg p-2" placeholder="Journal name"
                   value={form.name} onChange={e=>setForm(f=>({...f, name:e.target.value}))}/>
            <input className="border rounded-lg p-2" placeholder="contact email (optional)"
                   value={form.contact_email} onChange={e=>setForm(f=>({...f, contact_email:e.target.value}))}/>
            <button className="px-4 py-2 border rounded-lg">Add Journal</button>
          </div>
          {err && <p className="text-sm text-red-600">{err}</p>}
        </form>

        <div className="p-4 border rounded-xl bg-white">
          <h2 className="font-semibold mb-3">Your Journals</h2>
          {loading ? <p>Loading…</p> : (
            journals.length ? (
              <ul className="space-y-2">
                {journals.map(j => (
                  <li key={j.id} className="p-3 border rounded-lg flex items-center justify-between">
                    <div>
                      <div className="font-medium">{j.name}</div>
                      <div className="text-sm opacity-70">{j.slug} • {j.status}</div>
                    </div>
                    <div className="flex gap-2">
                      <button onClick={() => nav(`/library/journal/${j.id}`)} className="px-3 py-1 border rounded-lg">Manage</button>
                      <button onClick={() => deleteJournal(j.id)} className="px-3 py-1 border rounded-lg">Delete</button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : <p className="opacity-70">No journals yet.</p>
          )}
        </div>
      </div>
    </div>
  );
}
