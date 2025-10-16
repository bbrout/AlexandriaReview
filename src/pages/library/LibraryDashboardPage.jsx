// src/pages/library/LibraryDashboardPage.jsx
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

const API = import.meta.env.VITE_API_BASE; // e.g., https://ar-api.alexandriareview.org

export default function LibraryDashboardPage() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [me, setMe] = useState(null);            // { account, library }
  const [notSignedIn, setNotSignedIn] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError("");
      setNotSignedIn(false);

      try {
        const res = await fetch(`${API}/api/library-auth/me`, {
          credentials: "include",
        });

        if (cancelled) return;

        if (res.status === 401) {
          setNotSignedIn(true);
          setMe(null);
          return;
        }
        if (!res.ok) {
          const text = await res.text().catch(() => "");
          throw new Error(text || `HTTP ${res.status}`);
        }

        const data = await res.json();
        if (!cancelled) setMe(data);
      } catch (e) {
        if (!cancelled) setError(e.message || "Failed to load");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, []);

  const goHome = () => navigate("/", { replace: true });

  if (loading) return <div className="p-6">Loading…</div>;

  if (notSignedIn) {
    return (
      <div className="p-6 space-y-3">
        <h1 className="text-xl font-semibold">Library Dashboard</h1>
        <p>Not signed in.</p>
        <button className="px-4 py-2 rounded bg-black text-white" onClick={goHome}>
          Return to Main Page
        </button>
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-6 space-y-3">
        <h1 className="text-xl font-semibold">Library Dashboard</h1>
        <p className="text-red-600">Error: {error}</p>
        <button className="px-4 py-2 rounded bg-black text-white" onClick={goHome}>
          Return to Main Page
        </button>
      </div>
    );
  }

  const email = me?.account?.email || "(unknown)";
  const libName = me?.library?.name || "(no library found)";

  return (
    <div className="p-6 space-y-4">
      <h1 className="text-xl font-semibold">Library Dashboard</h1>
      <div className="space-y-1">
        <p><span className="font-medium">Email:</span> {email}</p>
        <p><span className="font-medium">Library:</span> {libName}</p>
      </div>
      <button className="px-4 py-2 rounded bg-black text-white" onClick={goHome}>
        Return to Main Page
      </button>
    </div>
  );
}
