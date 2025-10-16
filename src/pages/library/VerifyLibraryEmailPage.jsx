import React, { useEffect, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { api } from '../../api/http';

export default function VerifyLibraryEmailPage() {
  const [params] = useSearchParams();
  const nav = useNavigate();
  const [msg, setMsg] = useState('Verifying…');

  useEffect(() => {
    const token = params.get('token');
    const a = params.get('a');

    (async () => {
      try {
        if (!token) {
          setMsg('Missing or invalid verification token.');
          return;
        }
        await api('/api/library-auth/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token, a }),
        });
        setMsg('Email verified — continue to sign in.');
      } catch (e) {
        setMsg(e?.message || 'Link invalid or expired.');
      }
    })();
  }, [params]);

  return (
    <div className="p-6 max-w-sm mx-auto">
      <h1 className="text-xl font-semibold mb-4">Verify email</h1>
      <p className="mb-4 text-sm">{msg}</p>
      <button className="px-4 py-2 rounded bg-gray-200" onClick={() => nav('/library/login')}>
        Continue to sign in
      </button>
    </div>
  );
}
