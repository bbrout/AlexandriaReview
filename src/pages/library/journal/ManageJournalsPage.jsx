// src/pages/library/ManageJournalsPage.jsx
import React, { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';

const WALLET_KEY = 'library_wallet';
const isEth = (w) => /^0x[0-9a-fA-F]{40}$/.test(String(w || '').trim());
const norm = (w) => String(w || '').trim().toLowerCase();

export default function ManageJournalsPage() {
  const navigate = useNavigate();
  const [wallet, setWallet] = useState('');
  const [manual, setManual] = useState('');         // fallback input
  const [error, setError] = useState('');
  const [hasMM, setHasMM] = useState(false);
  const [connecting, setConnecting] = useState(false);

  // Load saved wallet, detect MetaMask
  useEffect(() => {
    const saved = localStorage.getItem(WALLET_KEY) || '';
    setWallet(saved);
    setManual(saved);
    setHasMM(typeof window !== 'undefined' && !!window.ethereum);
  }, []);

  // Keep wallet in localStorage
  useEffect(() => {
    if (wallet) localStorage.setItem(WALLET_KEY, wallet);
    else localStorage.removeItem(WALLET_KEY);
  }, [wallet]);

  // Handle MetaMask events
  useEffect(() => {
    if (!hasMM) return;
    const { ethereum } = window;

    const onAccounts = (accounts) => {
      if (Array.isArray(accounts) && accounts.length > 0) {
        setWallet(norm(accounts[0]));
        setError('');
      } else {
        setWallet('');
      }
    };

    const onChain = (_chainId) => {
      // optional: you can gate by chain if needed
    };

    ethereum.on?.('accountsChanged', onAccounts);
    ethereum.on?.('chainChanged', onChain);

    return () => {
      ethereum.removeListener?.('accountsChanged', onAccounts);
      ethereum.removeListener?.('chainChanged', onChain);
    };
  }, [hasMM]);

  const connectMM = useCallback(async () => {
    try {
      setConnecting(true);
      setError('');
      if (!hasMM) throw new Error('MetaMask not detected');

      const { ethereum } = window;
      const accounts = await ethereum.request({ method: 'eth_requestAccounts' });
      if (!accounts || !accounts.length) throw new Error('No account selected');
      setWallet(norm(accounts[0]));
    } catch (e) {
      setError(e?.message || 'Failed to connect wallet');
    } finally {
      setConnecting(false);
    }
  }, [hasMM]);

  const disconnect = () => {
    setWallet('');
    setManual('');
    setError('');
  };

  const connectManual = (e) => {
    e.preventDefault();
    setError('');
    const n = norm(manual);
    if (!isEth(n)) {
      setError('Enter a valid Ethereum address (0x…40 hex).');
      return;
    }
    setWallet(n);
  };

  const goLibraryPortal = () => navigate('/library-dashboard');
  const goHome = () => navigate('/');
  const goSelectJournal = () => navigate('/library/journal/select'); // stub route to add later
  const goAddJournal = () => navigate('/library/journal/register');       // stub route to add later

  const ConnectedView = () => (
    <div className="space-y-6 w-full max-w-sm">
      <div className="p-4 rounded-lg border bg-white">
        <div className="text-sm text-gray-600">Connected wallet</div>
        <div className="font-mono break-all">{wallet}</div>
      </div>
      <button
        onClick={goSelectJournal}
        className="w-full py-3 px-6 bg-sky-600 hover:bg-sky-700 text-white rounded-lg text-lg shadow"
      >
        Select Journal
      </button>
      <button
        onClick={goAddJournal}
        className="w-full py-3 px-6 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-lg shadow"
      >
        Add Journal
      </button>
      <button
        onClick={disconnect}
        className="w-full py-3 px-6 bg-white hover:bg-gray-50 border rounded-lg text-lg shadow"
      >
        Disconnect Wallet
      </button>
      <button
        onClick={goHome}
        className="w-full py-3 px-6 bg-black hover:bg-gray-900 text-white rounded-lg text-lg shadow"
      >
        Return to Main Page
      </button>
    </div>
  );

  const ConnectView = () => (
    <div className="space-y-6 w-full max-w-sm">
      <div className="p-4 rounded-lg border bg-white">
        <label className="block text-sm font-medium mb-2">Connect a wallet to continue</label>

        {/* MetaMask connect */}
        <button
          onClick={connectMM}
          disabled={!hasMM || connecting}
          className="w-full py-3 px-6 bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white rounded-lg text-lg shadow"
        >
          {connecting ? 'Connecting…' : hasMM ? 'Connect with MetaMask' : 'MetaMask not detected'}
        </button>

        {/* Manual fallback */}
        {!hasMM && (
          <form onSubmit={connectManual} className="mt-4 space-y-2">
            <input
              className="w-full border rounded-lg p-2 font-mono"
              placeholder="0x0000000000000000000000000000000000000000"
              value={manual}
              onChange={(e) => setManual(e.target.value)}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck="false"
            />
            <button
              type="submit"
              className="w-full py-3 px-6 bg-white hover:bg-gray-50 border rounded-lg text-lg shadow"
            >
              Use Address Manually
            </button>
          </form>
        )}

        {error && <p className="text-sm text-red-600 mt-3">{error}</p>}
      </div>

      <button
        type="button"
        onClick={goLibraryPortal}
        className="w-full py-3 px-6 bg-white hover:bg-gray-50 border rounded-lg text-lg shadow"
      >
        Return to Library Portal
      </button>
    </div>
  );

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-sky-50 p-8">
      <h1 className="text-2xl font-semibold mb-6">Manage Journals</h1>
      <p className="text-gray-700 mb-8">
        {wallet ? 'Wallet connected. You can manage or add journals.' : 'A wallet is required before you can manage journals.'}
      </p>
      {wallet ? <ConnectedView /> : <ConnectView />}
    </div>
  );
}

