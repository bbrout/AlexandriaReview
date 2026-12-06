// src/pages/author/AuthorOrcidCallback.jsx
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { api } from "@/lib/api";

export default function AuthorOrcidCallback() {
  const navigate = useNavigate();
  const DEBUG = (import.meta.env.VITE_DEBUG_UI === "1") || import.meta.env.DEV;

  const [status, setStatus] = React.useState("Starting ORCID exchange…");
  const [canProceed, setCanProceed] = React.useState(false);

  // what we sent
  const [exReq, setExReq] = React.useState(null);
  // exchange response
  const [exStatus, setExStatus] = React.useState(null);
  const [exJson, setExJson] = React.useState(null);
  const [exError, setExError] = React.useState(null);

  // check-author response
  const [chkStatus, setChkStatus] = React.useState(null);
  const [chkJson, setChkJson] = React.useState(null);
  const [chkError, setChkError] = React.useState(null);

  // stash so we can retry check without repeating exchange
  const walletRef = React.useRef("");

  const pretty = (obj) => JSON.stringify(obj, null, 2);

  const doCheckAuthor = async () => {
    try {
      setStatus("Confirming author record in DB…");
      const resp = await api(`/api/check-author/${encodeURIComponent(walletRef.current)}`);
      setChkStatus(resp.status);
      let body;
      try {
        body = await resp.json();
      } catch {
        const txt = await resp.text();
        body = { parseError: "non-JSON response", preview: txt.slice(0, 200) };
      }
      setChkJson(body);
      const oid = body?.orcidId || body?.orcid_id || "";
      if (resp.ok && body?.exists && oid) {
        localStorage.setItem("orcid_id", oid);
        setStatus("Author record confirmed.");
        // success path
        setCanProceed(true);
      } else {
        setStatus("Record not confirmed yet (or request failed).");
        setCanProceed(false);
      }
    } catch (e) {
      setChkError(String(e));
      setStatus("Network error while confirming record.");
      setCanProceed(false);
    }
  };

  React.useEffect(() => {
    let aborted = false;
    (async () => {
      try {
        const params = new URLSearchParams(window.location.search);
        const code = params.get("code") || "";
        const wallet = (sessionStorage.getItem("wallet") || "").toLowerCase();
        walletRef.current = wallet;

        setExReq({ codePresent: !!code, wallet });

        if (!code) {
          setStatus("Missing ORCID authorization code.");
          return;
        }
        if (!wallet) {
          setStatus("Missing wallet (please reconnect on the Author Portal).");
          return;
        }

        setStatus("Exchanging ORCID code for token…");
        let exBody = null;
        try {
          const ex = await api("/api/orcid/exchange", {
            method: "POST",
            body: JSON.stringify({
              code,
              wallet,
              state: new URLSearchParams(
                window.location.search
              ).get("state") || ""
            }),
          });
          setExStatus(ex.status);
          try {
            exBody = await ex.json();
          } catch {
            const txt = await ex.text();
            exBody = { parseError: "non-JSON response", preview: txt.slice(0, 200) };
          }
          setExJson(exBody);

          if (!ex.ok || !exBody?.ok) {
            setExError(exBody?.error || `HTTP ${ex.status}`);
            setStatus("Token exchange failed.");
            setCanProceed(false);
            return;
          }

          window.history.replaceState(
            {},
            document.title,
            window.location.pathname
          );
        } catch (e) {
          setExError(String(e));
          setStatus("Network error during ORCID exchange.");
          setCanProceed(false);
          return;
        }

        if (aborted) return;

        // Now try to confirm in DB
        await doCheckAuthor();

      } catch {
        setStatus("Unexpected error in callback.");
        setCanProceed(false);
      }
    })();
    return () => { aborted = true; };
  }, []);

  // When DEBUG is off: auto-proceed once confirmed
  React.useEffect(() => {
    if (!DEBUG && canProceed) {
      // signal Landing to re-check once, then go to Landing (sentinel will route to dashboard)
      localStorage.setItem("postOrcidReturn", "/author/landing");
      navigate("/author/landing", { replace: true });
    }
  }, [DEBUG, canProceed, navigate]);

  const goPortal = () => navigate("/author");
  const goHome = () => navigate("/");

  // ---------- RENDER ----------
  if (!DEBUG) {
    // Minimal UX (no debug console)
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-gray-50 text-gray-900 px-4">
        <h1 className="text-2xl font-semibold mb-2">Linking ORCID…</h1>
        <p className="text-gray-600 mb-6">{status}</p>
        {!canProceed && (
          <div className="flex gap-3">
            <button
              onClick={goPortal}
              className="py-2 px-4 rounded bg-blue-600 hover:bg-blue-700 text-white"
            >
              Back to Author Portal
            </button>
            <button
              onClick={goHome}
              className="py-2 px-4 rounded bg-gray-500 hover:bg-gray-600 text-white"
            >
              Home
            </button>
          </div>
        )}
        {/* No proceed button in callback; Landing is the sentinel */}
      </div>
    );
  }

  // Full debug console (only when DEBUG true)
  return (
    <div
      style={{
        minHeight: "100vh",
        background: "black",
        color: "#00ff66",
        fontFamily:
          "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace",
        padding: 24,
      }}
    >
      <div style={{ maxWidth: 1100, margin: "0 auto" }}>
        <h1 style={{ fontSize: 22, fontWeight: 700, marginBottom: 8 }}>
          ORCID Callback Debug Console
        </h1>
        <div style={{ marginBottom: 16, color: "#a7f3d0" }}>{status}</div>

        <div style={{ display: "flex", gap: 16, flexWrap: "wrap", marginBottom: 16 }}>
          <button
            onClick={doCheckAuthor}
            style={{
              padding: "10px 14px",
              borderRadius: 8,
              border: "1px solid #10b981",
              background: "#065f46",
              color: "white",
              cursor: "pointer",
            }}
          >
            Retry Check
          </button>
          <button
            onClick={goPortal}
            style={{
              padding: "10px 14px",
              borderRadius: 8,
              border: "1px solid #eab308",
              background: "#713f12",
              color: "white",
              cursor: "pointer",
            }}
          >
            Back to Author Portal
          </button>
          <button
            onClick={goHome}
            style={{
              padding: "10px 14px",
              borderRadius: 8,
              border: "1px solid #6b7280",
              background: "#111827",
              color: "white",
              cursor: "pointer",
            }}
          >
            Home
          </button>
          {/* No proceed button in debug mode either */}
        </div>

        {/* DEBUG PANELS */}
        {DEBUG && (
          <div style={{ display: "grid", gap: 16, gridTemplateColumns: "1fr 1fr" }}>
            <section style={{ border: "1px solid #064e3b", borderRadius: 12, padding: 12 }}>
              <h2 style={{ margin: 0, marginBottom: 6, color: "#5eead4" }}>Exchange Request</h2>
              <pre style={{ whiteSpace: "pre-wrap" }}>{pretty(exReq)}</pre>
            </section>

            <section style={{ border: "1px solid #064e3b", borderRadius: 12, padding: 12 }}>
              <h2 style={{ margin: 0, marginBottom: 6, color: "#5eead4" }}>Exchange Response</h2>
              <pre style={{ whiteSpace: "pre-wrap" }}>
                {pretty({ status: exStatus, error: exError, body: exJson })}
              </pre>
            </section>

            <section style={{ border: "1px solid #064e3b", borderRadius: 12, padding: 12 }}>
              <h2 style={{ margin: 0, marginBottom: 6, color: "#5eead4" }}>Check-Author Response</h2>
              <pre style={{ whiteSpace: "pre-wrap" }}>
                {pretty({ status: chkStatus, error: chkError, body: chkJson })}
              </pre>
            </section>

            <section style={{ border: "1px solid #064e3b", borderRadius: 12, padding: 12 }}>
              <h2 style={{ margin: 0, marginBottom: 6, color: "#5eead4" }}>Hints</h2>
              <ul style={{ marginTop: 0 }}>
                <li>If <code>status: 503</code> and <code>parseError: non-JSON</code>, your proxy returned an HTML error page. Retry Check after backend is up.</li>
                <li>If <code>exStatus</code> ≠ 200, token exchange failed (check redirect URI & client/secret on server).</li>
                <li>If <code>db_affected_rows: 0</code> but <code>ok: true</code>, the wallet likely already exists.</li>
              </ul>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
