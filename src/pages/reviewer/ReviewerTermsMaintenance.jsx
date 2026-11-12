// src/pages/reviewer/ReviewerTermsMaintenance.jsx
import React, { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { apiJson } from "@/lib/api";

export default function ReviewerTermsMaintenance() {
  const navigate = useNavigate();
  const DEBUG =
    import.meta.env.VITE_DEBUG_UI === "1" || import.meta.env.DEV;

  const wallet = useMemo(
    () => (sessionStorage.getItem("wallet") || "").toLowerCase(),
    []
  );

  // Gatekeeping / loading
  const [gateError, setGateError] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Data from backend
  const [reviewer, setReviewer] = useState(null);
  const [terms, setTerms] = useState(null);
  const [termsReadOnly, setTermsReadOnly] = useState(null);

  // Form fields (for first-time setup)
  const [nickname, setNickname] = useState("");           // read-only copy
  const [percentToJournal, setPercentToJournal] = useState("");
  const [turnaroundDays, setTurnaroundDays] = useState("");
  const [maxRevisions, setMaxRevisions] = useState("1");
  const [startingAskEth, setStartingAskEth] = useState("");
  const [maxGasPriceGwei, setMaxGasPriceGwei] = useState("50.00");

  // Dewey pickers
  const [deweyClasses, setDeweyClasses] = useState([]);
  const [deweyDivisions, setDeweyDivisions] = useState([]);
  const [deweySections, setDeweySections] = useState([]);

  const [classCode, setClassCode] = useState("");
  const [divisionCode, setDivisionCode] = useState("");
  const [sectionCodes, setSectionCodes] = useState([]); // up to 5

  const [deweyError, setDeweyError] = useState("");
  const [fieldError, setFieldError] = useState("");

  // ------------------------------------------------------------
  // 1) Wallet / gatekeeping
  // ------------------------------------------------------------
  useEffect(() => {
    if (!wallet) {
      setGateError("No wallet found in session. Connect wallet first.");
      setLoading(false);
    }
  }, [wallet]);

  // ------------------------------------------------------------
  // 2) Load reviewer + existing terms if wallet present
  //
  //   GET /api/reviewer/profile/:wallet
  //     -> { ok: true, reviewer: { id, wallet_address, nickname, orcid_id } }
  //
  //   GET /api/reviewer/terms/:reviewerId
  //     -> { ok: true, terms: { ... } } OR terms: null if none
  // ------------------------------------------------------------
  useEffect(() => {
    if (!wallet) return;
    let cancelled = false;

    (async () => {
      setLoading(true);
      setGateError("");

      try {
        const { ok, json, status } = await apiJson(
          `/api/reviewer/profile/${wallet}`
        );

        if (!ok || !json?.reviewer) {
          if (!cancelled) {
            setGateError(
              `Reviewer profile not found for wallet. (status ${status ?? "?"})`
            );
            setLoading(false);
          }
          return;
        }

        const rev = json.reviewer;
        if (!rev.orcid_id) {
          if (!cancelled) {
            setGateError(
              "Your ORCID ID is not registered. Please complete ORCID registration first."
            );
            setLoading(false);
          }
          return;
        }

        if (!cancelled) {
          setReviewer(rev);
          setNickname(rev.nickname || "");

          // Fetch existing terms and market eligibility.
          const tRes = await apiJson(`/api/reviewer/terms/${rev.id}`);
  
          if (!tRes.ok || typeof tRes.json?.termsReadOnly !== "boolean") {
            throw new Error("Unable to determine whether reviewer terms can be edited.");
          }

          setTermsReadOnly(tRes.json.termsReadOnly);

          if (tRes.json?.terms) {
            const t = tRes.json.terms;

            setTerms(t);
            setPercentToJournal(String(t.percent_to_journal ?? ""));
            setTurnaroundDays(String(t.turnaround_days ?? ""));
            setMaxRevisions(String(t.max_revisions ?? "1"));
            setStartingAskEth(String(t.starting_ask_eth ?? ""));
            setMaxGasPriceGwei(String(t.max_gas_price_gwei ?? "50.00"));
            setClassCode(String(t.class_code ?? ""));
            setDivisionCode(String(t.division_code ?? ""));
            setSectionCodes(
              [
                t.section_code1,
                t.section_code2,
                t.section_code3,
                t.section_code4,
                t.section_code5,
              ]
                .filter(Boolean)
                .map(String)
            );
          } else {
            setTerms(null);
          } 
          setLoading(false);
        }
      } catch (e) {
        if (!cancelled) {
          setGateError(
            `Error loading reviewer profile or terms: ${
              e?.message || String(e)
            }`
          );
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [wallet]);

  // ------------------------------------------------------------
  // 3) Load Dewey classes (first-time setup only)
  //
  //   GET /api/dewey/classes
  //     -> { ok: true, classes: [{ code, name }] }
  //
  //   GET /api/dewey/divisions/:classCode
  //     -> { ok: true, divisions: [{ code, name }] }
  //
  //   GET /api/dewey/sections/:divisionCode
  //     -> { ok: true, sections: [{ code, name }] }
  // ------------------------------------------------------------
  useEffect(() => {
    if (!reviewer) return; // only needed if no terms yet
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
  }, [reviewer]);

  // When class changes, load divisions
  useEffect(() => {
    if (!reviewer) return; // only used during first-time setup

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
          setDivisionCode((prev) =>
            divs.some((d) => String(d.code) === String(prev)) ? prev : ""
          );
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
  }, [classCode, reviewer]);

  // When division changes, load sections
  useEffect(() => {
    if (!reviewer) return;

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
            setSectionCodes((prev) =>
              prev.filter((code) =>
                secs.some((s) => String(s.code) === String(code))
              )
            );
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
  }, [divisionCode, reviewer]);

  // ------------------------------------------------------------
  // 4) Section selection helper (max 5)
  // ------------------------------------------------------------
  const toggleSection = (code) => {
    setSectionCodes((prev) => {
      const has = prev.includes(code);
      if (has) return prev.filter((c) => c !== code);
      if (prev.length >= 5) return prev; // cap at 5
      return [...prev, code];
    });
  };

  // ------------------------------------------------------------
  // 5) Validation + submit for first-time terms
  //
  //   POST /api/reviewer/terms
  //   Body:
  //     {
  //       reviewer_id,
  //       percent_to_journal,
  //       turnaround_days,
  //       max_revisions,
  //       starting_ask_eth,
  //       max_gas_price_gwei,
  //       class_code,
  //       division_code,
  //       section_codes: [ "591", "592", ... ] // up to 5; [] => all
  //     }
  // ------------------------------------------------------------
  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!reviewer) return;

    setFieldError("");

    if (!percentToJournal) {
      setFieldError("Percent to journal is required.");
      return;
    }
    const pct = Number(percentToJournal);
    if (Number.isNaN(pct) || pct < 0 || pct > 50) {
      setFieldError("Percent to journal must be between 0 and 50.");
      return;
    }

    if (!turnaroundDays) {
      setFieldError("Turnaround days is required.");
      return;
    }
    const tDays = Number(turnaroundDays);
    if (!Number.isInteger(tDays) || tDays < 1 || tDays > 90) {
      setFieldError("Turnaround days must be an integer between 1 and 90.");
      return;
    }

    const maxRev = Number(maxRevisions || 1);
    if (!Number.isInteger(maxRev) || maxRev < 1 || maxRev > 5) {
      setFieldError("Max revisions must be an integer between 1 and 5.");
      return;
    }

    if (!startingAskEth) {
      setFieldError("Starting ask (ETH) is required.");
      return;
    }
    const ask = Number(startingAskEth);
    if (Number.isNaN(ask) || ask <= 0) {
      setFieldError("Starting ask (ETH) must be a positive number.");
      return;
    }

    const gas = maxGasPriceGwei ? Number(maxGasPriceGwei) : 50;
    if (Number.isNaN(gas) || gas <= 0) {
      setFieldError("Max gas price (gwei) must be a positive number.");
      return;
    }

    if (!classCode || !divisionCode) {
      setFieldError("Please select a Dewey class and division.");
      return;
    }

    setSaving(true);

    try {
      const payload = {
        reviewer_id: reviewer.id,
        percent_to_journal: pct,
        turnaround_days: tDays,
        max_revisions: maxRev,
        starting_ask_eth: ask,
        max_gas_price_gwei: gas,
        class_code: classCode,
        division_code: divisionCode,
        section_codes: sectionCodes,
      };

      const { ok, json, status } = await apiJson("/api/reviewer/terms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),   // 👈 THIS is the important bit
      });

      if (!ok) {
        setFieldError(
          `Failed to save reviewer terms (status ${status ?? "?"}). ${
            json?.error || ""
          }`
        );
        setSaving(false);
        return;
      }

      const created = json?.terms || null;
      setTerms(created);
      setSaving(false);
    } catch (e) {
      setFieldError(`Error saving terms: ${e?.message || String(e)}`);
      setSaving(false);
    }

  };

  // ------------------------------------------------------------
  // 6) Render helpers
  // ------------------------------------------------------------
  const renderGateWarning = () => (
    <div className="bg-amber-100 border border-amber-400 text-amber-800 p-3 rounded mb-4">
      <p className="mb-2 text-sm">{gateError}</p>
      <button
        type="button"
        onClick={() => navigate("/reviewer-dashboard")}
        className="px-4 py-2 bg-gray-300 rounded hover:bg-gray-400 text-sm"
      >
        Return to Dashboard
      </button>
    </div>
  );

  const renderExistingTerms = () => {
    if (!terms || !reviewer) return null;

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
          Your Registered Reviewer Terms (read-only)
        </h2>
        <dl className="text-sm grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2">
          <div>
            <dt className="font-medium">Nickname</dt>
            <dd>{reviewer.nickname || nickname || "—"}</dd>
          </div>
          <div>
            <dt className="font-medium">Percent to Journal</dt>
            <dd>{terms.percent_to_journal}%</dd>
          </div>
          <div>
            <dt className="font-medium">Turnaround (days)</dt>
            <dd>{terms.turnaround_days}</dd>
          </div>
          <div>
            <dt className="font-medium">Max Revisions</dt>
            <dd>{terms.max_revisions}</dd>
          </div>
          <div>
            <dt className="font-medium">Starting Ask (ETH)</dt>
            <dd>{terms.starting_ask_eth}</dd>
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
            onClick={() => navigate("/reviewer-dashboard")}
            className="px-4 py-2 bg-gray-300 rounded hover:bg-gray-400 text-sm"
          >
            Back to Dashboard
          </button>
        </div>
      </div>
    );
  };

    const renderNewTermsForm = () => {
      if (!reviewer) return null;
      return (
      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Nickname display only */}
        <div className="mb-4">
          <label className="block text-sm font-medium mb-1">
            Nickname (from registration)
          </label>
          <div className="px-3 py-2 rounded border bg-gray-50">
            {reviewer.nickname || "(no nickname)"}
          </div>
        </div>

        {/* Economic terms */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium mb-1">
              Percent to Journal (%) <span className="text-red-600">*</span>
            </label>
            <input
              type="number"
              step="0.25"
              min="0"
              max="50"
              value={percentToJournal}
              onChange={(e) => setPercentToJournal(e.target.value)}
              className="w-full border rounded p-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">
              Turnaround (days) <span className="text-red-600">*</span>
            </label>
            <input
              type="number"
              min="1"
              max="90"
              value={turnaroundDays}
              onChange={(e) => setTurnaroundDays(e.target.value)}
              className="w-full border rounded p-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">
              Max Revisions <span className="text-red-600">*</span>
            </label>
            <input
              type="number"
              min="1"
              max="5"
              value={maxRevisions}
              onChange={(e) => setMaxRevisions(e.target.value)}
              className="w-full border rounded p-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">
              Starting Ask (ETH) <span className="text-red-600">*</span>
            </label>
            <input
              type="number"
              step="0.000001"
              min="0"
              value={startingAskEth}
              onChange={(e) => setStartingAskEth(e.target.value)}
              className="w-full border rounded p-2 text-sm"
            />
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
              Protects you from gas-price spikes on endorsement & review
              contracts.
            </p>
          </div>
        </div>

        {/* Dewey pickers */}
        <div className="space-y-4">
          <h2 className="text-sm font-semibold">
            Expertise (Dewey Decimal) <span className="text-red-600">*</span>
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
              Division (e.g., 590 = Animals / Zoology)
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

          {/* Sections */}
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
            <li
              key={s.code}
              className="flex items-start gap-2 text-sm"
            >
              <input
                type="checkbox"
                checked={checked}
                disabled={!checked && sectionCodes.length >= 5}
                onChange={() => toggleSection(s.code)}
                className="mt-0.5"
              />
              <span>
                <span className="font-mono">{s.code}</span>{" "}
                — {s.name}
              </span>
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
              If you leave all sections unselected, you are treated as an
              expert in <strong>all</strong> sections of this division.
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
            onClick={() => navigate("/reviewer-dashboard")}
            className="px-4 py-2 bg-gray-300 rounded hover:bg-gray-400 text-sm"
          >
            Back to Dashboard
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-sm disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {saving ? "Saving…" : "Save Reviewer Terms"}
          </button>
        </div>
      </form>
    );
  };

  // ------------------------------------------------------------
  // 7) Top-level render
  // ------------------------------------------------------------
  if (loading && !reviewer && !gateError) {
    return (
      <div className="max-w-3xl mx-auto p-6">
        <h1 className="text-2xl font-bold mb-4">Reviewer Terms</h1>
        <div className="text-sm text-gray-600">Loading…</div>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto p-6">
      <h1 className="text-2xl font-bold mb-4">Reviewer Terms</h1>

      {gateError && renderGateWarning()}
      {!gateError && reviewer && termsReadOnly === true && renderExistingTerms()}
      {!gateError && reviewer && termsReadOnly === false && renderNewTermsForm()}
      {DEBUG && (
        <pre className="mt-6 p-3 bg-gray-50 border text-xs text-gray-600 overflow-auto">
          {JSON.stringify(
            {
              wallet,
              reviewer,
              terms,
              nickname,
              percentToJournal,
              turnaroundDays,
              maxRevisions,
              startingAskEth,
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
