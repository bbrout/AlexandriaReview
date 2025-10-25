// src/pages/library/journal/JournalRegistrationPage.jsx
import React, { useMemo, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';

const API = import.meta.env.VITE_API_BASE;

const useQuery = () => new URLSearchParams(useLocation().search);

const initial = {
  ojs_base_url: '',
  ojs_version_reported: '',
  ojs_auth_method: 'bearer',          // user-declared; handshake will detect/override
  ojs_api_token: '',
  ojs_section_default_id: '',
  ojs_section_unacceptable_id: '',
  ojs_publish_mode: 'continuous',     // or 'issue'
  ojs_issue_default_id: '',
  ojs_galley_label_default: 'PDF',
  ojs_enabled: true,
  ojs_timeout_ms: 15000,
  ojs_contact_email: '',
  ojs_notes: ''
};

export default function JournalRegistrationPage() {
  const nav = useNavigate();
  const query = useQuery();
  const journalId = query.get('journalId'); // e.g., /library/journal/register?journalId=123

  const [form, setForm] = useState(initial);
  const [verifying, setVerifying] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [verifyResult, setVerifyResult] = useState(null); // { ok, detectedAuthMethod, sections, issues }

  const canVerify = useMemo(() => {
    return !!journalId && !!form.ojs_base_url && !!form.ojs_api_token;
  }, [journalId, form.ojs_base_url, form.ojs_api_token]);

  const canSave = useMemo(() => {
    if (!journalId || !form.ojs_base_url || !form.ojs_api_token) return false;
    if (!form.ojs_section_default_id || !form.ojs_section_unacceptable_id) return false;
    if (form.ojs_publish_mode === 'issue' && !form.ojs_issue_default_id) return false;
    return true;
  }, [journalId, form]);

  const update = (k, v) => setForm(f => ({ ...f, [k]: v }));

  const handleVerify = async (e) => {
    e.preventDefault();
    if (!canVerify) return;
    setError('');
    setVerifying(true);
    setVerifyResult(null);
    try {
      const res = await fetch(`${API}/api/journals/${journalId}/ojs/verify`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ojs_base_url: form.ojs_base_url.trim().replace(/\/+$/,''),
          ojs_version_reported: form.ojs_version_reported || undefined,
          ojs_auth_method: form.ojs_auth_method || undefined,
          ojs_api_token: form.ojs_api_token,
          ojs_timeout_ms: Number(form.ojs_timeout_ms) || 15000,
        })
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'Handshake failed');
      }
      setVerifyResult(data);
      // auto-fill detected auth if provided
      if (data.detectedAuthMethod) {
        setForm(f => ({ ...f, ojs_auth_method: data.detectedAuthMethod }));
      }
      // if sections returned, you can optionally preselect common IDs here
    } catch (e2) {
      setError(e2.message);
    } finally {
      setVerifying(false);
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!canSave) return;
    setError('');
    setSaving(true);
    try {
      const payload = {
        ...form,
        ojs_enabled: !!form.ojs_enabled,
        ojs_section_default_id: Number(form.ojs_section_default_id),
        ojs_section_unacceptable_id: Number(form.ojs_section_unacceptable_id),
        ojs_issue_default_id: form.ojs_publish_mode === 'issue'
          ? Number(form.ojs_issue_default_id) || null
          : null,
        ojs_timeout_ms: Number(form.ojs_timeout_ms) || 15000,
      };

      const res = await fetch(`${API}/api/journals/${journalId}/ojs`, {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'Save failed');
      }
      // Go back to journal dashboard after saving
      nav('/library/journal/dashboard', { replace: true });
    } catch (e2) {
      setError(e2.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col items-center bg-sky-50 p-8">
      <div className="w-full max-w-3xl space-y-6">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-semibold">Register Journal (OJS)</h1>
          <button onClick={() => nav('/library/journal/dashboard')} className="px-3 py-2 border rounded-lg">
            Back to Journal Dashboard
          </button>
        </div>

        <form className="p-4 border rounded-xl bg-white space-y-4" onSubmit={handleVerify}>
          <h2 className="font-semibold">Connection</h2>
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm mb-1">Journal ID (query)</label>
              <input className="w-full border rounded-lg p-2 bg-gray-50" value={journalId || ''} readOnly />
            </div>
            <div>
              <label className="block text-sm mb-1">OJS Base URL (context)</label>
              <input
                className="w-full border rounded-lg p-2"
                placeholder="https://ojs.example.edu/index.php/journal"
                value={form.ojs_base_url}
                onChange={e=>update('ojs_base_url', e.target.value)}
              />
            </div>
            <div>
              <label className="block text-sm mb-1">OJS Version (reported)</label>
              <input
                className="w-full border rounded-lg p-2"
                placeholder="3.4.x or 3.3.x"
                value={form.ojs_version_reported}
                onChange={e=>update('ojs_version_reported', e.target.value)}
              />
            </div>
            <div>
              <label className="block text-sm mb-1">Auth Method (declared)</label>
              <select
                className="w-full border rounded-lg p-2"
                value={form.ojs_auth_method}
                onChange={e=>update('ojs_auth_method', e.target.value)}
              >
                <option value="bearer">Bearer</option>
                <option value="x-api-key">X-API-Key</option>
                <option value="cookie">Cookie</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-sm mb-1">API Token / Key</label>
              <input
                className="w-full border rounded-lg p-2"
                placeholder="Paste the service account token"
                value={form.ojs_api_token}
                onChange={e=>update('ojs_api_token', e.target.value)}
              />
            </div>
          </div>

          <div className="flex gap-3">
            <button
              type="submit"
              disabled={!canVerify || verifying}
              className="px-4 py-2 bg-sky-600 hover:bg-sky-700 text-white rounded-lg disabled:opacity-60"
            >
              {verifying ? 'Verifying…' : 'Verify Connection'}
            </button>
          </div>

          {verifyResult && (
            <div className="mt-4 p-3 border rounded-lg bg-green-50 text-sm">
              <div>Handshake: <strong>OK</strong></div>
              {verifyResult.detectedAuthMethod && (
                <div>Detected auth: <strong>{verifyResult.detectedAuthMethod}</strong></div>
              )}
              {Array.isArray(verifyResult.sections) && (
                <div className="mt-2">
                  Sections found: {verifyResult.sections.length}
                </div>
              )}
              {Array.isArray(verifyResult.issues) && (
                <div>
                  Issues found: {verifyResult.issues.length}
                </div>
              )}
            </div>
          )}
        </form>

        <form className="p-4 border rounded-xl bg-white space-y-4" onSubmit={handleSave}>
          <h2 className="font-semibold">Placement & Options</h2>
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm mb-1">Default Section (acceptable)</label>
              <input
                className="w-full border rounded-lg p-2"
                placeholder="e.g., 1"
                value={form.ojs_section_default_id}
                onChange={e=>update('ojs_section_default_id', e.target.value)}
              />
            </div>
            <div>
              <label className="block text-sm mb-1">Unacceptable Section</label>
              <input
                className="w-full border rounded-lg p-2"
                placeholder="e.g., 2"
                value={form.ojs_section_unacceptable_id}
                onChange={e=>update('ojs_section_unacceptable_id', e.target.value)}
              />
            </div>
            <div>
              <label className="block text-sm mb-1">Publish Mode</label>
              <select
                className="w-full border rounded-lg p-2"
                value={form.ojs_publish_mode}
                onChange={e=>update('ojs_publish_mode', e.target.value)}
              >
                <option value="continuous">Continuous</option>
                <option value="issue">Issue-based</option>
              </select>
            </div>
            {form.ojs_publish_mode === 'issue' && (
              <div>
                <label className="block text-sm mb-1">Default Issue ID</label>
                <input
                  className="w-full border rounded-lg p-2"
                  placeholder="e.g., 12"
                  value={form.ojs_issue_default_id}
                  onChange={e=>update('ojs_issue_default_id', e.target.value)}
                />
              </div>
            )}
            <div>
              <label className="block text-sm mb-1">Default Galley Label</label>
              <input
                className="w-full border rounded-lg p-2"
                placeholder="PDF"
                value={form.ojs_galley_label_default}
                onChange={e=>update('ojs_galley_label_default', e.target.value)}
              />
            </div>
            <div>
              <label className="block text-sm mb-1">Timeout (ms)</label>
              <input
                type="number"
                className="w-full border rounded-lg p-2"
                placeholder="15000"
                value={form.ojs_timeout_ms}
                onChange={e=>update('ojs_timeout_ms', e.target.value)}
              />
            </div>
            <div>
              <label className="block text-sm mb-1">Contact Email</label>
              <input
                className="w-full border rounded-lg p-2"
                placeholder="contact@journal.org"
                value={form.ojs_contact_email}
                onChange={e=>update('ojs_contact_email', e.target.value)}
              />
            </div>
            <div>
              <label className="block text-sm mb-1">Enabled</label>
              <select
                className="w-full border rounded-lg p-2"
                value={form.ojs_enabled ? '1' : '0'}
                onChange={e=>update('ojs_enabled', e.target.value === '1')}
              >
                <option value="1">Enabled</option>
                <option value="0">Disabled</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-sm mb-1">Notes</label>
              <textarea
                className="w-full border rounded-lg p-2"
                rows={3}
                placeholder="Any internal notes (staging/prod, account name, rotation policy, etc.)"
                value={form.ojs_notes}
                onChange={e=>update('ojs_notes', e.target.value)}
              />
            </div>
          </div>

          {error && <p className="text-sm text-red-600">{error}</p>}

          <div className="flex gap-3 justify-end">
            <button
              type="submit"
              disabled={!canSave || saving}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg disabled:opacity-60"
            >
              {saving ? 'Saving…' : 'Save Settings'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
