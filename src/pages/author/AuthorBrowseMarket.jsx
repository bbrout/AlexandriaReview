// src/pages/author/AuthorBrowseMarket.jsx
import React, { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, apiJson, API_BASE } from "@/lib/api";

export default function AuthorBrowseMarket() {
  const navigate = useNavigate();
  const DEBUG = import.meta.env.VITE_DEBUG_UI === "1" || import.meta.env.DEV;

  // ----------------------------
  // Standard Author Guard (same pattern as AuthorSubmissionPage)
  // ----------------------------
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

  const isReady = useMemo(
    () =>
      !loading &&
      wallet &&
      db?.found === true &&
      (db?.orcid_id || orcidLocal),
    [loading, wallet, db, orcidLocal]
  );

  // ----------------------------
  // Dewey pickers (same endpoints as ReviewerTermsMaintenance)
  // ----------------------------
  const [deweyClasses, setDeweyClasses] = useState([]);
  const [deweyDivisions, setDeweyDivisions] = useState([]);
  const [deweySections, setDeweySections] = useState([]);

  const [classCode, setClassCode] = useState("");
  const [divisionCode, setDivisionCode] = useState("");
  const [sectionCode, setSectionCode] = useState(""); // single optional

  const [deweyError, setDeweyError] = useState("");

  // Load classes once when ready
  useEffect(() => {
    if (!isReady) return;
    let cancelled = false;

    (async () => {
      setDeweyError("");
      try {
        const { ok, json, status } = await apiJson("/api/dewey/classes");
        if (!ok) {
          if (!cancelled) {
            setDeweyError(
              `Failed to load Dewey classes (status ${status ?? "?"})`
            );
          }
          return;
        }
        if (!cancelled) {
          setDeweyClasses(Array.isArray(json?.classes) ? json.classes : []);
        }
      } catch (e) {
        if (!cancelled) {
          setDeweyError(`Error loading Dewey classes: ${e?.message || String(e)}`);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isReady]);

  // When class changes, load divisions
  useEffect(() => {
    if (!isReady) return;

    if (!classCode) {
      setDeweyDivisions([]);
      setDivisionCode("");
      setDeweySections([]);
      setSectionCode("");
      return;
    }

    let cancelled = false;
    (async () => {
      setDeweyError("");
      try {
        const { ok, json, status } = await apiJson(`/api/dewey/divisions/${classCode}`);
        if (!ok) {
          if (!cancelled) {
            setDeweyError(
              `Failed to load divisions for class ${classCode} (status ${status ?? "?"})`
            );
          }
          setDeweyDivisions([]);
          return;
        }
        if (!cancelled) {
          const divs = Array.isArray(json?.divisions) ? json.divisions : [];
          setDeweyDivisions(divs);
          setDivisionCode("");
          setDeweySections([]);
          setSectionCode("");
        }
      } catch (e) {
        if (!cancelled) {
          setDeweyError(`Error loading divisions: ${e?.message || String(e)}`);
        }
        setDeweyDivisions([]);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [classCode, isReady]);

  // When division changes, load sections
  useEffect(() => {
    if (!isReady) return;

    if (!divisionCode) {
      setDeweySections([]);
      setSectionCode("");
      return;
    }

    let cancelled = false;
    (async () => {
      setDeweyError("");
      try {
        const { ok, json, status } = await apiJson(`/api/dewey/sections/${divisionCode}`);
        if (!ok) {
          if (!cancelled) {
            setDeweyError(
              `Failed to load sections for division ${divisionCode} (status ${status ?? "?"})`
            );
          }
          setDeweySections([]);
          return;
        }
        if (!cancelled) {
          const secs = Array.isArray(json?.sections) ? json.sections : [];
          setDeweySections(secs);
          setSectionCode(""); // reset
        }
      } catch (e) {
        if (!cancelled) {
          setDeweyError(`Error loading sections: ${e?.message || String(e)}`);
        }
        setDeweySections([]);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [divisionCode, isReady]);

  // ----------------------------
  // Market browse
  // ----------------------------
  const BROWSE_URL = "/api/author/market/browse";

  const [searching, setSearching] = useState(false);
  const [fieldError, setFieldError] = useState("");
  const [results, setResults] = useState([]);
  const [searched, setSearched] = useState(false);

   const submitSearch = async () => {
    setFieldError("");
    setResults([]);
    setSearched(true);

    if (!classCode || !divisionCode) {
      setFieldError("Please choose a Dewey class and division.");
      return;
    }

    const qs =
      `class_code=${encodeURIComponent(classCode)}` +
      `&division_code=${encodeURIComponent(divisionCode)}` +
      `&section_code=${encodeURIComponent(sectionCode || "")}`;

    setSearching(true);
    try {
      const { ok, json, status } = await apiJson(`${BROWSE_URL}?${qs}`);
      if (!ok) {
        setFieldError(
          `Browse failed (status ${status ?? "?"}). ${json?.error || ""}`
        );
        setSearching(false);
        return;
      }
      setResults(Array.isArray(json?.journals) ? json.journals : []);
      setSearching(false);
    } catch (e) {
      setFieldError(`Browse failed: ${e?.message || String(e)}`);
      setSearching(false);
    }
  };

  const clearSearch = () => {
    setClassCode("");
    setDivisionCode("");
    setSectionCode("");
    setDeweyDivisions([]);
    setDeweySections([]);
    setResults([]);
    setFieldError("");
    setDeweyError("");
    setSearched(false);
  };


  // ----------------------------
  // Render
  // ----------------------------
  return (
    <div className="min-h-screen bg-gray-50 text-gray-900 px-4 py-10">
      <div className="max-w-4xl mx-auto">
        <h1 className="text-3xl font-bold mb-2">Browse Reviewer Market</h1>
        <p className="text-sm text-gray-600 mb-6">
          Select a Dewey category and search for journals with active contracts,
          including the number of reviewers available in that category.
        </p>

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
              <p className="mb-1">
                <span className="font-semibold">Wallet:</span>{" "}
                <span className="font-mono break-all">{wallet}</span>
              </p>
              <p>
                <span className="font-semibold">ORCID ID:</span>{" "}
                {db.orcid_id}
              </p>
            </div>

            <div className="rounded-xl border bg-white p-6 shadow-sm mb-6">
              <h2 className="text-lg font-semibold mb-4">Choose Category</h2>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-sm font-medium mb-1">
                    Main Class (0xx–9xx)
                  </label>
                  <select
                    value={classCode}
                    onChange={(e) => setClassCode(e.target.value)}
                    className="w-full border rounded p-2 text-sm bg-white"
                  >
                    <option value="">— Select a class —</option>
                    {deweyClasses.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.code} — {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-sm font-medium mb-1">
                    Division
                  </label>
                  <select
                    value={divisionCode}
                    onChange={(e) => setDivisionCode(e.target.value)}
                    className="w-full border rounded p-2 text-sm bg-white"
                    disabled={!classCode}
                  >
                    <option value="">— Select a division —</option>
                    {deweyDivisions.map((d) => (
                      <option key={d.code} value={d.code}>
                        {d.code} — {d.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-sm font-medium mb-1">
                    Section (optional)
                  </label>
                  <select
                    value={sectionCode}
                    onChange={(e) => setSectionCode(e.target.value)}
                    className="w-full border rounded p-2 text-sm bg-white"
                    disabled={!divisionCode}
                  >
                    <option value="">— Any section —</option>
                    {deweySections.map((s) => (
                      <option key={s.code} value={s.code}>
                        {s.code} — {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {deweyError && (
                <div className="text-xs text-red-600 mt-3">{deweyError}</div>
              )}

              {fieldError && (
                <div className="bg-red-100 border border-red-400 text-red-700 text-sm p-2 rounded mt-4">
                  {fieldError}
                </div>
              )}

              <div className="flex flex-wrap gap-3 mt-6">
                <button
                  onClick={submitSearch}
                  disabled={searching}
                  className="px-4 py-2 rounded bg-blue-600 hover:bg-blue-700 text-white text-sm disabled:opacity-50"
                >
                  {searching ? "Searching…" : "Submit Search"}
                </button>

                <button
                  onClick={clearSearch}
                  disabled={searching}
                  className="px-4 py-2 rounded bg-gray-300 hover:bg-gray-400 text-sm disabled:opacity-50"
                >
                  Clear Search
                </button>

                <button
                  onClick={() => navigate("/author/market")}
                  className="px-4 py-2 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-sm"
                >
                  Return to Author/Reviewer Market
                </button>
              </div>
            </div>

            <div className="rounded-xl border bg-white p-6 shadow-sm">
              <h2 className="text-lg font-semibold mb-3">Matching Journals</h2>

              {!searched ? (
                <p className="text-sm text-gray-600">
                  No results yet. Choose a category and click{" "}
                  <span className="font-semibold">Submit Search</span>.
                </p>
              ) : results.length === 0 ? (
                <p className="text-sm text-gray-600">
                  No matches found for the selected category.
                </p>
              ) : (
                <div className="overflow-auto">
                  <table className="min-w-full text-sm">
                    <thead>
                      <tr className="text-left border-b">
                        <th className="py-2 pr-4">Journal</th>
                        <th className="py-2 pr-4 text-right">Reviewers (in category)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {results.map((row) => (
                        <tr key={row.journal_id} className="border-b align-middle">
                          <td className="py-2 pr-6 whitespace-nowrap">
                            <span className="font-medium">
                              {row.journal_name || "Journal"}
                            </span>
                          </td>
                           <td className="py-2 pr-4 text-right tabular-nums whitespace-nowrap">
                            {Number.isFinite(Number(row.reviewer_count))
                              ? Number(row.reviewer_count)
                              : (row.reviewer_count ?? 0)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {DEBUG && (
              <pre className="mt-6 p-3 bg-gray-50 border text-xs text-gray-600 overflow-auto">
                {JSON.stringify(
                  {
                    apiBaseAtRuntime: API_BASE,
                    wallet,
                    db,
                    classCode,
                    divisionCode,
                    sectionCode,
                    resultsCount: results.length,
                  },
                  null,
                  2
                )}
              </pre>
            )}
          </>
        ) : null}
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
