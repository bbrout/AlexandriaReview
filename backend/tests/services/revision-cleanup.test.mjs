import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
    removeSupersededFile
} from '../../lib/services/revision-cleanup.js';

function fixture(t) {
    const directory = fs.mkdtempSync(
        path.join(os.tmpdir(), 'ar-revision-test-')
    );

    t.after(() => fs.rmSync(directory, {
        recursive: true,
        force: true
    }));

    const previousPath = path.join(
        directory, 'paper.pdf'
    );

    const replacementPath = path.join(
        directory,
        'paper-revision-1-aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa.pdf'
    );

    fs.writeFileSync(previousPath, '%PDF-old');
    fs.writeFileSync(replacementPath, '%PDF-new');

    return {
        directory,
        previousPath,
        replacementPath
    };
}

test('Superseded PDF removed after replacement', t => {
    const f = fixture(t);

    assert.equal(
        removeSupersededFile(f).removed,
        true
    );

    assert.equal(fs.existsSync(f.previousPath), false);

    assert.equal(
        fs.readFileSync(f.replacementPath, 'utf8'),
        '%PDF-new'
    );
});

test('Repeated cleanup is harmless', t => {
    const f = fixture(t);

    removeSupersededFile(f);

    assert.equal(
        removeSupersededFile(f).alreadyAbsent,
        true
    );
});

test('Missing replacement preserves old file', t => {
    const f = fixture(t);

    fs.unlinkSync(f.replacementPath);

    assert.throws(() => removeSupersededFile(f));

    assert.equal(fs.existsSync(f.previousPath), true);
});

test('Empty replacement preserves old file', t => {
    const f = fixture(t);

    fs.writeFileSync(f.replacementPath, '');

    assert.throws(
        () => removeSupersededFile(f),
        /revision_replacement_not_available/
    );

    assert.equal(fs.existsSync(f.previousPath), true);
});

test('Referenced file cannot be deleted', t => {
    const f = fixture(t);

    assert.throws(
        () => removeSupersededFile({
            ...f,
            protectedPaths: [f.previousPath]
        }),
        /revision_cleanup_protected_file/
    );

    assert.equal(fs.existsSync(f.previousPath), true);
});

test('Replacement cannot delete itself', t => {
    const f = fixture(t);

    assert.throws(
        () => removeSupersededFile({
            ...f,
            previousPath: f.replacementPath
        }),
        /revision_cleanup_same_file/
    );
});

test('Final publication package protected', t => {
    const f = fixture(t);

    const packagePath = path.join(
        f.directory,
        'final-package.pdf'
    );

    fs.writeFileSync(packagePath, '%PDF-package');

    assert.throws(
        () => removeSupersededFile({
            ...f,
            previousPath: packagePath
        }),
        /revision_cleanup_unrecognized_file/
    );

    assert.equal(fs.existsSync(packagePath), true);
});

test('Files outside submission directory protected', t => {
    const f = fixture(t);

    assert.throws(
        () => removeSupersededFile({
            ...f,
            previousPath: '/tmp/paper.pdf'
        }),
        /revision_cleanup_path_mismatch/
    );
});

test('Symbolic link cannot be deleted as revision', t => {
    const f = fixture(t);

    fs.unlinkSync(f.previousPath);

    fs.symlinkSync(
        f.replacementPath,
        f.previousPath
    );

    assert.throws(
        () => removeSupersededFile(f),
        /revision_cleanup_unsafe_file/
    );

    assert.equal(
        fs.lstatSync(f.previousPath).isSymbolicLink(),
        true
    );
});

test('Hard-linked previous file protected', t => {
    const f = fixture(t);

    fs.linkSync(
        f.previousPath,
        path.join(f.directory, 'other.pdf')
    );

    assert.throws(
        () => removeSupersededFile(f),
        /revision_cleanup_unsafe_file/
    );
});

test('Symbolic replacement rejected', t => {
    const f = fixture(t);

    fs.unlinkSync(f.replacementPath);

    fs.symlinkSync(
        f.previousPath,
        f.replacementPath
    );

    assert.throws(
        () => removeSupersededFile(f),
        /revision_replacement_not_available/
    );

    assert.equal(fs.existsSync(f.previousPath), true);
});
