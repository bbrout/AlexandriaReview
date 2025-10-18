// src/pages/library/LibraryOnboardingPage.jsx
import { useState } from "react";
import { useNavigate, Link } from "react-router-dom";

const API = import.meta.env.VITE_API_BASE;

export default function LibraryOnboardingPage() {
  const nav = useNavigate();
  const [form, setForm] = useState({
    name: "",
    admin_email: "",
    display_name: "",
    website_url: "",
    policy_url: "",
    terms_url: "",
    privacy_url: "",
    tagline: "",
    logo_url: "",
    theme: "",
  });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  function upd(k, v) {
    setForm(s => ({ ...s, [k]: v }));
  }

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setMsg("");
    try {
      const res = await fetch(`${API}/api/libraries`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);

      setMsg("Library created.");
      // session.libraryId is set server-side; go to dashboard
      nav("/library-dashboard", { replace: true });
    } catch (err) {
      setMsg(err.message || "Failed to create library");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col items-center bg-sky-50 p-8">
      <header className="mb-8">
        <img src="/AlexandriaReviewLogo.jpg" alt="Alexandria Review" style={{ height: 64 }} />
      </header>

      <div className="w-full max-w-xl bg-white rounded-lg shadow p-6">
        <h1 className="text-2xl font-semibold mb-2">Register Your Library</h1>
        <p className="text-sm text-gray-600 mb-6">
          Complete these fields to create your Library profile. Your account will be linked as the owner.
        </p>

        <form onSubmit={submit} className="space-y-3">
          <input
            className="w-full p-2 rounded border"
            placeholder="Library legal name *"
            value={form.name}
            onChange={e => upd("name", e.target.value)}
            required
          />
          <input
            className="w-full p-2 rounded border"
            placeholder="Admin email *"
            type="email"
            value={form.admin_email}
            onChange={e => upd("admin_email", e.target.value)}
            required
          />

          <input
            className="w-full p-2 rounded border"
            placeholder="Public display name (optional)"
            value={form.display_name}
            onChange={e => upd("display_name", e.target.value)}
          />
          <input
            className="w-full p-2 rounded border"
            placeholder="Website URL (optional)"
            value={form.website_url}
            onChange={e => upd("website_url", e.target.value)}
          />
          <input
            className="w-full p-2 rounded border"
            placeholder="Policy URL (optional)"
            value={form.policy_url}
            onChange={e => upd("policy_url", e.target.value)}
          />
          <input
            className="w-full p-2 rounded border"
            placeholder="Terms URL (optional)"
            value={form.terms_url}
            onChange={e => upd("terms_url", e.target.value)}
          />
          <input
            className="w-full p-2 rounded border"
            placeholder="Privacy URL (optional)"
            value={form.privacy_url}
            onChange={e => upd("privacy_url", e.target.value)}
          />
          <input
            className="w-full p-2 rounded border"
            placeholder="Short tagline (optional)"
            value={form.tagline}
            onChange={e => upd("tagline", e.target.value)}
          />
          <input
            className="w-full p-2 rounded border"
            placeholder="Logo URL (optional)"
            value={form.logo_url}
            onChange={e => upd("logo_url", e.target.value)}
          />
          <input
            className="w-full p-2 rounded border"
            placeholder="Theme (optional)"
            value={form.theme}
            onChange={e => upd("theme", e.target.value)}
          />

          <button
            disabled={busy}
            className="w-full py-3 px-6 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-lg shadow"
          >
            {busy ? "Creating…" : "Create Library"}
          </button>
        </form>

        {msg && <div className="text-sm mt-3">{msg}</div>}

        <div className="mt-6 flex gap-3">
          <button
            className="py-3 px-6 bg-gray-200 hover:bg-gray-300 rounded-lg text-lg shadow"
            onClick={() => nav("/library-dashboard")}
          >
            Back to dashboard
          </button>
          <Link
            to="/"
            className="py-3 px-6 bg-black hover:bg-gray-900 text-white rounded-lg text-lg shadow"
          >
            Return to Main Page
          </Link>
        </div>
      </div>
    </div>
  );
}
