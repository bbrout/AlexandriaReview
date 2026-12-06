import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
    requireUncommittedPackage
} from '../../lib/services/final-package-protection.js';

function fixture(t) {
    const root = fs.realpathSync(
        fs.mkdtempSync(
            path.join(os.tmpdir(), 'ar-package-')
        )
    );

    t.after(() => {
        fs.rmSync(root, {
            recursive: true,
            force: true
        });
    });

    const directory = path.join(
        root, 'authors', '10', 'submissions', '20'
    );

    fs.mkdirSync(directory, { recursive: true });

    const state = {
        jobs: [],
        events: [],
        queries: []
    };

    const connection = {
        async execute(sql, params) {
            state.queries.push({ sql, params });

            if (sql.includes('FROM publication_jobs')) {
                return [state.jobs];
            }

            if (sql.includes(
                'FROM author_reviewer_contract_events'
            )) {
                return [state.events];
            }

            throw new Error('unexpected_query');
        }
    };

    const options = {
        connection,
        submissionId: '20',
        directory,
        uploadRoot: root
    };

    return {
        state,
        options,
        directory,
        root,
        run: () => requireUncommittedPackage(options)
    };
}

test('New package can be installed', async t => {
    const f = fixture(t);

    assert.deepEqual(
        await f.run(),
        { replaceable: true }
    );
});

test('Orphaned package can be replaced', async t => {
    const f = fixture(t);

    for (const name of [
        'review.pdf',
        'final-package.pdf'
    ]) {
        fs.writeFileSync(
            path.join(f.directory, name),
            '%PDF-orphan'
        );
    }

    assert.deepEqual(
        await f.run(),
        { replaceable: true }
    );
});

for (const status of [
    'queued',
    'running',
    'retry_pending',
    'scheduled',
    'blocked',
    'published',
    'settled',
    'cancelled'
]) {
    test(
        'Existing ' + status + ' job protects package',
        async t => {
            const f = fixture(t);

            f.state.jobs.push({
                id: 1,
                contract_id: 99,
                status
            });

            await assert.rejects(
                f.run(),
                /committed_publication_package_exists/
            );
        }
    );
}

test('Committed review event protects file', async t => {
    const f = fixture(t);

    f.state.events.push({
        id: 1,
        contract_id: 99,
        event_type: 'final_review_uploaded'
    });

    await assert.rejects(
        f.run(),
        /committed_review_file_exists/
    );
});

test('Symbolic link cannot be overwritten', async t => {
    const f = fixture(t);

    const target = path.join(f.root, 'protected.pdf');

    fs.writeFileSync(target, '%PDF-protected');

    fs.symlinkSync(
        target,
        path.join(f.directory, 'review.pdf')
    );

    await assert.rejects(
        f.run(),
        /unsafe_existing_package_file/
    );

    assert.equal(
        fs.readFileSync(target, 'utf8'),
        '%PDF-protected'
    );
});

test('Hard-linked package cannot be overwritten', async t => {
    const f = fixture(t);

    const target = path.join(f.root, 'protected.pdf');

    fs.writeFileSync(target, '%PDF-protected');

    fs.linkSync(
        target,
        path.join(f.directory, 'final-package.pdf')
    );

    await assert.rejects(
        f.run(),
        /unsafe_existing_package_file/
    );
});

test('Directory cannot masquerade as package', async t => {
    const f = fixture(t);

    fs.mkdirSync(
        path.join(f.directory, 'final-package.pdf')
    );

    await assert.rejects(
        f.run(),
        /unsafe_existing_package_file/
    );
});

test('Wrong submission directory rejected', async t => {
    const f = fixture(t);

    f.options.submissionId = '21';

    await assert.rejects(
        f.run(),
        /invalid_package_storage_identity/
    );
});

test('Storage outside upload root rejected', async t => {
    const f = fixture(t);

    f.options.directory = f.root;

    await assert.rejects(
        f.run(),
        /invalid_package_storage_identity/
    );
});

test('Publication jobs checked under lock', async t => {
    const f = fixture(t);

    await f.run();

    assert.match(
        f.state.queries[0].sql,
        /FOR UPDATE/
    );

    assert.deepEqual(
        f.state.queries[0].params,
        ['20']
    );
});

test('Both committed filenames checked under lock', async t => {
    const f = fixture(t);

    await f.run();

    assert.match(
        f.state.queries[1].sql,
        /FOR UPDATE/
    );

    assert.deepEqual(
        f.state.queries[1].params,
        [
            'authors/10/submissions/20/review.pdf',
            'authors/10/submissions/20/final-package.pdf'
        ]
    );
});

test('Protection runs before package generation', () => {
    const source = fs.readFileSync(
        new URL(
            '../../routes/reviewerReviewRoutes.js',
            import.meta.url
        ),
        'utf8'
    );

    const guard = source.indexOf(
        'await requireUncommittedPackage('
    );

    const stage = source.indexOf(
        'fs.mkdirSync(stage',
        guard
    );

    const install = source.indexOf(
        'fs.renameSync(source, destination)',
        stage
    );

    assert.ok(guard >= 0);
    assert.ok(stage > guard);
    assert.ok(install > stage);
});
