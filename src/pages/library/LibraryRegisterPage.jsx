import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/http';


export default function LibraryRegisterPage() {
const nav = useNavigate();
const [email, setEmail] = useState('');
const [password, setPassword] = useState('');
const [msg, setMsg] = useState('');
const [busy, setBusy] = useState(false);

async function onSubmit(e){
e.preventDefault();
setMsg(''); setBusy(true);
try {
const r = await api('/api/library-auth/register', { method: 'POST', body: JSON.stringify({ email, password }) });
setMsg(r.message || 'Check your inbox to verify your email.');
} catch (e) {
setMsg(e.message || 'Registration failed');
}
}


return (
<div className="p-6 max-w-sm mx-auto">
<h1 className="text-xl font-semibold mb-4">Register library admin</h1>
<form onSubmit={onSubmit} className="space-y-3">
<input className="w-full p-2 rounded border" placeholder="Email" value={email} onChange={e=>setEmail(e.target.value)} />
<input className="w-full p-2 rounded border" placeholder="Password" type="password" value={password} onChange={e=>setPassword(e.target.value)} />
<button disabled={busy} className="w-full px-4 py-2 rounded bg-black text-white">
  {busy ? 'Sending…' : 'Create account'}
</button>
{msg && <div className="text-sm text-green-700">{msg}</div>}
<div className="text-sm">
Already verified? <button type="button" className="underline" onClick={()=>nav('/library/login')}>Continue to sign in</button>
</div>
</form>
</div>
);
}
