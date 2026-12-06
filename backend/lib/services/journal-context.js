import {
    createOjsAdapter
} from '../publication/adapters/ojs.js';

import {
    discoverJournalConfiguration
} from '../publication/ojs-configuration.js';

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
        ['number', 'string'].includes(typeof value) &&
        /^[1-9]\d*$/.test(String(value)) &&
        Number.isSafeInteger(Number(value)),
        'invalid_journal_id'
    );

    return Number(value);
}

export function createJournalContextLoader({
    db,
    adapterFactory = createOjsAdapter,
    discover = discoverJournalConfiguration
} = {}) {
    require(
        typeof db?.execute === 'function',
        'journal_context_database_required'
    );

    require(
        typeof adapterFactory === 'function' &&
        typeof discover === 'function',
        'journal_context_dependencies_invalid'
    );

    async function load({
        journalId,
        job = {},
        expectedContextId = null,
        frozenConfiguration = null
    } = {}) {
        const id = positiveId(journalId);

        const [rows] = await db.execute(`
            SELECT
                id,
                status,
                ojs_enabled,
                ojs_base_url,
                ojs_api_token,
                ojs_auth_method,
                ojs_publish_mode,
                ojs_issue_default_id,
                ojs_section_default_id,
                ojs_section_unacceptable_id,
                ojs_galley_label_default,
                ojs_timeout_ms
            FROM journals
            WHERE id = ?
        `, [id]);

        require(
            rows.length === 1,
            'journal_context_not_found'
        );

        const journal = rows[0];

        require(
            String(journal.id) === String(id),
            'journal_context_identity_mismatch'
        );

        require(
            journal.status === 'active' &&
            Number(journal.ojs_enabled) === 1,
            'journal_context_not_enabled'
        );

        require(
            journal.ojs_auth_method === 'bearer',
            'journal_context_authentication_unsupported'
        );

        require(
            typeof journal.ojs_api_token === 'string' &&
            journal.ojs_api_token.trim().length > 0,
            'journal_context_credentials_missing'
        );

        let url;

        try {
            url = new URL(journal.ojs_base_url);
        } catch {
            throw new Error(
                'journal_context_base_url_invalid'
            );
        }

        require(
            url.protocol === 'https:' &&
            !url.username &&
            !url.password &&
            !url.search &&
            !url.hash,
            'journal_context_base_url_insecure'
        );

        const baseUrl =
            url.href.replace(/\/+$/, '');

        const timeoutMs =
            Number(journal.ojs_timeout_ms ?? 15000);

        require(
            Number.isSafeInteger(timeoutMs) &&
            timeoutMs >= 1000 &&
            timeoutMs <= 60000,
            'journal_context_timeout_invalid'
        );

        if (frozenConfiguration !== null) {
            require(
                frozenConfiguration.journalId === id &&
                frozenConfiguration.integrationType === 'ojs' &&
                frozenConfiguration.baseUrl === baseUrl,
                'journal_context_frozen_destination_mismatch'
            );
        }

        const adapter = adapterFactory({
            baseUrl,
            token: journal.ojs_api_token,
            timeoutMs
        });

        let configuration;

        if (frozenConfiguration !== null) {
            const native =
                await adapter.discoverNativeConfiguration();

            require(
                native.contextId ===
                    frozenConfiguration.contextId,
                'journal_context_frozen_context_mismatch'
            );

            require(
                native.sectionIds.includes(
                    frozenConfiguration.sectionId
                ) &&
                native.authorUserGroupId ===
                    frozenConfiguration.userGroupId &&
                native.primaryGenreId ===
                    frozenConfiguration.genreId &&
                native.locale ===
                    frozenConfiguration.locale,
                'journal_context_frozen_parameters_unavailable'
            );

            require(
                native.issues.some(
                    issue =>
                        String(issue.id) ===
                        frozenConfiguration.remoteIssueId &&
                        (
                            frozenConfiguration.publishMode
                                !== 'continuous' ||
                            issue.published === true
                        )
                ),
                'journal_context_frozen_issue_unavailable'
            );

            configuration = frozenConfiguration;

        } else {
            configuration = await discover({
                adapter,
                journal,
                job,
                expectedContextId
            });
        }

        return Object.freeze({
            journalId: id,
            integrationType: 'ojs',
            baseUrl,
            adapter,
            configuration
        });
    }

    return Object.freeze({ load });
}
