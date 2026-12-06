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

export default function ContractStatusList({ contracts = [] }) {
  if (!contracts.length) {
    return <p>No contract status records found.</p>;
  }

  return (
    <div className="space-y-3 my-4">
      {contracts.map(contract => {
        const url = contract.publication_verified
          ? safePublicationUrl(contract.publication_url)
          : null;

        return (
          <section
            key={contract.contract_id}
            className="rounded border bg-white p-4"
          >
            <h3 className="font-semibold">
              Contract #{contract.contract_id}
            </h3>

            <p>{contract.paper_original_name || "Submission"}</p>

            <p>Contract: {contract.contract_status}</p>

            <p>
              Review: {
                contract.final_review_recorded
                  ? contract.review_outcome
                  : contract.revision_pending
                    ? "Revision requested"
                    : "Pending"
              }
            </p>

            <p>
              Publication: {
                contract.publication_verified
                  ? "Verified"
                  : contract.publication_status || "Not started"
              }
            </p>

            <p>
              Settlement: {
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
