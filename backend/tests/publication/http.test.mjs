import assert from 'node:assert/strict';

import {
    createJournalHttp,
    JournalHttpError
} from '../../lib/publication/http.js';

let passed = 0;

async function test(name, operation) {
    await operation();
    passed++;
    console.log('PASS: ' + name);
}

const baseUrl =
    'https://journal.example.org/index.php/test';

const token = 'private-test-token';

function response(data = { ok: true }, status = 200) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            'Content-Type': 'application/json'
        }
    });
}

function fixture(handler, overrides = {}) {
    const calls = [];

    const client = createJournalHttp({
        baseUrl,
        token,
        ...overrides,
        fetchImpl: async (url, options) => {
            calls.push({ url, options });

            return handler
                ? handler(url, options)
                : response();
        }
    });

    return { client, calls };
}

function expectedError(code, unknown = false, status = null) {
    return error => {
        assert.ok(error instanceof JournalHttpError);
        assert.equal(error.code, code);
        assert.equal(error.outcomeUnknown, unknown);
        assert.equal(error.status, status);
        assert.ok(!error.message.includes(token));
        return true;
    };
}

await test('Authenticated GET request', async () => {
    const f = fixture();

    const result = await f.client.request(
        'api/v1/submissions'
    );

    assert.deepEqual(result, {
        status: 200,
        data: { ok: true }
    });

    assert.equal(f.calls.length, 1);

    const { url, options } = f.calls[0];

    assert.equal(
        url.href,
        baseUrl + '/api/v1/submissions'
    );

    assert.equal(options.method, 'GET');
    assert.equal(
        options.headers.Authorization,
        'Bearer ' + token
    );

    assert.equal(options.headers.Accept, 'application/json');
    assert.equal(options.redirect, 'manual');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.cache, 'no-store');
    assert.ok(options.signal instanceof AbortSignal);
    assert.ok(Object.isFrozen(result));
});

await test('Trailing base URL slash normalized', async () => {
    const f = fixture(null, {
        baseUrl: baseUrl + '///'
    });

    await f.client.request('api/v1/issues');

    assert.equal(
        f.calls[0].url.href,
        baseUrl + '/api/v1/issues'
    );
});

await test('Query parameters encoded correctly', async () => {
    const f = fixture();

    await f.client.request('api/v1/issues', {
        query: {
            count: 100,
            search: 'a&b c'
        }
    });

    const url = f.calls[0].url;

    assert.equal(url.searchParams.get('count'), '100');
    assert.equal(url.searchParams.get('search'), 'a&b c');
});

for (const method of ['POST', 'PUT', 'PATCH']) {
    await test('JSON request: ' + method, async () => {
        const f = fixture();

        await f.client.request('api/v1/submissions', {
            method,
            json: { sectionId: 7 }
        });

        const options = f.calls[0].options;

        assert.equal(options.method, method);
        assert.equal(
            options.headers['Content-Type'],
            'application/json'
        );

        assert.deepEqual(
            JSON.parse(options.body),
            { sectionId: 7 }
        );
    });
}

await test('Multipart PDF upload preserves FormData', async () => {
    const f = fixture();
    const form = new FormData();

    form.append(
        'file',
        new Blob(['%PDF-test'], {
            type: 'application/pdf'
        }),
        'package.pdf'
    );

    form.append('ar_identifier', 'ar-contract-6');

    await f.client.request('api/v1/upload', {
        method: 'POST',
        form
    });

    const options = f.calls[0].options;

    assert.equal(options.body, form);
    assert.equal(
        options.headers['Content-Type'],
        undefined
    );
});

await test('URL-encoded editorial operation', async () => {
    const f = fixture();

    const form = new URLSearchParams({
        decision: '17'
    });

    await f.client.request('api/v1/decisions', {
        method: 'POST',
        form
    });

    assert.equal(f.calls[0].options.body, form);
});

for (const value of [
    'http://journal.example.org',
    'ftp://journal.example.org',
    'not-a-url',
    'https://user:password@journal.example.org',
    'https://journal.example.org?token=abc',
    'https://journal.example.org#fragment'
]) {
    await test('Invalid base URL rejected', async () => {
        assert.throws(
            () => fixture(null, { baseUrl: value }),
            expectedError('invalid_journal_url')
        );
    });
}

for (const value of [
    '',
    null,
    'token with spaces',
    'token\ninjection',
    'token\rheader',
    'token\tinvalid'
]) {
    await test('Invalid authentication token rejected', async () => {
        assert.throws(
            () => fixture(null, { token: value }),
            expectedError('invalid_journal_token')
        );
    });
}

