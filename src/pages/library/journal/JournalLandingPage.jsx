import React, { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';

const WALLET_KEY = 'library_wallet';
const isEth = (w) => /^0x[0-9a-fA-F]{40}$/.test(String(w || '').trim());
const norm = (w) => String(w || '').trim().toLowerCase();

const API = import.meta.env.VITE_API_BASE;

export default function JournalLandingPage() {
  const nav = useNavigate();
  const [hasMM, setHasMM] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [manual, setManual] = useState('');
  const [error, setError] = useState('');

  // Check session + wallet on load
  useEffect(() => {
    const init = async () => {
      try {
        // check library session
        const r = await fetch(`${API}/api/debug/session`, { credentials: 'include' });
        const s = await r.json();
        const signedIn = !!s?.accountId;
        const hasLibrary = !!s?.libraryId;
        const wallet = localStorage.getItem(WALLET_KEY) || '';

        if (!signedIn || !hasLibrary) {
          nav('/library/login', { replace: true });
          return;
        }
        if (wallet) {
          nav('/library/journal/dashboard', { replace: true });
          return;
        }
        setHasMM(typeof window !== 'undefined' && !!window.ethereum);
      } catch {
        setError('Could not verify session.');
      }
    };
    init();
  }, [nav]);

  const connectMM = useCallback(async () => {
    try {
      setConnecting(true);
      setError('');
      if (!hasMM) throw new Error('MetaMask not detected');
      const { ethereum } = window;
      const accounts = await ethereum.request({ method: 'eth_requestAccounts' });
      if (!accounts?.length) throw new Error('No account selected');
      const wallet = norm(accounts[0]);
      localStorage.setItem(WALLET_KEY, wallet);
      nav('/library/journal/dashboard', { replace: true });
    } catch (e) {
      setError(e?.message || 'Failed to connect wallet');
    } finally {
      setConnecting(false);
    }
  }, [hasMM, nav]);

  const connectManual = (e) => {
    e.preventDefault();
    setError('');
    const w = norm(manual);
    if (!isEth(w)) { setError('Enter a valid Ethereum address (0x…40 hex).'); return; }
    localStorage.setItem(WALLET_KEY, w);
    nav('/library/journal/dashboard', { replace: true });
  };

  const backToPortal = () => nav('/library-dashboard');

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-sky-50 p-8">
      <h1 className="text-2xl font-semibold mb-6">Journals</h1>
      <p className="text-gray-700 mb-6">Connect a wallet to continue.</p>

      <div className="space-y-4 w-full max-w-sm">
        <button
          onClick={connectMM}
          disabled={!hasMM || connecting}
          className="w-full py-3 px-6 bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white rounded-lg text-lg shadow"
        >
          {connecting ? 'Connecting…' : hasMM ? 'Connect with MetaMask' : 'MetaMask not detected'}
        </button>

        {!hasMM && (
          <form onSubmit={connectManual} className="space-y-2">
            <input
              className="w-full border rounded-lg p-2 font-mono"
              placeholder="0x0000000000000000000000000000000000000000"
              value={manual}
              onChange={(e) => setManual(e.target.value)}
              autoCapitalize="none" autoCorrect="off" spellCheck="false"
            />
            <button
              type="submit"
              className="w-full py-3 px-6 bg-white hover:bg-gray-50 border rounded-lg text-lg shadow"
            >
              Use Address Manually
            </button>
          </form>
        )}

        {error && <p className="text-sm text-red-600">{error}</p>}

        <button
          onClick={backToPortal}
          className="w-full py-3 px-6 bg-white hover:bg-gray-50 border rounded-lg text-lg shadow"
        >
          Return to Library Portal
        </button>
      </div>
    </div>
  );
}
