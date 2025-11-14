// src/pages/library/journal/JournalTermsMaintenance.jsx
import React, { useEffect, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { apiJson } from "@/lib/api";

export default function JournalTermsMaintenance() {
  const navigate = useNavigate();
  const location = useLocation();
  const params = useParams();

  // Try to get journalId from:
  // 1) route param :journalId (if you wire it that way)
  // 2) query string ?id=...
  // 3) location.state.journal?.id from a link
  const searchParams = new URLSearchParams(location.search);
  const qsId = Number(searchParams.get("id") || 0);

  const stateJournal = location.state?.journal || null;

  const journalId =
    Number(params.journalId || 0) ||
    (stateJournal?.id || 0) ||
    qsId;

  const journalName = stateJournal?.name || "Selected Journal";

  const [loading, setLoading] = useState(true);
  const [gateError, setGateError] = useState("");

  const [terms, setTerms] = useState(null);

  // Form fields
  const [initialAskPercent, setInitialAskPercent] = useState("");
  const [maxGasPriceGwei, setMaxGasPriceGwei] = useState("50.00");

  // Dewey
  const [deweyClasses, setDeweyClasses] = useState([]);
  const [deweyDivisions, setDeweyDivisions] = useState([]);
  const [deweySections, setDeweySections] = useState([]);

  const [classCode, setClassCode] = useState("");
  const [divisionCode, setDivisionCode] = useState("");
  const [sectionCodes, setSectionCodes] = useState([]);

  const [deweyError, setDeweyError] = useState("");
  const [fieldError, setFieldError] = useState("");

  const [saving, setSaving] = useState(false);

  const DEBUG =
    import.meta.env.VITE_DEBUG_UI === "1" || import.meta.env.DEV;

  // ------------------------------------------------------------
  // Gate: must have a valid journalId
  // ------------------------------------------------------------
  useEffect(() => {
    if (!journalId) {
      setGateError(
        "No journal selected. Please go back to the journal dashboard and select a journal."
      );
      setLoading(false);
    }
  }, [journalId]);

  // ------------------------------------------------------------
  // Load existing journal terms (if any)
  // GET /api/journals/:id/terms
  // ------------------------------------------------------------
  useEffect(() => {
    if (!journalId) return;
    let cancelled = false;

    (async () => {
      setLoading(true);
      setGateError("");
      try {
        const { ok, json, status } = await apiJson(
          `/api/journals/${journalId}/terms`
        );
        if (!ok) {
          if (!cancelled) {
            setGateError(
              `Failed to load journal terms (status ${status ?? "?"}). ${
                json?.error || ""
              }`
            );
            setLoading(false);
          }
          return;
        }
        if (!cancelled) {
          setTerms(json?.terms || null);
          setLoading(false);
        }
      } catch (e) {
        if (!cancelled) {
          setGateError(
            `Error loading journal terms: ${e?.message || String(e)}`
          );
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [journalId]);

  // ------------------------------------------------------------
  // Load Dewey classes (for *new* terms only)
  // ------------------------------------------------------------
  useEffect(() => {
    if (!journalId || terms) return; // only needed for first-time setup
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
          setDeweyError(
            `Error loading Dewey classes: ${e?.message || String(e)}`
          );
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [journalId, terms]);

  // Load divisions when class changes
  useEffect(() => {
    if (!classCode) {
      setDeweyDivisions([]);
      setDivisionCode("");
      setDeweySections([]);
      setSectionCodes([]);
      return;
    }
    let cancelled = false;

    (async () => {
      setDeweyError("");
      try {
        const { ok, json, status } = await apiJson(
          `/api/dewey/divisions/${classCode}`
        );
        if (!ok) {
          if (!cancelled) {
            setDeweyError(
              `Failed to load divisions for class ${classCode} (status ${
                status ?? "?"
              })`
            );
            setDeweyDivisions([]);
          }
          return;
        }
        if (!cancelled) {
          const divs = Array.isArray(json?.divisions)
            ? json.divisions
            : [];
          setDeweyDivisions(divs);
          setDivisionCode("");
          setDeweySections([]);
          setSectionCodes([]);
        }
      } catch (e) {
        if (!cancelled) {
          setDeweyError(
            `Error loading divisions: ${e?.message || String(e)}`
          );
          setDeweyDivisions([]);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [classCode]);

  // Load sections when division changes
  useEffect(() => {
    if (!divisionCode) {
      setDeweySections([]);
      setSectionCodes([]);
      return;
    }
    let cancelled = false;

    (async () => {
      setDeweyError("");
      try {
        const { ok, json, status } = await apiJson(
          `/api/dewey/sections/${divisionCode}`
        );
        if (!ok) {
          if (!cancelled) {
            setDeweyError(
              `Failed to load sections for division ${divisionCode} (status ${
                status ?? "?"
              })`
            );
            setDeweySections([]);
          }
          return;
        }
        if (!cancelled) {
          const secs = Array.isArray(json?.sections) ? json.sections : [];
          setDeweySections(secs);
          setSectionCodes([]);
        }
      } catch (e) {
        if (!cancelled) {
          setDeweyError(
            `Error loading sections: ${e?.message || String(e)}`
          );
          setDeweySections([]);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [divisionCode]);

  // ------------------------------------------------------------
  // Section selection (max 5)
  // ------------------------------------------------------------
  const toggleSection = (code) => {
    setSectionCodes((prev) => {
      const has = prev.includes(code);
      if (has) return prev.filter((c) => c !== code);
      if (prev.length >= 5) return prev;
      return [...prev, code];
    });
  };

  // ------------------------------------------------------------
  // Submit new journal terms
  // POST /api/journals/:id/terms
  // ------------------------------------------------------------
const handleSubmit = async (e) => {
  e.preventDefault();
  setFieldError("");

  if (!journalId) {
    setFieldError("No journal selected.");
    return;
  }

  // basic validation
  if (!initialAskPercent) {
    setFieldError("Initial ask percent is required.");
    return;
  }
  const pct = Number(initialAskPercent);
  if (Number.isNaN(pct) || pct < 0 || pct > 100) {
    setFieldError("Initial ask percent must be between 0 and 100.");
    return;
  }

  const gas = maxGasPriceGwei ? Number(maxGasPriceGwei) : 50;
  if (Number.isNaN(gas) || gas <= 0) {
    setFieldError("Max gas price (gwei) must be positive.");
    return;
  }

  if (!classCode || !divisionCode) {
    setFieldError("Please select Dewey class and division.");
    return;
  }

  setSaving(true);

  try {
    const payload = {
      initial_ask_percent: pct,
      max_gas_price_gwei: gas,
      class_code: classCode,
      division_code: divisionCode,
      section_codes: sectionCodes, // [] = all sections
    };

    const { ok, json, status } = await apiJson(
      `/api/journals/${journalId}/terms`,
      {
        method: "POST",
        body: payload,   // 👈 IMPORTANT: plain object; apiJson will stringify it
      }
    );

    if (!ok) {
      setFieldError(
        `Failed to save journal terms (status ${status ?? "?"}). ${
          json?.error || ""
        }`
      );
      setSaving(false);
      return;
    }

    const created = json?.terms || null;
    setTerms(created);
    setSaving(false);
  } catch (err) {
    setFieldError(
      `Error saving journal terms: ${err?.message || String(err)}`
    );
    setSaving(false);
  }
};

  // ------------------------------------------------------------
  // Render pieces
  // ------------------------------------------------------------
  const renderGateWarning = () => (
    <div className="bg-amber-100 border border-amber-400 text-amber-800 p-3 rounded mb-4">
      <p className="mb-2 text-sm">{gateError}</p>
      <button
        type="button"
        onClick={() => navigate("/library/journal/dashboard")}
        className="px-4 py-2 bg-gray-300 rounded hover:bg-gray-400 text-sm"
      >
        Back to Journal Dashboard
      </button>
    </div>
  );

  const renderExistingTerms = () => {
    if (!terms) return null;
    const sectionList = [
      terms.section_code1,
      terms.section_code2,
      terms.section_code3,
      terms.section_code4,
      terms.section_code5,
    ].filter(Boolean);

    return (
      <div className="rounded-md border bg-white p-4">
        <h2 className="text-lg font-semibold mb-3">
          Current Journal Terms (read-only)
        </h2>
        <dl className="text-sm grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2">
          <div>
            <dt className="font-medium">Journal</dt>
            <dd>{journalName}</dd>
          </div>
          <div>
            <dt className="font-medium">Initial Ask (%)</dt>
            <dd>{terms.initial_ask_percent}%</dd>
          </div>
          <div>
            <dt className="font-medium">Max Gas Price (gwei)</dt>
            <dd>{terms.max_gas_price_gwei}</dd>
          </div>
          <div>
            <dt className="font-medium">Dewey Class</dt>
            <dd>{terms.class_code}</dd>
          </div>
          <div>
            <dt className="font-medium">Dewey Division</dt>
            <dd>{terms.division_code}</dd>
          </div>
          <div className="md:col-span-2">
            <dt className="font-medium">Sections</dt>
            <dd>
              {sectionList.length
                ? sectionList.join(", ")
                : "All sections in this division"}
            </dd>
          </div>
        </dl>
        <div className="mt-6 flex justify-end">
          <button
            type="button"
            onClick={() => navigate("/library/journal/dashboard")}
            className="px-4 py-2 bg-gray-300 rounded hover:bg-gray-400 text-sm"
          >
            Back to Journal Dashboard
          </button>
        </div>
      </div>
    );
  };

  const renderNewTermsForm = () => {
    if (!journalId || terms) return null;
    return (
      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Journal name */}
        <div>
          <label className="block text-sm font-medium mb-1">
            Journal
          </label>
          <div className="px-3 py-2 rounded border bg-gray-50 text-sm">
            {journalName} (ID: {journalId})
          </div>
        </div>

        {/* Economic terms */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium mb-1">
              Initial Ask to Reviewer (% of author fee)
              <span className="text-red-600"> *</span>
            </label>
            <input
              type="number"
              step="0.25"
              min="0"
              max="50"
              value={initialAskPercent}
              onChange={(e) => setInitialAskPercent(e.target.value)}
              className="w-full border rounded p-2 text-sm"
            />
            <p className="text-xs text-gray-500 mt-1">
              This is the percentage you ask reviewers to share with the
              journal when they accept an endorsement.
            </p>
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">
              Max Gas Price (gwei)
            </label>
            <input
              type="number"
              step="0.01"
              min="0.01"
              value={maxGasPriceGwei}
              onChange={(e) => setMaxGasPriceGwei(e.target.value)}
              className="w-full border rounded p-2 text-sm"
            />
            <p className="text-xs text-gray-500 mt-1">
              Protects the journal from gas-price spikes when endorsement
              contracts are written on-chain.
            </p>
          </div>
        </div>

        {/* Dewey pickers */}
        <div className="space-y-4">
          <h2 className="text-sm font-semibold">
            Subject Coverage (Dewey Decimal)
            <span className="text-red-600"> *</span>
          </h2>

          {/* Class */}
          <div>
            <label className="block text-sm font-medium mb-1">
              Main Class (0xx–9xx)
            </label>
            <select
              value={classCode}
              onChange={(e) => setClassCode(e.target.value)}
              className="w-full border rounded p-2 text-sm"
            >
              <option value="">— Select a class —</option>
              {deweyClasses.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code} — {c.name}
                </option>
              ))}
            </select>
          </div>

          {/* Division */}
          <div>
            <label className="block text-sm font-medium mb-1">
              Division (e.g., 520 = Astronomy)
            </label>
            <select
              value={divisionCode}
              onChange={(e) => setDivisionCode(e.target.value)}
              className="w-full border rounded p-2 text-sm"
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

          {/* Sections — vertical list */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-sm font-medium">
                Sections (choose up to 5)
              </label>
              <span className="text-xs text-gray-500">
                {sectionCodes.length} / 5 selected
              </span>
            </div>
            {divisionCode ? (
              deweySections.length ? (
                <div className="max-h-64 overflow-auto border rounded p-2 bg-white">
                  <ul className="space-y-1">
                    {deweySections.map((s) => {
                      const checked = sectionCodes.includes(s.code);
                      return (
                        <li key={s.code} className="text-sm">
                          <label className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={
                                !checked && sectionCodes.length >= 5
                              }
                              onChange={() => toggleSection(s.code)}
                            />
                            <span>
                              <span className="font-mono">
                                {s.code}
                              </span>{" "}
                              — {s.name}
                            </span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ) : (
                <div className="text-sm text-gray-500">
                  No sections found for this division.
                </div>
              )
            ) : (
              <div className="text-sm text-gray-500">
                Select a division first.
              </div>
            )}
            <p className="text-xs text-gray-500 mt-1">
              If you leave all sections unselected, the journal is treated
              as covering <strong>all</strong> sections in this division.
            </p>
          </div>

          {deweyError && (
            <div className="text-xs text-red-600 mt-1">{deweyError}</div>
          )}
        </div>

        {fieldError && (
          <div className="bg-red-100 border border-red-400 text-red-700 text-sm p-2 rounded">
            {fieldError}
          </div>
        )}

        <div className="flex justify-between items-center">
          <button
            type="button"
            onClick={() => navigate("/library/journal/dashboard")}
            className="px-4 py-2 bg-gray-300 rounded hover:bg-gray-400 text-sm"
          >
            Back to Journal Dashboard
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-sm disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {saving ? "Saving…" : "Save Journal Terms"}
          </button>
        </div>
      </form>
    );
  };

  // ------------------------------------------------------------
  // Top-level render
  // ------------------------------------------------------------
  if (loading && !terms && !gateError) {
    return (
      <div className="max-w-3xl mx-auto p-6">
        <h1 className="text-2xl font-bold mb-4">Journal Terms</h1>
        <div className="text-sm text-gray-600">Loading…</div>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto p-6">
      <h1 className="text-2xl font-bold mb-4">Journal Terms</h1>

      {gateError && renderGateWarning()}
      {!gateError && terms && renderExistingTerms()}
      {!gateError && !terms && renderNewTermsForm()}

      {DEBUG && (
        <pre className="mt-6 p-3 bg-gray-50 border text-xs text-gray-600 overflow-auto">
          {JSON.stringify(
            {
              journalId,
              journalName,
              terms,
              initialAskPercent,
              maxGasPriceGwei,
              classCode,
              divisionCode,
              sectionCodes,
            },
            null,
            2
          )}
        </pre>
      )}
    </div>
  );
}
