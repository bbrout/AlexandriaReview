import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, API_BASE } from "@/lib/api";

export default function AuthorManageSubmissions() {
  const navigate = useNavigate();
  const DEBUG = (import.meta.env.VITE_DEBUG_UI === "1") || import.meta.env.DEV;

  const [loading, setLoading] = useState(true);
  const [statusMsg, setStatusMsg] = useState("Initializing…");
  const [wallet, setWallet] = useState(null);
  const [orcidLocal, setOrcidLocal] = useState(null);
  const [db, setDb] = useState({
    fetched: false,
    found: null,
    orcid_id: null,
    date_registered: null,
  });
  const [guardFailed, setGuardFailed] = useState(false);

  const fatal = (msg) => {
    setStatusMsg(msg);
    setGuardFailed(true);
    setLoading(false);
  };

  const checkAuthor = async (w) => {
    const resp = await api(`/api/check-author/${w}`);
    const json = await resp.json();
    if (!resp.ok) throw new Error(`check-author failed: ${resp.status}`);
    return {
      exists: !!json?.exists,
      orcid_id: json?.orcidId || json?.orcid_id || null,
      date_registered: json?.date_registered || null,
    };
  };

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        setLoading(true);

        const w = (sessionStorage.getItem("wallet") || "").toLowerCase();
        const ol = localStorage.getItem("orcid_id") || null;

        if (!w || !ol) {
          fatal("You must connect your wallet and ORCID iD before proceeding.");
          return;
        }

        setWallet(w);
        setOrcidLocal(ol);

        const data = await checkAuthor(w);

        if (!data?.exists || !data?.orcid_id) {
          fatal("Author record not found or ORCID not linked.");
          return;
        }

        // Sync local ORCID to DB (same behavior as dashboard/submission page)
        localStorage.setItem("orcid_id", data.orcid_id);

        if (ol && data.orcid_id && ol !== data.orcid_id) {
          fatal("ORCID mismatch detected between local and database.");
          return;
        }

        if (!cancelled) {
          setDb({
            fetched: true,
            found: true,
            orcid_id: data.orcid_id,
            date_registered: data.date_registered,
          });
          setLoading(false);
        }
      } catch (e) {
        fatal("Network or server error while validating author session.");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const isReady =
    !loading &&
    wallet &&
    db?.found === true &&
    (db?.orcid_id || orcidLocal);

  return (
    <div className="min-h-screen bg-gray-50 text-gray-900 px-4 py-10">
      <div className="max-w-3xl mx-auto">
        <h1 className="text-3xl font-bold mb-2">Manage Submissions</h1>

        {/* Guard failure modal */}
        {guardFailed && (
          <Modal
            title="Sign-in required"
            message={statusMsg}
            onConfirm={() => navigate("/", { replace: true })}
          />
        )}

        {loading ? (
          <p>Validating author credentials…</p>
        ) : isReady ? (
          <>
            <div className="rounded-xl border bg-white p-4 shadow-sm mb-6">
              <p className="mb-2">
                <span className="font-semibold">Wallet:</span>{" "}
                <span className="font-mono break-all">{wallet}</span>
              </p>
              <p>
                <span className="font-semibold">ORCID ID:</span>{" "}
                {db.orcid_id}
              </p>
            </div>

            <div className="rounded-xl border bg-white p-6 shadow-sm mb-6">
              <p className="font-semibold mb-2">Placeholder page</p>
              <p className="text-sm text-gray-600">
                This is a placeholder page. Next we’ll build the actual
                submission manager (list submissions, statuses, revisions,
                uploads, and routing into the author/reviewer workflow).
              </p>
            </div>

            <div className="flex flex-wrap justify-center gap-3 mt-6">
              <button
                onClick={() => navigate("/author/submission-upload")}
                className="py-2 px-4 bg-blue-600 hover:bg-blue-700 text-white rounded-lg"
              >
                Upload Submission
              </button>
              <button
                onClick={() => navigate("/author/submission")}
                className="py-2 px-4 bg-green-600 hover:bg-green-700 text-white rounded-lg"
              >
                Return to Author Submission
              </button>
              <button
                onClick={() => navigate("/author-dashboard")}
                className="py-2 px-4 bg-blue-600 hover:bg-blue-700 text-white rounded-lg"
              >
                Back to Dashboard
              </button>
              <button
                onClick={() => navigate("/")}
                className="py-2 px-4 bg-gray-200 hover:bg-gray-300 text-gray-900 rounded-lg"
              >
                Main Menu
              </button>
            </div>
          </>
        ) : null}

        {/* Debug block */}
        {DEBUG && (
          <div className="mt-8 w-full max-w-3xl text-left">
            <h2 className="text-lg font-semibold mb-2">Debug</h2>
            <div className="rounded-md border bg-white p-3 overflow-auto">
              <pre className="text-xs leading-5 whitespace-pre-wrap break-words">
                {JSON.stringify(
                  {
                    apiBaseAtRuntime: API_BASE,
                    loading,
                    wallet,
                    orcidLocal,
                    db,
                    statusMsg,
                  },
                  null,
                  2
                )}
              </pre>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/* ---------- Modal ---------- */
function Modal({ title, message, onConfirm }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50 px-4">
      <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
        <h2 className="text-lg font-bold mb-3">{title}</h2>
        <p className="text-sm text-gray-700 mb-6">{message}</p>
        <div className="flex justify-end">
          <button
            onClick={onConfirm}
            className="py-2 px-4 bg-blue-600 hover:bg-blue-700 text-white rounded-lg"
          >
            Return to Main Menu
          </button>
        </div>
      </div>
    </div>
  );
}
