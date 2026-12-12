// backend/lib/emailTemplates.js

export const reviewerJournalProposalPolicy = [
  "Both parties have 24 hours from proposal creation to accept or reject this proposal.",
  "",
  "- If both parties accept within 24 hours, the contract becomes ACTIVE.",
  "- If either party rejects the proposal, both parties will be BLACKLISTED from each other for future matching.",
  "- If either party fails to accept within 24 hours, the proposal expires and both parties will be BLACKLISTED from each other for future matching.",
];

export function formatProposalTimestamp(value) {
  if (!value) return "Not available";

  const date = new Date(value);

  if (!Number.isFinite(date.getTime())) {
    return "Not available";
  }

  return date.toISOString()
    .slice(0, 16)
    .replace("T", " ") + " UTC";
}

export function formatProposalStatistics(stats = {}) {
  return [
    `  • Active matches: ${stats.active_matches ?? 0}`,
    `  • Total proposals: ${stats.total_proposals ?? 0}`,
    `  • Proposals rejected: ${stats.proposals_rejected ?? 0}`,
    `  • Proposals expired: ${stats.proposals_expired ?? 0}`,
    `  • Blacklisted relationships: ${stats.blacklists_initiated ?? 0}`,
    `  • First proposal: ${formatProposalTimestamp(stats.created_at)}`,
    `  • Last proposal update: ${formatProposalTimestamp(stats.updated_at)}`
  ];
}

export function buildReviewerProposalEmail({
  reviewerName,
  journalName,
  journalUrl,
  stats,          // { active_matches, total_proposals, proposals_rejected, proposals_expired, blacklists_initiated, created_at, updated_at }
  acceptUrl,
  rejectUrl,
  classificationText,
  agreedPercent,
}) {
  const safeReviewerName = reviewerName || "Reviewer";
  const safeJournalName = journalName || "the journal";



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
    ...formatProposalStatistics(stats),
    ``,
    `Negotiated contract terms:`,
    classificationText,
    `Agreed percentage of author fee to journal: ${agreedPercent}%.`,
    ``,
    ...reviewerJournalProposalPolicy,
    ``,
    `Please record your decision using the links below:`,
    ``,
    `ACCEPT:`,
    `${acceptUrl}`,
    ``,
    `REJECT:`,
    `${rejectUrl}`,
    ``,
    `If you believe this proposal was created in error, please contact Alexandria Review promptly.`,
    ``,
    `Sincerely,`,
    `Alexandria Review`,
  ].join("\n");

  return { subject, text };
}


// Publication notifications are generated only after
// verified publication. Financial settlement is independent.

export function buildPublicationNotifications({
    contractId,
    title,
    journalName,
    publicationUrl
}) {
    if (!/^[1-9]\d*$/.test(String(contractId))) {
        throw new Error('notification_contract_id_invalid');
    }

    for (const value of [title, journalName, publicationUrl]) {
        if (
            typeof value !== 'string' ||
            !value.trim() ||
            /[\r\n\0]/.test(value)
        ) {
            throw new Error('notification_publication_details_invalid');
        }
    }

    const url = new URL(publicationUrl);

    if (
        !['https:', 'http:'].includes(url.protocol) ||
        url.username ||
        url.password
    ) {
        throw new Error('notification_publication_url_invalid');
    }

    const details = [
        "Publication details:",
        "",
        `  • Title: ${title}`,
        `  • Journal: ${journalName}`,
        `  • Contract: #${contractId}`,
        ""
    ];

    const signature = [
        "",
        "Alexandria Review Team"
    ];

    const author = {
        role: 'author',
        subject:
            "Alexandria Review – Your submission has been published",
        body: [
            "Dear Author,",
            "",
            "Your submission has completed peer review and has been published.",
            "",
            ...details,
            "View your published article:",
            "",
            publicationUrl,
            "",
            "Financial settlements are processed automatically and may take approximately one hour to complete.",
            "",
            "Thank you for using Alexandria Review.",
            ...signature
        ].join("\n")
    };

    const reviewer = {
        role: 'reviewer',
        subject:
            "Alexandria Review – Reviewed submission published",
        body: [
            "Dear Reviewer,",
            "",
            "Your final review has been received, and the reviewed submission has been successfully published.",
            "",
            ...details,
            "View the published article:",
            "",
            publicationUrl,
            "",
            "Financial settlements, including your reviewer compensation, are processed automatically and may take approximately one hour to complete.",
            "",
            "Thank you for your contribution to scientific peer review.",
            ...signature
        ].join("\n")
    };

    const journal = {
        role: 'journal',
        subject:
            "Alexandria Review – New article published in your journal",
        body: [
            "Dear Journal Administrator,",
            "",
            "A submission has completed peer review and has been successfully published in your journal through Alexandria Review.",
            "",
            ...details,
            "View the published article:",
            "",
            publicationUrl,
            "",
            "Financial settlements, including your journal commission, are processed automatically and may take approximately one hour to complete.",
            "",
            "Thank you for participating in Alexandria Review.",
            ...signature
        ].join("\n")
    };

    return Object.freeze([
        Object.freeze(author),
        Object.freeze(reviewer),
        Object.freeze(journal)
    ]);
}
