import fs from 'node:fs';
import path from 'node:path';

function requireState(condition, code) {
    if (!condition) {
        throw Object.assign(new Error(code), { code });
    }
}

export async function requireUncommittedPackage({
    connection,
    submissionId,
    directory,
    uploadRoot
}) {
    requireState(
        /^[1-9]\d*$/.test(String(submissionId)),
        'invalid_package_submission_identity'
    );

    requireState(
        fs.realpathSync(directory) === directory &&
        fs.realpathSync(uploadRoot) === uploadRoot,
        'invalid_package_directory'
    );

    const relativeDirectory = path.relative(
        uploadRoot,
        directory
    );

    requireState(
        /^authors\/[1-9]\d*\/submissions\/[1-9]\d*$/
            .test(relativeDirectory) &&
        path.basename(directory) === String(submissionId),
        'invalid_package_storage_identity'
    );

    const [jobs] = await connection.execute(`
        SELECT id, contract_id, status
        FROM publication_jobs
        WHERE ar_submission_id = ?
        FOR UPDATE
    `, [submissionId]);

    requireState(
        jobs.length === 0,
        'committed_publication_package_exists'
    );

    const reviewRelativePath =
        relativeDirectory + '/review.pdf';

    const packageRelativePath =
        relativeDirectory + '/final-package.pdf';

    const [events] = await connection.execute(`
        SELECT id, contract_id, event_type
        FROM author_reviewer_contract_events
        WHERE file_storage_path IN (?, ?)
        FOR UPDATE
    `, [
        reviewRelativePath,
        packageRelativePath
    ]);

    requireState(
        events.length === 0,
        'committed_review_file_exists'
    );

    for (const filename of [
        'review.pdf',
        'final-package.pdf'
    ]) {
        const destination = path.join(
            directory,
            filename
        );

        let stats;

        try {
            stats = fs.lstatSync(destination);
        } catch (error) {
            if (error.code === 'ENOENT') {
                continue;
            }

            throw error;
        }

        requireState(
            stats.isFile() &&
            !stats.isSymbolicLink() &&
            stats.nlink === 1 &&
            fs.realpathSync(destination) === destination,
            'unsafe_existing_package_file'
        );
    }

    return Object.freeze({
        replaceable: true
    });
}
