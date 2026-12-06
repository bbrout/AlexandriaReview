function require(condition, code) {
    if (!condition) {
        throw Object.assign(
            new Error(code),
            { code }
        );
    }
}

function positiveId(value) {
    require(
        ['string', 'number'].includes(typeof value) &&
        /^[1-9]\d*$/.test(String(value)) &&
        Number.isSafeInteger(Number(value)),
        'invalid_journal_identifier'
    );

    return String(value);
}

function optionalId(value) {
    if (value === null || value === undefined) {
        return null;
    }

    return positiveId(value);
}

export function resolveJournalConfiguration({
    discovery,
    journal,
    job = {}
}) {
    require(
        discovery &&
        journal &&
        typeof discovery === 'object' &&
        typeof journal === 'object',
        'journal_configuration_missing'
    );

    require(
        journal.status === 'active' &&
        Number(journal.ojs_enabled) === 1,
        'journal_not_enabled'
    );

    require(
        journal.ojs_auth_method === 'bearer',
        'journal_authentication_not_supported'
    );

    const publishMode = journal.ojs_publish_mode;

    require(
        ['continuous', 'issue'].includes(publishMode),
        'invalid_journal_publication_mode'
    );

    const locale = discovery.locale;

    require(
        typeof locale === 'string' &&
        /^[a-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})*$/.test(locale),
        'invalid_journal_locale'
    );

    const userGroupId = positiveId(
        discovery.authorUserGroupId
    );

    const genreId = positiveId(
        discovery.primaryGenreId
    );

    const acceptableSectionId = positiveId(
        journal.ojs_section_default_id
    );

    const unacceptableSectionId = positiveId(
        journal.ojs_section_unacceptable_id
    );

    require(
        acceptableSectionId !== unacceptableSectionId,
        'journal_classification_sections_conflict'
    );

    require(
        Array.isArray(discovery.sectionIds),
        'journal_section_inventory_missing'
    );

    const sections = new Set(
        discovery.sectionIds.map(positiveId)
    );

    require(
        sections.has(acceptableSectionId) &&
        sections.has(unacceptableSectionId),
        'journal_classification_section_missing'
    );

    require(
        Array.isArray(discovery.issues),
        'journal_issue_inventory_missing'
    );

    const issues = new Map();

    for (const issue of discovery.issues) {
        const id = positiveId(issue.id);

        require(
            typeof issue.published === 'boolean',
            'invalid_journal_issue_state'
        );

        require(
            !issues.has(id),
            'duplicate_journal_issue_identity'
        );

        issues.set(id, issue);
    }

    const assignedIssueId = optionalId(
        job.remote_issue_id
    );

    const configuredIssueId = optionalId(
        journal.ojs_issue_default_id
    );

    let remoteIssueId;

    if (assignedIssueId !== null) {
        // Recovery always retains the assigned issue.
        require(
            issues.has(assignedIssueId),
            'assigned_journal_issue_missing'
        );

        remoteIssueId = assignedIssueId;

    } else if (configuredIssueId !== null) {
        require(
            issues.has(configuredIssueId),
            'configured_journal_issue_missing'
        );

        remoteIssueId = configuredIssueId;

    } else {
        require(
            publishMode === 'continuous',
            'scheduled_journal_issue_required'
        );

        const publishedIssues = [...issues.entries()]
            .filter(([, issue]) => issue.published);

        require(
            publishedIssues.length === 1,
            'journal_issue_selection_ambiguous'
        );

        remoteIssueId = publishedIssues[0][0];
    }

    const issue = issues.get(remoteIssueId);

    if (publishMode === 'continuous') {
        require(
            issue.published === true,
            'continuous_journal_issue_not_published'
        );
    }

    if (
        publishMode === 'issue' &&
        assignedIssueId === null
    ) {
        require(
            issue.published === false,
            'scheduled_journal_issue_already_published'
        );
    }

    const galleyLabel =
        journal.ojs_galley_label_default ?? 'PDF';

    require(
        typeof galleyLabel === 'string' &&
        galleyLabel.trim().length > 0 &&
        galleyLabel.length <= 50,
        'invalid_journal_galley_label'
    );

    return Object.freeze({
        locale,
        userGroupId: Number(userGroupId),
        genreId: Number(genreId),
        acceptableSectionId: Number(acceptableSectionId),
        unacceptableSectionId: Number(unacceptableSectionId),
        remoteIssueId,
        publishMode,
        galleyLabel: galleyLabel.trim(),
        recoveringAssignedIssue: assignedIssueId !== null
    });
}
