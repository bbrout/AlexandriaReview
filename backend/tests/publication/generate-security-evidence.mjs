import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

import {
    preparePublicationPackage
} from '../../lib/publication/prepare-publication-package.js';

import {
    normalizeClearance
} from '../../lib/publication/security-clearance.js';

const stage = process.argv[2];

assert.ok(stage);
assert.equal(path.resolve(stage), stage);

for (const [kind, expected] of [
    ['clean', 'clean_pending_release'],
    ['corrected', 'reviewer_approval_required']
]) {
    const source = path.join(stage, kind + '.pdf');
    const data = await fs.readFile(source);

    const sha256 = createHash('sha256')
        .update(data)
        .digest('hex');

    const prepared = await preparePublicationPackage({
        source,
        sha256,
        bytes: data.length
    });

    assert.equal(
        prepared.report.status,
        expected,
        kind + ': unexpected pipeline outcome'
    );

    assert.equal(prepared.publication_authorized, false);
    assert.equal(prepared.report.publication_authorized, false);

    const clearance = normalizeClearance({
        id: 123,
        package_sha256: sha256,
        package_bytes: data.length
    }, prepared);

    assert.equal(
        clearance.status,
        kind === 'clean'
            ? 'clean_cleared'
            : 'reviewer_approval_required'
    );

    await fs.writeFile(
        path.join(stage, `clearance-${kind}-evidence.json`),
        JSON.stringify(prepared, null, 2),
        { flag: 'wx', mode: 0o600 }
    );

    console.log('PASS: Genuine security evidence:', kind);
    console.log('Protected workspace:', prepared.job);
}

console.log('ALL SECURITY EVIDENCE GENERATED');
