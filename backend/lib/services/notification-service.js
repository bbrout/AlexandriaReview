export function createNotificationService({
    repository,
    sendMailChecked
} = {}) {
    if (
        typeof repository?.claimNotification !== 'function' ||
        typeof repository?.recordNotificationOutcome !== 'function' ||
        typeof sendMailChecked !== 'function'
    ) {
        throw new Error(
            'notification_service_dependencies_invalid'
        );
    }

    async function deliverNext() {
        const claim =
            await repository.claimNotification();

        if (claim === null) {
            return Object.freeze({
                processed: false
            });
        }

        let outcome;

        try {
            const info = await sendMailChecked(
                claim.recipient,
                claim.subject,
                claim.body
            );

            const accepted =
                Array.isArray(info?.accepted)
                    ? info.accepted
                    : null;

            const rejected =
                Array.isArray(info?.rejected)
                    ? info.rejected
                    : null;

            const pending =
                info?.pending === undefined
                    ? []
                    : info.pending;

            const validMessageId =
                typeof info?.messageId === 'string' &&
                info.messageId.trim().length > 0 &&
                info.messageId.length <= 255 &&
                !/[\x00-\x1f\x7f]/.test(
                    info.messageId
                );

            if (
                accepted?.length === 1 &&
                accepted[0] === claim.recipient &&
                rejected?.length === 0 &&
                Array.isArray(pending) &&
                pending.length === 0 &&
                validMessageId
            ) {
                outcome = {
                    status: 'sent',
                    messageId: info.messageId
                };

            } else if (
                accepted?.length === 0 &&
                rejected?.length === 1 &&
                rejected[0] === claim.recipient &&
                Array.isArray(pending) &&
                pending.length === 0
            ) {
                outcome = {
                    status: 'failed',
                    errorCode: 'smtp_recipient_rejected'
                };

            } else {
                outcome = {
                    status: 'uncertain',
                    errorCode:
                        'smtp_acceptance_evidence_invalid'
                };
            }

        } catch {
            outcome = {
                status: 'uncertain',
                errorCode: 'smtp_outcome_unknown'
            };
        }

        const evidence = Object.freeze({
            id: claim.id,
            attemptToken: claim.attemptToken,
            ...outcome
        });

        let recorded;

        try {
            recorded =
                await repository.recordNotificationOutcome(
                    evidence
                );

        } catch (error) {
            // Retry persistence of the same evidence only.
            // Never repeat the SMTP transmission.
            try {
                recorded =
                    await repository.recordNotificationOutcome(
                        evidence
                    );

            } catch {
                throw Object.assign(
                    new Error(
                        'notification_outcome_persistence_failed'
                    ),
                    {
                        code:
                            'notification_outcome_persistence_failed',
                        notificationId: claim.id
                    }
                );
            }
        }

        if (
            recorded?.recorded !== true ||
            recorded.status !== outcome.status
        ) {
            throw new Error(
                'notification_outcome_confirmation_invalid'
            );
        }

        return Object.freeze({
            processed: true,
            notificationId: claim.id,
            publicationJobId: claim.publicationJobId,
            role: claim.role,
            status: outcome.status
        });
    }

    return Object.freeze({
        deliverNext
    });
}
