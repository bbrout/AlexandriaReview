import fs from 'node:fs';
import path from 'node:path';

export function validateSupersededFile({
    directory,
    previousPath,
    replacementPath,
    protectedPaths = []
}) {
    const root = path.resolve(directory);
    const previous = path.resolve(previousPath);
    const replacement = path.resolve(replacementPath);

    if (
        path.dirname(previous) !== root ||
        path.dirname(replacement) !== root
    ) {
        throw new Error('revision_cleanup_path_mismatch');
    }

    if (previous === replacement) {
        throw new Error('revision_cleanup_same_file');
    }

    if (
        protectedPaths.some(value =>
            value &&
            path.resolve(value) === previous
        )
    ) {
        throw new Error('revision_cleanup_protected_file');
    }

    if (
        !/^(?:paper|submission|abstract)(?:-revision-\d+-[a-f0-9-]{36})?\.pdf$/i
            .test(path.basename(previous))
    ) {
        throw new Error('revision_cleanup_unrecognized_file');
    }

    return previous;
}

export function removeSupersededFile({
    directory,
    previousPath,
    replacementPath,
    protectedPaths = []
}) {
    const previous = validateSupersededFile({
        directory,
        previousPath,
        replacementPath,
        protectedPaths
    });

    const replacement = fs.lstatSync(replacementPath);

    if (
        !replacement.isFile() ||
        replacement.isSymbolicLink() ||
        replacement.size < 5
    ) {
        throw new Error('revision_replacement_not_available');
    }

    let old;

    try {
        old = fs.lstatSync(previous);
    } catch (error) {
        if (error.code === 'ENOENT') {
            return { removed: false, alreadyAbsent: true };
        }

        throw error;
    }

    if (
        !old.isFile() ||
        old.isSymbolicLink() ||
        old.nlink !== 1
    ) {
        throw new Error('revision_cleanup_unsafe_file');
    }

    fs.unlinkSync(previous);

    const fd = fs.openSync(directory, 'r');

    try {
        fs.fsyncSync(fd);
    } finally {
        fs.closeSync(fd);
    }

    return { removed: true, alreadyAbsent: false };
}
