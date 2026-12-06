export const MAX_DELIVERY_FAILURES = 3;

export const DELIVERY_FAILURE_CODE =
    'publication_delivery_failed';

export function deliveryFailurePolicy(previousFailures) {
    if (
        !Number.isSafeInteger(previousFailures) ||
        previousFailures < 0 ||
        previousFailures >= MAX_DELIVERY_FAILURES
    ) {
        throw new Error(
            'invalid_publication_failure_count'
        );
    }

    const failureCount = previousFailures + 1;
    const exhausted =
        failureCount >= MAX_DELIVERY_FAILURES;

    return Object.freeze({
        failureCount,
        maximumFailures: MAX_DELIVERY_FAILURES,
        exhausted,
        status: exhausted
            ? 'blocked'
            : 'retry_pending',
        errorCode: DELIVERY_FAILURE_CODE,
        errorMessage: exhausted
            ? 'Publication delivery failed three times; intervention required'
            : 'Confirmed publication delivery failure; retry scheduled',
        retrySeconds: exhausted
            ? null
            : failureCount === 1
                ? 300
                : 900
    });
}

export async function readDeliveryFailureCount(
    connection,
    jobId
) {
    if (
        !/^[1-9]\d*$/.test(String(jobId)) ||
        !Number.isSafeInteger(Number(jobId))
    ) {
        throw new Error(
            'invalid_publication_job_id'
        );
    }

    const [rows] = await connection.execute(`
        SELECT COUNT(*) AS failure_count
        FROM publication_job_events
        WHERE publication_job_id = ?
          AND event_type IN (
              'retry_scheduled',
              'job_blocked'
          )
          AND JSON_UNQUOTE(
              JSON_EXTRACT(event_data, '$.errorCode')
          ) = ?
    `, [
        jobId,
        DELIVERY_FAILURE_CODE
    ]);

    if (
        rows.length !== 1 ||
        !/^\d+$/.test(
            String(rows[0].failure_count)
        )
    ) {
        throw new Error(
            'invalid_publication_failure_history'
        );
    }

    const count = Number(rows[0].failure_count);

    if (
        !Number.isSafeInteger(count) ||
        count < 0
    ) {
        throw new Error(
            'invalid_publication_failure_history'
        );
    }

    return count;
}
