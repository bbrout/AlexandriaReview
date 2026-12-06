export class SubmissionCommitUnknown extends Error {
    constructor(cause) {
        super("submission_commit_outcome_unknown", { cause });
        this.code = "submission_commit_outcome_unknown";
    }
}

export async function withSubmissionTransaction(
    pool,
    operation,
    cleanup = async () => {}
) {
    let connection;
    let committed = false;
    let commitStarted = false;
    let transactionStarted = false;
    let destroyed = false;

    function destroy() {
        destroyed = true;
        connection.destroy();
    }

    try {
        connection = await pool.getConnection();

        await connection.beginTransaction();
        transactionStarted = true;

        const result = await operation(connection);

        commitStarted = true;
        await connection.commit();
        committed = true;

        return result;

    } catch (error) {
        if (commitStarted && !committed) {
            destroy();
            throw new SubmissionCommitUnknown(error);
        }

        if (transactionStarted) {
            try {
                await connection.rollback();
            } catch (rollbackError) {
                destroy();

                console.error(
                    "Submission rollback outcome uncertain"
                );

                throw new SubmissionCommitUnknown(
                    rollbackError
                );
            }
        }

        try {
            await cleanup();
        } catch (cleanupError) {
            console.error(
                "Submission file cleanup deferred",
                cleanupError.code || "cleanup_failed"
            );
        }

        throw error;

    } finally {
        if (connection && !destroyed) {
            connection.release();
        }
    }
}