for (const value of [0, 99, 300001, 100.5]) {
    await test('Invalid timeout rejected', async () => {
        assert.throws(
            () => fixture(null, { timeoutMs: value }),
            expectedError('invalid_request_timeout')
        );
    });
}

for (const value of [
    0,
    1023,
    64 * 1024 * 1024 + 1,
    1024.5
]) {
    await test('Invalid response limit rejected', async () => {
        assert.throws(
            () => fixture(null, {
                maxResponseBytes: value
            }),
            expectedError('invalid_response_limit')
        );
    });
}

await test('Invalid HTTP implementation rejected', async () => {
    assert.throws(
        () => createJournalHttp({
            baseUrl,
            token,
            fetchImpl: null
        }),
        expectedError('invalid_http_client')
    );
});

for (const endpoint of [
    '',
    '/api/v1/issues',
    '//foreign.example.org/api',
    'https://foreign.example.org/api',
    '../api',
    'api/../issues',
    'api/./issues',
    'api//issues',
    'api/%2e%2e/issues',
    'api\\issues',
    'api/issues?token=abc',
    'api/issues#fragment'
]) {
    await test('Unsafe endpoint rejected: ' + endpoint, async () => {
        const f = fixture();

        await assert.rejects(
            () => f.client.request(endpoint),
            expectedError('invalid_endpoint_path')
        );

        assert.equal(f.calls.length, 0);
    });
}

await test('Unsupported HTTP method rejected', async () => {
    const f = fixture();

    await assert.rejects(
        () => f.client.request('api/v1/issues', {
            method: 'DELETE'
        }),
        expectedError('invalid_http_method')
    );

    assert.equal(f.calls.length, 0);
});

await test('GET request body rejected', async () => {
    const f = fixture();

    await assert.rejects(
        () => f.client.request('api/v1/issues', {
            json: { unexpected: true }
        }),
        expectedError('invalid_request_body')
    );

    assert.equal(f.calls.length, 0);
});

await test('Conflicting request bodies rejected', async () => {
    const f = fixture();

    await assert.rejects(
        () => f.client.request('api/v1/issues', {
            method: 'POST',
            json: {},
            form: new FormData()
        }),
        expectedError('invalid_request_body')
    );

    assert.equal(f.calls.length, 0);
});

await test('Invalid form body rejected', async () => {
    const f = fixture();

    await assert.rejects(
        () => f.client.request('api/v1/issues', {
            method: 'POST',
            form: 'invalid'
        }),
        expectedError('invalid_form_body')
    );

    assert.equal(f.calls.length, 0);
});

for (const status of [301, 302, 303, 307, 308]) {
    await test('Redirect rejected: ' + status, async () => {
        const f = fixture(() => new Response(null, {
            status,
            headers: {
                Location: 'https://foreign.example.org'
            }
        }));

        await assert.rejects(
            () => f.client.request('api/v1/issues'),
            expectedError(
                'journal_redirect_rejected',
                false,
                status
            )
        );

        assert.equal(f.calls.length, 1);
    });
}

await test('Mutating redirect requires reconciliation', async () => {
    const f = fixture(() => new Response(null, {
        status: 307,
        headers: {
            Location: 'https://foreign.example.org'
        }
    }));

    await assert.rejects(
        () => f.client.request('api/v1/submissions', {
            method: 'POST',
            json: {}
        }),
        expectedError(
            'journal_redirect_rejected',
            true,
            307
        )
    );

    assert.equal(f.calls.length, 1);
});

for (const status of [
    400, 401, 403, 404, 409, 422, 429, 500, 503
]) {
    await test('HTTP failure rejected: ' + status, async () => {
        const f = fixture(() => response({
            error: token
        }, status));

        await assert.rejects(
            () => f.client.request('api/v1/issues'),
            expectedError(
                'journal_http_failure',
                false,
                status
            )
        );

        assert.equal(f.calls.length, 1);
    });
}

await test('Failed mutation is not automatically retried', async () => {
    const f = fixture(() => response({
        error: 'unknown outcome'
    }, 500));

    await assert.rejects(
        () => f.client.request('api/v1/submissions', {
            method: 'POST',
            json: {}
        }),
        expectedError(
            'journal_http_failure',
            true,
            500
        )
    );

    assert.equal(f.calls.length, 1);
});

for (const method of ['GET', 'POST']) {
    await test('Network failure: ' + method, async () => {
        const f = fixture(() => {
            throw new Error(token);
        });

        await assert.rejects(
            () => f.client.request('api/v1/issues', {
                method
            }),
            expectedError(
                'journal_transport_failure',
                method !== 'GET'
            )
        );

        assert.equal(f.calls.length, 1);
    });
}

