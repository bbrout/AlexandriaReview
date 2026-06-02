// src/pages/reviewer/ReviewerOrcidCallback.jsx
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { api } from "@/lib/api";

const isEth = (w) => /^0x[0-9a-fA-F]{40}$/.test(String(w || "").trim());
const norm  = (w) => String(w || "").trim().toLowerCase();

export default function ReviewerOrcidCallback() {
  const navigate = useNavigate();
  const DEBUG = (import.meta.env.VITE_DEBUG_UI === "1") || import.meta.env.DEV;

  const [status, setStatus] = React.useState("Starting ORCID exchange…");
  const [canProceed, setCanProceed] = React.useState(false);

  // Debug panels
  const [exReq, setExReq] = React.useState(null);      // { url, method, body, ts }
  const [exStatus, setExStatus] = React.useState(null);
  const [exJson, setExJson] = React.useState(null);
  const [exError, setExError] = React.useState(null);

  const [chkStatus, setChkStatus] = React.useState(null);
  const [chkJson, setChkJson] = React.useState(null);
  const [chkError, setChkError] = React.useState(null);

  // remember wallet after a successful exchange so Retry works without re-exchanging
  const walletRef = React.useRef("");

  const pretty = (obj) => JSON.stringify(obj, null, 2);

  // single source of truth for which wallet to use on "check" calls
  const pickWallet = (candidate) => {
    const fromArg   = norm(candidate || "");
    const fromRef   = norm(walletRef.current || "");
    const fromStore = norm(sessionStorage.getItem("wallet") || "");
    const chosen = fromArg || fromRef || fromStore;
    return isEth(chosen) ? chosen : "";
  };

  const doCheckReviewer = async (walletCandidate) => {
    const wallet = pickWallet(walletCandidate);
    if (!wallet) {
      setChkError("no_wallet");
      setChkStatus(400);
      setChkJson({ error: "missing_wallet" });
      setStatus("Missing wallet; cannot confirm record.");
      setCanProceed(false);
      return;
    }

    try {
      setStatus("Confirming reviewer record in DB…");
      const resp = await api(`/api/check-reviewer/${encodeURIComponent(wallet)}`);
      setChkStatus(resp.status);

      let body = null;
      try {
        body = await resp.json();
      } catch {
        const txt = await resp.text(); // read ONCE
        body = { parseError: "non-JSON", preview: txt.slice(0, 200) };
      }
      setChkJson(body);

      const exists = !!body?.exists;
      const oid = body?.orcidId || body?.orcid_id || "";

      if (resp.ok && exists && oid) {
        localStorage.setItem("orcid_id", oid);
        setStatus("Reviewer record confirmed.");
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

  // Perform the exchange, then confirm in DB
  
React.useEffect(() => {
  let aborted = false;

  (async () => {
    try {
      const params = new URLSearchParams(window.location.search);
      const code  = params.get("code")  || "";
      const state = params.get("state") || "";

      if (!code || !state) {
        setExStatus(400);
        setExJson({ ok: false, error: "missing_code_or_state" });
        setStatus("Missing ORCID code or state.");
        setCanProceed(false);
        return;
      }

      setStatus("Exchanging ORCID code…");
      const ex = await api("/api/reviewer/orcid/exchange", {
        method: "POST",
        body: JSON.stringify({ code, state }),
      });

      let exBody = null;
      try { exBody = await ex.json(); }
      catch { exBody = { raw: (await ex.text()).slice(0, 200) }; }

      setExStatus(ex.status);
      setExJson(exBody);

      if (!ex.ok || !exBody?.ok) {
        setExError(exBody?.error || `HTTP ${ex.status}`);
        setStatus("Token exchange failed.");
        setCanProceed(false);
        localStorage.setItem(
            "reviewerRegistrationError",
          exBody?.message || exBody?.error || "Reviewer registration failed."
        );

        navigate("/reviewer/register", { replace: true });

        return;
      }

      const walletServer = exBody.wallet ? norm(exBody.wallet) : "";
      const walletLocal  = norm(sessionStorage.getItem("wallet") || "");
      const wallet       = walletServer || walletLocal;

      if (!isEth(wallet)) {
        setStatus("Exchange ok, but missing/invalid wallet to confirm record.");
        setCanProceed(false);
        return;
      }

      if (aborted) return;

      // Confirm in DB, then go **directly** to dashboard
      setStatus("Confirming reviewer record…");
      const resp = await api(`/api/check-reviewer/${encodeURIComponent(wallet)}`);
      setChkStatus(resp.status);

      let body = null;
      try { body = await resp.json(); }
      catch { body = { raw: (await resp.text()).slice(0, 200) }; }

      setChkJson(body);

      if (resp.ok && body?.exists && (body?.orcidId || body?.orcid_id)) {
        const oid = body.orcidId || body.orcid_id;
        localStorage.setItem("orcid_id", oid);
        navigate("/reviewer/register", { replace: true });
        return;
      }

      setStatus("Record not confirmed yet (or request failed).");
      setCanProceed(false);
    } catch (e) {
      setExError(String(e));
      setStatus("Unexpected error in callback.");
      setCanProceed(false);
    }
  })();

  return () => { aborted = true; };
}, []); // run once on mount

  // (No auto-return; callback routes directly to dashboard on success)

  const goPortal = () => navigate("/reviewer/register");
  const goHome   = () => navigate("/");

  // ---------- RENDER ----------
  if (!DEBUG) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-gray-50 text-gray-900 px-4">
        <h1 className="text-2xl font-semibold mb-2">Linking ORCID…</h1>
        <p className="text-gray-600 mb-6">{status}</p>

        {!canProceed && (
          <div className="flex gap-3">
            <button onClick={goPortal} className="py-2 px-4 rounded bg-blue-600 hover:bg-blue-700 text-white">
              Back to Reviewer Portal
            </button>
            <button onClick={goHome} className="py-2 px-4 rounded bg-gray-500 hover:bg-gray-600 text-white">
              Home
            </button>
          </div>
        )}
      </div>
    );
  }

  // Full debug console (DEBUG = true)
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
        <h1 style={{ fontSize: 22, fontWeight: 700, marginBottom: 8 }}>ORCID Callback Debug Console</h1>
        <div style={{ marginBottom: 16, color: "#a7f3d0" }}>{status}</div>

        <div style={{ display: "flex", gap: 16, flexWrap: "wrap", marginBottom: 16 }}>
          <button
            onClick={() => doCheckReviewer()}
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
            Back to Reviewer Registration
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
        </div>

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
            <h2 style={{ margin: 0, marginBottom: 6, color: "#5eead4" }}>Check-Reviewer Response</h2>
            <pre style={{ whiteSpace: "pre-wrap" }}>
              {pretty({ status: chkStatus, error: chkError, body: chkJson })}
            </pre>
          </section>

          <section style={{ border: "1px solid #064e3b", borderRadius: 12, padding: 12 }}>
            <h2 style={{ margin: 0, marginBottom: 6, color: "#5eead4" }}>Hints</h2>
            <ul style={{ marginTop: 0 }}>
              <li>If <code>status: 503</code> and <code>parseError: non-JSON</code>, your proxy returned an HTML error page.</li>
              <li>If <code>exStatus</code> ≠ 200, token exchange failed (check redirect URI & client/secret on server).</li>
              <li>If <code>db_affected_rows: 0</code> but <code>ok: true</code>, the wallet likely already exists.</li>
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}
