export class JournalHttpError extends Error {
    constructor(code, {
        status = null,
        outcomeUnknown = false
    } = {}) {
        super(code);
        this.name = 'JournalHttpError';
        this.code = code;
        this.status = status;
        this.outcomeUnknown = outcomeUnknown;
    }
}

export function createJournalHttp({
    baseUrl,
    token,
    timeoutMs = 30000,
    maxResponseBytes = 8 * 1024 * 1024,
    fetchImpl = globalThis.fetch
} = {}) {
    let base;

    try {
        base = new URL(baseUrl);
    } catch {
        throw new JournalHttpError('invalid_journal_url');
    }

    if (
        base.protocol !== 'https:' ||
        base.username ||
        base.password ||
        base.search ||
        base.hash
    ) {
        throw new JournalHttpError('invalid_journal_url');
    }

    if (
        typeof token !== 'string' ||
        !token.length ||
        /[\s\x00-\x1f\x7f]/.test(token)
    ) {
        throw new JournalHttpError('invalid_journal_token');
    }

    if (
        !Number.isSafeInteger(timeoutMs) ||
        timeoutMs < 100 ||
        timeoutMs > 300000
    ) {
        throw new JournalHttpError('invalid_request_timeout');
    }

    if (
        !Number.isSafeInteger(maxResponseBytes) ||
        maxResponseBytes < 1024 ||
        maxResponseBytes > 64 * 1024 * 1024
    ) {
        throw new JournalHttpError('invalid_response_limit');
    }

    if (typeof fetchImpl !== 'function') {
        throw new JournalHttpError('invalid_http_client');
    }

    base.pathname = base.pathname.replace(/\/+$/, '') + '/';

    const basePath = base.pathname;

    async function request(relativePath, {
        method = 'GET',
        query = null,
        json,
        form
    } = {}) {
        if (
            typeof relativePath !== 'string' ||
            !relativePath.length ||
            !/^[A-Za-z0-9._/-]+$/.test(relativePath) ||
            relativePath.startsWith('/') ||
            relativePath.split('/').some(
                part => !part || part === '.' || part === '..'
            )
        ) {
            throw new JournalHttpError('invalid_endpoint_path');
        }

        if (!['GET', 'POST', 'PUT', 'PATCH'].includes(method)) {
            throw new JournalHttpError('invalid_http_method');
        }

        const mutating = method !== 'GET';

        if (
            (json !== undefined && form !== undefined) ||
            (!mutating && (
                json !== undefined || form !== undefined
            ))
        ) {
            throw new JournalHttpError('invalid_request_body');
        }

        const url = new URL(relativePath, base);

        if (
            url.origin !== base.origin ||
            !url.pathname.startsWith(basePath)
        ) {
            throw new JournalHttpError('endpoint_outside_journal');
        }

        if (query !== null) {
            url.search = new URLSearchParams(query).toString();
        }

        const headers = {
            Accept: 'application/json',
            Authorization: `Bearer ${token}`,
            'Cache-Control': 'no-cache, no-store'
        };

        let body;

        if (json !== undefined) {
            headers['Content-Type'] = 'application/json';
            body = JSON.stringify(json);
        }

        if (form !== undefined) {
            if (
                !(form instanceof FormData) &&
                !(form instanceof URLSearchParams)
            ) {
                throw new JournalHttpError('invalid_form_body');
            }

            body = form;
        }

        const signal = AbortSignal.timeout(timeoutMs);

        let response;

        try {
            response = await fetchImpl(url, {
                method,
                headers,
                body,
                signal,
                redirect: 'manual',
                credentials: 'omit',
                cache: 'no-store'
            });
        } catch {
            throw new JournalHttpError(
                signal.aborted
                    ? 'journal_request_timeout'
                    : 'journal_transport_failure',
                { outcomeUnknown: mutating }
            );
        }

        const status = response.status;

        async function rejectResponse(code) {
            try {
                await response.body?.cancel();
            } catch {}

            throw new JournalHttpError(code, {
                status,
                outcomeUnknown: mutating
            });
        }

        if (status >= 300 && status < 400) {
            return rejectResponse('journal_redirect_rejected');
        }

        if (!response.ok) {
            return rejectResponse('journal_http_failure');
        }

        const contentType =
            response.headers.get('content-type') || '';

        if (
            !/^application\/(?:json|[a-z0-9.+-]+\+json)(?:\s*;|$)/i
                .test(contentType)
        ) {
            return rejectResponse('journal_invalid_content_type');
        }

        const declaredLength =
            response.headers.get('content-length');

        if (
            declaredLength !== null &&
            Number(declaredLength) > maxResponseBytes
        ) {
            return rejectResponse('journal_response_too_large');
        }

        if (!response.body) {
            throw new JournalHttpError('journal_empty_response', {
                status,
                outcomeUnknown: mutating
            });
        }

        const reader = response.body.getReader();
        const chunks = [];
        let bytes = 0;

        try {
            while (true) {
                const { done, value } = await reader.read();

                if (done) break;

                bytes += value.byteLength;

                if (bytes > maxResponseBytes) {
                    try {
                        await reader.cancel();
                    } catch {}

                    throw new JournalHttpError(
                        'journal_response_too_large',
                        { status, outcomeUnknown: mutating }
                    );
                }

                chunks.push(Buffer.from(value));
            }
        } catch (error) {
            if (error instanceof JournalHttpError) {
                throw error;
            }

            throw new JournalHttpError(
                signal.aborted
                    ? 'journal_request_timeout'
                    : 'journal_response_read_failure',
                { status, outcomeUnknown: mutating }
            );
        } finally {
            reader.releaseLock();
        }

        let data;

        try {
            data = JSON.parse(
                Buffer.concat(chunks).toString('utf8')
            );
        } catch {
            throw new JournalHttpError('journal_invalid_json', {
                status,
                outcomeUnknown: mutating
            });
        }

        if (data === null || typeof data !== 'object') {
            throw new JournalHttpError(
                'journal_invalid_response',
                { status, outcomeUnknown: mutating }
            );
        }

        return Object.freeze({ status, data });
    }

    return Object.freeze({ request });
}
