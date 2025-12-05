// backend/lib/emailTemplates.js

export function buildReviewerProposalEmail({
  reviewerName,
  journalName,
  journalUrl,
  stats,          // { active_matches, total_proposals, proposals_rejected, proposals_expired, blacklists_initiated, created_at, updated_at }
  acceptUrl,
  rejectUrl,
}) {
  const safeReviewerName = reviewerName || "Reviewer";
  const safeJournalName = journalName || "the journal";

  const {
    active_matches = 0,
    total_proposals = 0,
    proposals_rejected = 0,
    proposals_expired = 0,
    blacklists_initiated = 0,
    created_at = "",
    updated_at = "",
  } = stats || {};

  const subject = `Alexandria Review – Contract proposal from ${safeJournalName} pending your acceptance`;

  const text = [
    `Dear ${safeReviewerName},`,
    ``,
    `This is an automated notice from Alexandria Review.`,
    ``,
    `Your contract with the journal "${safeJournalName}" is now pending your acceptance.`,
    ``,
    `Journal URL:`,
    `${journalUrl || "(not provided)"}`,
    ``,
    `Below are the current Alexandria Review statistics for this journal:`,
    ``,
    `  Active matches:        ${active_matches}`,
    `  Total proposals:       ${total_proposals}`,
    `  Proposals rejected:    ${proposals_rejected}`,
    `  Proposals expired:     ${proposals_expired}`,
    `  Blacklists initiated:  ${blacklists_initiated}`,
    `  First registered:      ${created_at}`,
    `  Last updated:          ${updated_at}`,
    ``,
    `You have 24 hours from the time this email was sent to accept or reject this proposal.`,
    ``,
    `- If both you and the journal accept within 24 hours, the contract becomes ACTIVE.`,
    `- If either party rejects, both you and the journal will be BLACKLISTED from each other for future matching.`,
    `- If no decision is recorded within 24 hours, the proposal will be treated as ACCEPTED, and the contract will become active.`,
    ``,
    `Please record your decision using the links below:`,
    ``,
    `ACCEPT:`,
    `${acceptUrl}`,
    ``,
    `REJECT:`,
    `${rejectUrl}`,
    ``,
    `If you did not expect this email or believe it was sent in error, you can safely ignore it.`,
    `No action will be taken on your behalf without a recorded accept or reject decision.`,
    ``,
    `Sincerely,`,
    `Alexandria Review`,
  ].join("\n");

  return { subject, text };
}