for (const method of ['GET', 'POST']) {
    await test('Request timeout: ' + method, async () => {
        const f = fixture((url, options) => {
            return new Promise((resolve, reject) => {
                const keepAlive = setTimeout(
                    () => reject(new Error('timeout failed')),
                    2000
                );

                options.signal.addEventListener(
                    'abort',
                    () => {
                        clearTimeout(keepAlive);
                        reject(options.signal.reason);
                    },
                    { once: true }
                );
            });
        }, {
            timeoutMs: 100
        });

        await assert.rejects(
            () => f.client.request('api/v1/issues', {
                method
            }),
            expectedError(
                'journal_request_timeout',
                method !== 'GET'
            )
        );

        assert.equal(f.calls.length, 1);
    });
}

await test('HTML response rejected', async () => {
    const f = fixture(() => new Response(
        '<html>Login required</html>',
        {
            headers: {
                'Content-Type': 'text/html'
            }
        }
    ));

    await assert.rejects(
        () => f.client.request('api/v1/issues'),
        expectedError(
            'journal_invalid_content_type',
            false,
            200
        )
    );
});

await test('JSON media type with charset accepted', async () => {
    const f = fixture(() => new Response('{}', {
        headers: {
            'Content-Type':
                'application/json; charset=utf-8'
        }
    }));

    assert.deepEqual(
        (await f.client.request('api/v1/issues')).data,
        {}
    );
});

await test('Structured JSON media type accepted', async () => {
    const f = fixture(() => new Response('{}', {
        headers: {
            'Content-Type': 'application/vnd.api+json'
        }
    }));

    assert.deepEqual(
        (await f.client.request('api/v1/issues')).data,
        {}
    );
});

await test('Malformed JSON rejected', async () => {
    const f = fixture(() => new Response('{invalid', {
        headers: {
            'Content-Type': 'application/json'
        }
    }));

    await assert.rejects(
        () => f.client.request('api/v1/issues'),
        expectedError(
            'journal_invalid_json',
            false,
            200
        )
    );
});

await test('Malformed mutation response has uncertain outcome', async () => {
    const f = fixture(() => new Response('{invalid', {
        headers: {
            'Content-Type': 'application/json'
        }
    }));

    await assert.rejects(
        () => f.client.request('api/v1/submissions', {
            method: 'POST'
        }),
        expectedError(
            'journal_invalid_json',
            true,
            200
        )
    );
});

for (const value of [null, true, 123, 'invalid']) {
    await test('Non-object JSON rejected', async () => {
        const f = fixture(() => response(value));

        await assert.rejects(
            () => f.client.request('api/v1/issues'),
            expectedError(
                'journal_invalid_response',
                false,
                200
            )
        );
    });
}

await test('JSON array accepted', async () => {
    const f = fixture(() => response([{ id: 1 }]));

    assert.deepEqual(
        (await f.client.request('api/v1/issues')).data,
        [{ id: 1 }]
    );
});

await test('Empty response rejected', async () => {
    const f = fixture(() => new Response(null, {
        headers: {
            'Content-Type': 'application/json'
        }
    }));

    await assert.rejects(
        () => f.client.request('api/v1/issues'),
        expectedError(
            'journal_empty_response',
            false,
            200
        )
    );
});

await test('Oversized declared response rejected', async () => {
    const f = fixture(() => new Response('{}', {
        headers: {
            'Content-Type': 'application/json',
            'Content-Length': '2048'
        }
    }), {
        maxResponseBytes: 1024
    });

    await assert.rejects(
        () => f.client.request('api/v1/issues'),
        expectedError(
            'journal_response_too_large',
            false,
            200
        )
    );
});

await test('Oversized streamed response rejected', async () => {
    const f = fixture(() => response({
        data: 'x'.repeat(2048)
    }), {
        maxResponseBytes: 1024
    });

    await assert.rejects(
        () => f.client.request('api/v1/issues'),
        expectedError(
            'journal_response_too_large',
            false,
            200
        )
    );
});

await test('Response stream failure rejected', async () => {
    const f = fixture(() => new Response(
        new ReadableStream({
            start(controller) {
                controller.error(new Error(token));
            }
        }),
        {
            headers: {
                'Content-Type': 'application/json'
            }
        }
    ));

    await assert.rejects(
        () => f.client.request('api/v1/issues'),
        expectedError(
            'journal_response_read_failure',
            false,
            200
        )
    );
});

console.log(
    'ALL ' + passed +
    ' JOURNAL HTTP TRANSPORT TESTS PASSED'
);
