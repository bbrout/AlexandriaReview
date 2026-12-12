import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { apiJson } from "@/lib/api";

function contractClassification(value) {
  const unavailable = {
    classCode: "Not recorded",
    divisionCode: "Not recorded",
    sections: "Not recorded"
  };

  try {
    const data = typeof value === "string"
      ? JSON.parse(value)
      : value;

    if (!data ||
        typeof data.class_code !== "string" ||
        typeof data.division_code !== "string" ||
        !/^\d{3}$/.test(data.class_code) ||
        !/^\d{3}$/.test(data.division_code) ||
        !Array.isArray(data.section_codes) ||
        !data.section_codes.every(
          code => typeof code === "string" &&
                  /^\d{3}$/.test(code)
        )) {
      return unavailable;
    }

    return {
      classCode: data.class_code,
      divisionCode: data.division_code,
      sections: data.section_codes.length
        ? data.section_codes.join(", ")
        : "All sections in division"
    };
  } catch {
    return unavailable;
  }
}

export default function ReviewerJournalContractsPage() {
  const navigate = useNavigate();
  const [phase, setPhase] = useState("loading");
  const [message, setMessage] = useState("");
  const [contracts, setContracts] = useState([]);
  const [busyId, setBusyId] = useState(null);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const wallet = (sessionStorage.getItem("wallet") || "").trim();

        if (!wallet) {
          throw new Error("Connect your wallet through the Reviewer Portal first.");
        }

        const chk = await apiJson(`/api/check-reviewer/${encodeURIComponent(wallet)}`);
        if (!chk.ok || !chk.json?.exists ||
            !(chk.json.orcidId || chk.json.orcid_id)) {
          throw new Error("A registered reviewer account with ORCID is required.");
        }

        const profile = await apiJson(
          `/api/reviewer/profile/${encodeURIComponent(wallet)}`
        );
        if (!profile.ok || !profile.json?.ok || !profile.json?.reviewer?.id) {
          throw new Error("Unable to establish your reviewer session.");
        }

        const result = await apiJson("/api/reviewer/journal-contracts");

        if (cancelled) return;

        if (result.status === 409 &&
            result.json?.error === "outstanding_author_contract") {
          setMessage(
            result.json.message ||
            "You have an outstanding author review. Complete it before managing journal contracts."
          );
          setPhase("blocked");
          return;
        }

        if (!result.ok || !result.json?.ok) {
          throw new Error(result.json?.message || "Unable to load journal contracts.");
        }

        setContracts(result.json.contracts || []);
        setPhase("ready");
      } catch (err) {
        if (!cancelled) {
          setMessage(err.message || "Unable to load contracts.");
          setPhase("error");
        }
      }
    }

    load();
    return () => { cancelled = true; };
  }, []);

  async function terminate(contract) {
    const contractId = contract.contract_id;

    if (!window.confirm(
      `Terminate contract #${contractId} with ${contract.journal_name}?\n\n` +
      "The historical contract will be retained. You may negotiate a new agreement afterward."
    )) return;

    setBusyId(contractId);
    setMessage("");

    try {
      if (!window.ethereum) {
        throw new Error("MetaMask is required to verify wallet ownership.");
      }

      const challenge = await apiJson(
        "/api/reviewer/journal-contracts/challenge",
        { method: "POST", body: {} }
      );

      if (!challenge.ok || !challenge.json?.message || !challenge.json?.wallet) {
        throw new Error(challenge.json?.message || "Unable to request wallet verification.");
      }

      const signature = await window.ethereum.request({
        method: "personal_sign",
        params: [challenge.json.message, challenge.json.wallet],
      });

      const verification = await apiJson(
        "/api/reviewer/journal-contracts/verify",
        { method: "POST", body: { signature } }
      );

      if (!verification.ok || !verification.json?.verified) {
        throw new Error(verification.json?.message || "Wallet verification failed.");
      }

      const result = await apiJson(
        "/api/reviewer/journal-contracts/terminate",
        { method: "POST", body: { contractId } }
      );

      if (result.status === 409 &&
          result.json?.error === "outstanding_author_contract") {
        setMessage(result.json.message ||
          "Complete your outstanding author review before managing journal contracts.");
        setPhase("blocked");
        return;
      }

      if (!result.ok || !result.json?.terminated) {
        throw new Error(result.json?.message || result.json?.error ||
          "Contract termination failed.");
      }

      setContracts(previous =>
        previous.filter(c => c.contract_id !== contractId)
      );
      setMessage(`Contract with ${contract.journal_name} terminated successfully.`);
    } catch (err) {
      setMessage(err.message || "Contract termination failed.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <main className="max-w-4xl mx-auto p-6 space-y-3">
      <h1 className="text-2xl font-bold">Manage Journal Contracts</h1>

      <p>
        You may have contracts with multiple journals. Terminating one
        contract does not affect your agreements with other journals.
      </p>

      {phase === "loading" && <p>Checking reviewer account and contracts...</p>}

      {message && (
        <p role="status" className="p-3 border rounded-lg">{message}</p>
      )}

      {phase === "ready" && contracts.length === 0 && (
        <p>You have no active journal contracts.</p>
      )}

      {phase === "ready" && contracts.map(contract => (
        <section key={contract.contract_id}
          style={{
            padding: "12px 0",
            borderBottom: "1px solid #d1d5db"
          }}>
          <h2 className="text-xl font-semibold"
            style={{ margin: "0 0 8px" }}>
            {contract.journal_name}
          </h2>

          <div style={{ lineHeight: 1.5, marginBottom: "8px" }}>
            <div>Contract #{contract.contract_id}</div>
            <div>
              <strong>Dewey class:</strong>{" "}
              {contractClassification(contract.categories_json).classCode}
            </div>
            <div>
              <strong>Division:</strong>{" "}
              {contractClassification(contract.categories_json).divisionCode}
            </div>
            <div>
              <strong>Sections:</strong>{" "}
              {contractClassification(contract.categories_json).sections}
            </div>
            <div>
              <strong>Agreed percentage:</strong>{" "}
              {contract.agreed_percent}%
            </div>
            <div>
              <strong>Started:</strong>{" "}
              {contract.started_at
                ? new Date(contract.started_at).toLocaleDateString()
                : "Not recorded"}
            </div>
          </div>
          <button
            type="button"
            disabled={busyId !== null}
            onClick={() => terminate(contract)}
            className="py-2 px-4 bg-red-700 hover:bg-red-800 text-white rounded-lg disabled:opacity-50"
          >
            {busyId === contract.contract_id
              ? "Verifying and terminating..."
              : "Terminate Contract"}
          </button>
        </section>
      ))}

      <button
        type="button"
        onClick={() => navigate("/reviewer-dashboard")}
        className="py-2 px-4 bg-gray-200 hover:bg-gray-300 rounded-lg"
      >
        Return to Reviewer Dashboard
      </button>
    </main>
  );
}

