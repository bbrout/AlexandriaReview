import React from "react";

function safePublicationUrl(value) {
  try {
    const url = new URL(value);

    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password
    ) return null;

    return url.href;
  } catch {
    return null;
  }
}

export default function ContractStatusList({ contracts = [], compact = false }) {
  if (!contracts.length) {
    return <p>No contract status records found.</p>;
  }

  return (
    <div
      className="space-y-3 my-4"
      style={compact ? { margin: "8px 0" } : undefined}
    >
      {contracts.map(contract => {
        const url = contract.publication_verified
          ? safePublicationUrl(contract.publication_url)
          : null;

        return (
          <section
            key={contract.contract_id}
            className="rounded border bg-white p-4"
            style={compact ? {
              padding: "12px 0",
              margin: 0,
              borderBottom: "1px solid #d1d5db",
              lineHeight: 1.5
            } : undefined}
          >
            <h3
              className="font-semibold"
              style={compact ? { margin: "0 0 6px" } : undefined}
            >
              Contract #{contract.contract_id}
            </h3>

            <p style={compact ? { margin: "0 0 4px" } : undefined}>
              {compact && <strong>Manuscript: </strong>}
              {contract.paper_original_name || "Submission"}
            </p>

            <p style={compact ? { margin: 0 } : undefined}>
              {compact ? <strong>Contract: </strong> : "Contract: "}
              {contract.contract_status}
            </p>

            <p style={compact ? { margin: 0 } : undefined}>
              {compact ? <strong>Review: </strong> : "Review: "}{
                contract.final_review_recorded
                  ? contract.review_outcome
                  : contract.revision_pending
                    ? "Revision requested"
                    : "Pending"
              }
            </p>

            <p style={compact ? { margin: 0 } : undefined}>
              {compact ? <strong>Publication: </strong> : "Publication: "}{
                contract.publication_verified
                  ? "Verified"
                  : contract.publication_status || "Not started"
              }
            </p>

            <p style={compact ? { margin: 0 } : undefined}>
              {compact ? <strong>Settlement: </strong> : "Settlement: "}{
                contract.settlement_completed
                  ? "Completed"
                  : contract.settlement_status || "Not started"
              }
            </p>

            {contract.publication_status === "blocked" && (
              <p className="text-red-700 mt-2">
                Journal delivery requires attention.
                Do not submit another final review.
              </p>
            )}

            {url && (
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-blue-700 underline"
                style={compact ? {
                  display: "inline-block",
                  marginTop: "4px"
                } : undefined}
              >
                View published article
              </a>
            )}
          </section>
        );
      })}
    </div>
  );
}
