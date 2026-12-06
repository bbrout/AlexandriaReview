import {
    resolveJournalConfiguration
} from './journal-configuration.js';

function require(condition, code) {
    if (!condition) {
        throw Object.assign(
            new Error(code),
            { code }
        );
    }
}

export function validateNativeConfiguration(data) {
    require(
        data &&
        typeof data === 'object' &&
        !Array.isArray(data),
        'native_configuration_missing'
    );

    require(
        data.configurationVersion === 1,
        'native_configuration_version_unsupported'
    );

    require(
        Number.isSafeInteger(data.contextId) &&
        data.contextId > 0,
        'native_configuration_context_invalid'
    );

    require(
        data.ready === true &&
        Array.isArray(data.errors) &&
        data.errors.length === 0,
        'native_configuration_not_ready'
    );

    require(
        typeof data.locale === 'string' &&
        /^[a-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})*$/
            .test(data.locale),
        'native_configuration_locale_invalid'
    );

    for (const id of [
        data.authorUserGroupId,
        data.primaryGenreId
    ]) {
        require(
            Number.isSafeInteger(id) && id > 0,
            'native_configuration_identifier_invalid'
        );
    }

    require(
        Array.isArray(data.sectionIds) &&
        data.sectionIds.length > 0 &&
        data.sectionIds.every(
            id => Number.isSafeInteger(id) && id > 0
        ),
        'native_configuration_sections_invalid'
    );

    require(
        new Set(data.sectionIds).size ===
            data.sectionIds.length,
        'native_configuration_duplicate_sections'
    );

    require(
        Array.isArray(data.issues),
        'native_configuration_issues_invalid'
    );

    const issueIds = new Set();

    const issues = data.issues.map(issue => {
        require(
            issue &&
            Number.isSafeInteger(issue.id) &&
            issue.id > 0 &&
            typeof issue.published === 'boolean',
            'native_configuration_issue_invalid'
        );

        require(
            !issueIds.has(issue.id),
            'native_configuration_duplicate_issues'
        );

        issueIds.add(issue.id);

        return Object.freeze({
            id: issue.id,
            published: issue.published
        });
    });

    return Object.freeze({
        configurationVersion: 1,
        contextId: data.contextId,
        ready: true,
        errors: Object.freeze([]),
        locale: data.locale,
        authorUserGroupId: data.authorUserGroupId,
        primaryGenreId: data.primaryGenreId,
        sectionIds: Object.freeze([...data.sectionIds]),
        issues: Object.freeze(issues)
    });
}

export async function discoverJournalConfiguration({
    adapter,
    journal,
    job = {},
    expectedContextId = null
}) {
    require(
        adapter &&
        adapter.integrationType === 'ojs' &&
        typeof adapter.discoverNativeConfiguration
            === 'function',
        'native_configuration_adapter_required'
    );

    const discovery = validateNativeConfiguration(
        await adapter.discoverNativeConfiguration()
    );

    if (expectedContextId !== null) {
        require(
            Number.isSafeInteger(expectedContextId) &&
            discovery.contextId === expectedContextId,
            'native_configuration_context_mismatch'
        );
    }

    const configuration =
        resolveJournalConfiguration({
            discovery,
            journal,
            job
        });

    return Object.freeze({
        ...configuration,
        contextId: discovery.contextId,
        configurationVersion:
            discovery.configurationVersion
    });
}
