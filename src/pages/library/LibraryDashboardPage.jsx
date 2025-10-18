// src/pages/library/LibraryDashboardPage.jsx
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

const API = import.meta.env.VITE_API_BASE;

export default function LibraryDashboardPage() {
  const navigate = useNavigate();

  // data
  const [me, setMe] = useState(null);              // { account, library }
  // ui
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  // create-library form (shown only when signed-in but no library)
  const [showCreate, setShowCreate] = useState(false);
  const [libName, setLibName] = useState("");
  const [adminEmail, setAdminEmail] = useState("");

  async function fetchJSON(url, opts = {}) {
    const res = await fetch(url, { credentials: "include", ...opts });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      const e = new Error(text || `HTTP ${res.status}`);
      e.status = res.status;
      throw e;
    }
    return res.json();
  }

  async function loadMe() {
    setLoading(true);
    setErr("");
    setMsg("");
    try {
      const data = await fetchJSON(`${API}/api/library-auth/me`);
      setMe(data);
      // prefill adminEmail when there is no library yet
      if (!data?.library) setAdminEmail(data?.account?.email || "");
    } catch (e) {
      if (e?.status === 401) {
        // Not signed in — show error and only “Return to Main Page”
        setErr("You are not signed in.");
      } else {
        setErr(e.message || "Failed to load");
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadMe();
  }, []);

  async function handleCreateLibrary(e) {
    e.preventDefault();
    setErr("");
    setMsg("");
    try {
      await fetchJSON(`${API}/api/libraries`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: libName,
          admin_email: adminEmail,
        }),
      });
      setMsg("Library created.");
      setShowCreate(false);
      setLibName("");
      await loadMe(); // refresh to show the new library
    } catch (e) {
      setErr(e.message || "Failed to create library");
    }
  }

  async function handleSignOut() {
    try {
      await fetch(`${API}/api/library-auth/logout`, {
        method: 'POST',
        credentials: 'include',
      });
    } catch (_) {
      // ignore network errors; we’ll still bounce to home
    } finally {
      window.location.href = '/'; // hard redirect to clear state
    }
  }

  // ---------- RENDER ----------
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div>Library Dashboard<br/>Loading…</div>
      </div>
    );
  }

  // Not signed in (401 path)
  if (err && err.toLowerCase().includes("not signed in")) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-sky-50 p-8">
        <h2 className="text-2xl font-semibold mb-4">Library Dashboard</h2>
        <p className="mb-6 text-red-600">{err}</p>
        <div className="space-y-6 w-full max-w-xs">
          <button
            onClick={() => navigate("/")}
            className="w-full py-3 px-6 bg-black hover:bg-gray-900 text-white rounded-lg text-lg shadow"
          >
            Return to Main Page
          </button>
        </div>
      </div>
    );
  }

  // Signed in
  const email = me?.account?.email || "(unknown)";
  const library = me?.library;

  return (
    <div className="min-h-screen flex flex-col items-center justify-start bg-sky-50 p-8">
      <h1 className="text-3xl font-bold mb-4">Library Dashboard</h1>
      <div className="mb-4 text-gray-700">
        <div><strong>Email:</strong> {email}</div>
        <div>
          <strong>Library:</strong>{" "}
          {library ? library.name : "(no library found)"}
        </div>
      </div>

      {msg && <div className="mb-4 text-green-700">{msg}</div>}
      {err && <div className="mb-4 text-red-600">{err}</div>}

    {/* when no library found: /*}
      {!me?.library && (
        <div className="mt-4">
          <p className="mb-3">Library: <em>(no library found)</em></p>
          <button
            className="py-2 px-4 bg-blue-600 hover:bg-blue-700 text-white rounded"
            onClick={() => navigate('/library/onboarding')}
          >
            Register your library
          </button>
        </div>
      )}

      {/* When library exists: show actions */}
      {library && (
        <div className="space-y-6 w-full max-w-xs">
          <button
            onClick={() => navigate("/")}
            className="w-full py-3 px-6 bg-black hover:bg-gray-900 text-white rounded-lg text-lg shadow"
          >
            Return to Main Page
          </button>

          <button
            onClick={() => navigate("/library/journals")} // Placeholder route for now
            className="w-full py-3 px-6 bg-purple-600 hover:bg-purple-700 text-white rounded-lg text-lg shadow"
          >
            Manage Journals
          </button>

          <button
            onClick={handleSignOut}
            className="w-full py-3 px-6 bg-red-600 hover:bg-red-700 text-white rounded-lg text-lg shadow"
          >
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}
