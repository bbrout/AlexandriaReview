import { JournalHttpError } from './http.js';

import {
    DELIVERY_FAILURE_CODE
} from './retry-policy.js';

const transientReadErrors = new Set([
    'journal_request_timeout',
    'journal_transport_failure',
    'journal_response_read_failure'
]);

const transientHttpStatuses = new Set([
    408, 429, 500, 502, 503, 504
]);

export function classifyPublicationFailure(error) {
    if (
        error?.code ===
        'PUBLICATION_COMMIT_OUTCOME_UNKNOWN'
    ) {
        return Object.freeze({
            action: 'preserve',
            suspension: null
        });
    }

    // An uncertain mutation is not evidence that
    // delivery failed. Preserve its identity and
    // require reconciliation.

    if (error?.outcomeUnknown === true) {
        return Object.freeze({
            action: 'reconcile',
            suspension: Object.freeze({
                status: 'blocked',
                errorCode:
                    'publication_remote_outcome_unknown',
                errorMessage:
                    'Remote operation requires reconciliation'
            })
        });
    }

    // Only positively identified transient read
    // failures consume the delivery retry allowance.

    if (
        error instanceof JournalHttpError &&
        error.outcomeUnknown === false &&
        (
            transientReadErrors.has(error.code) ||
            (
                error.code === 'journal_http_failure' &&
                transientHttpStatuses.has(error.status)
            )
        )
    ) {
        return Object.freeze({
            action: 'retry_delivery',
            suspension: Object.freeze({
                status: 'retry_pending',
                errorCode: DELIVERY_FAILURE_CODE,
                errorMessage:
                    'Journal communication failed',
                retrySeconds: 300
            })
        });
    }

    // Unknown errors, invalid configuration,
    // security failures and identity conflicts
    // require intervention rather than blind retries.

    return Object.freeze({
        action: 'block',
        suspension: Object.freeze({
            status: 'blocked',
            errorCode:
                'publication_execution_interrupted',
            errorMessage:
                'Publication requires reconciliation'
        })
    });
}
