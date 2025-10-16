import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

const API = import.meta.env.VITE_API_BASE;;

export default function LibraryOnboardingPage() {
  const nav = useNavigate();
  const [form, setForm] = useState({
    name: '',
    display_name: '',
    website_url: '',
    policy_url: '',
    terms_url: '',
    privacy_url: '',
    tagline: '',
  });
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  function upd(k, v) { setForm(s => ({ ...s, [k]: v })); }

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setMsg('');
    try {
      const res = await fetch(`${API}/api/libraries/create`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await res.json().catch(()=>({}));
      if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
      setMsg('Library created.');
      nav('/library-dashboard', { replace: true });
    } catch (err) {
      setMsg(err.message || 'Failed to create library');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="p-6 max-w-xl mx-auto">
      <h1 className="text-2xl font-semibold mb-4">Register Your Library</h1>

      <p className="text-sm text-gray-600 mb-4">
        Complete these fields to create your Library profile. Your account will be linked as the owner.
      </p>

      <form onSubmit={submit} className="space-y-3">
        <input className="w-full p-2 rounded border" placeholder="Library legal name *"
               value={form.name} onChange={e => upd('name', e.target.value)} required />
        <input className="w-full p-2 rounded border" placeholder="Public display name (optional)"
               value={form.display_name} onChange={e => upd('display_name', e.target.value)} />
        <input className="w-full p-2 rounded border" placeholder="Website URL (optional)"
               value={form.website_url} onChange={e => upd('website_url', e.target.value)} />
        <input className="w-full p-2 rounded border" placeholder="Policy URL (optional)"
               value={form.policy_url} onChange={e => upd('policy_url', e.target.value)} />
        <input className="w-full p-2 rounded border" placeholder="Terms URL (optional)"
               value={form.terms_url} onChange={e => upd('terms_url', e.target.value)} />
        <input className="w-full p-2 rounded border" placeholder="Privacy URL (optional)"
               value={form.privacy_url} onChange={e => upd('privacy_url', e.target.value)} />
        <input className="w-full p-2 rounded border" placeholder="Short tagline (optional)"
               value={form.tagline} onChange={e => upd('tagline', e.target.value)} />

        <button disabled={busy} className="px-4 py-2 rounded bg-black text-white">
          {busy ? 'Creating…' : 'Create Library'}
        </button>
      </form>

      {msg && <div className="text-sm mt-3">{msg}</div>}

      <div className="mt-6">
        <button className="px-4 py-2 rounded bg-gray-200" onClick={() => nav('/library-dashboard')}>
          Back to dashboard
        </button>
      </div>
    </div>
  );
}
