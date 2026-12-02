import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';

const execute = promisify(execFile);

const SCRIPT =
    '/root/alexandria-review/backend/lib/publication/security/prepare-package.py';

const MAX_BYTES = 32 * 1024 * 1024;

function require(condition, code) {
    if (!condition) {
        const error = new Error(code);
        error.code = code;
        throw error;
    }
}

export async function preparePublicationPackage({
    source,
    sha256,
    bytes
} = {}) {
    require(
        typeof source === 'string' &&
        path.isAbsolute(source) &&
        path.normalize(source) === source &&
        !source.includes('\0'),
        'invalid_preparation_source'
    );

    require(
        typeof sha256 === 'string' &&
        /^[a-f0-9]{64}$/.test(sha256),
        'invalid_preparation_checksum'
    );

    require(
        Number.isSafeInteger(bytes) &&
        bytes > 0 &&
        bytes <= MAX_BYTES,
        'invalid_preparation_size'
    );

    let stdout;

    try {
        ({ stdout } = await execute(
            '/usr/bin/python3',
            [
                '-I',
                SCRIPT,
                source,
                sha256,
                String(bytes)
            ],
            {
                timeout: 180000,
                maxBuffer: 2 * 1024 * 1024,
                encoding: 'utf8',
                killSignal: 'SIGKILL',
                env: {
                    PATH: '/usr/bin:/bin',
                    LANG: 'C.UTF-8',
                    HOME: '/root'
                }
            }
        ));
    } catch {
        throw Object.assign(
            new Error('package_preparation_failed'),
            { code: 'package_preparation_failed' }
        );
    }

    let prepared;

    try {
        prepared = JSON.parse(stdout);
    } catch {
        throw Object.assign(
            new Error('invalid_preparation_response'),
            { code: 'invalid_preparation_response' }
        );
    }

    require(
        prepared?.preparation_version ===
            'ar-package-preparation-v1' &&
        prepared.publication_authorized === false &&
        prepared.report?.publication_authorized === false,
        'invalid_preparation_response'
    );

    require(
        prepared.report.original?.sha256 === sha256 &&
        prepared.report.original?.bytes === bytes,
        'preparation_identity_mismatch'
    );

    require(
        typeof prepared.job === 'string' &&
        /^\/var\/lib\/ar-pdf-security\/jobs\/publication\.[A-Za-z0-9_-]+$/
            .test(prepared.job),
        'invalid_preparation_workspace'
    );

    return prepared;
}
