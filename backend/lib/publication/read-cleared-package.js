import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const BASE = '/var/lib/ar-pdf-security/jobs';
const MAX_BYTES = 32 * 1024 * 1024;

function require(condition, code) {
    if (!condition) {
        const error = new Error(code);
        error.code = code;
        throw error;
    }
}

function sameFile(a, b) {
    return [
        'dev', 'ino', 'mode', 'uid', 'gid',
        'nlink', 'size', 'mtimeNs', 'ctimeNs'
    ].every(key => a[key] === b[key]);
}

export async function readClearedPackage(candidate) {
    require(
        candidate &&
        typeof candidate.sha256 === 'string' &&
        /^[a-f0-9]{64}$/.test(candidate.sha256) &&
        Number.isSafeInteger(candidate.bytes) &&
        candidate.bytes > 0 &&
        candidate.bytes <= MAX_BYTES,
        'invalid_candidate_identity'
    );

    const filename = candidate.storagePath;

    require(
        typeof filename === 'string' &&
        path.normalize(filename) === filename &&
        filename.startsWith(BASE + '/') &&
        filename.endsWith('.pdf'),
        'invalid_candidate_path'
    );

    const relative = path.relative(BASE, filename);
    const parts = relative.split('/');

    require(
        /^publication\.[A-Za-z0-9_-]+$/.test(parts[0]) &&
        (
            relative ===
                parts[0] + '/input/original.pdf' ||
            (
                parts.length >= 3 &&
                parts[1] === 'trusted' &&
                parts.at(-1) === candidate.sha256 + '.pdf'
            )
        ),
        'invalid_candidate_location'
    );

    require(
        await fs.realpath(filename) === filename,
        'noncanonical_candidate_path'
    );

    let directory = path.dirname(filename);

    while (true) {
        const info = await fs.lstat(directory);

        require(
            info.isDirectory() &&
            info.uid === 0 &&
            info.gid === 0 &&
            (info.mode & 0o022) === 0,
            'unprotected_candidate_directory'
        );

        if (directory === '/') {
            break;
        }

        directory = path.dirname(directory);
    }

    const initial = await fs.lstat(
        filename,
        { bigint: true }
    );

    require(
        initial.isFile() &&
        initial.uid === 0n &&
        initial.gid === 0n &&
        initial.nlink === 1n &&
        [0o400n, 0o444n].includes(
            initial.mode & 0o777n
        ) &&
        initial.size === BigInt(candidate.bytes),
        'invalid_protected_candidate'
    );

    const handle = await fs.open(
        filename,
        constants.O_RDONLY |
        constants.O_NOFOLLOW |
        constants.O_NONBLOCK
    );

    try {
        const before = await handle.stat({
            bigint: true
        });

        require(
            sameFile(initial, before),
            'candidate_identity_changed'
        );

        const pdf = Buffer.alloc(candidate.bytes);

        let offset = 0;

        while (offset < pdf.length) {
            const { bytesRead } = await handle.read(
                pdf,
                offset,
                Math.min(65536, pdf.length - offset),
                offset
            );

            require(
                bytesRead > 0,
                'candidate_truncated'
            );

            offset += bytesRead;
        }

        const extra = Buffer.alloc(1);

        const end = await handle.read(
            extra, 0, 1, offset
        );

        require(
            end.bytesRead === 0,
            'candidate_size_changed'
        );

        const after = await handle.stat({
            bigint: true
        });

        const current = await fs.lstat(
            filename,
            { bigint: true }
        );

        require(
            sameFile(before, after) &&
            sameFile(before, current),
            'candidate_changed_during_read'
        );

        require(
            pdf.subarray(0, 5).equals(
                Buffer.from('%PDF-')
            ),
            'invalid_candidate_pdf_header'
        );

        const sha256 = createHash('sha256')
            .update(pdf)
            .digest('hex');

        require(
            sha256 === candidate.sha256,
            'candidate_checksum_mismatch'
        );

        return pdf;

    } finally {
        await handle.close();
    }
}
