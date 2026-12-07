import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';

const stage =
    (() => {
        const directory = process.env.AR_SECURITY_TEST_STAGE;
        if (!directory) {
            throw new Error(
                "AR_SECURITY_TEST_STAGE missing: run tests/run-backend-regressions.sh"
            );
        }
        return directory;
    })();

const script = fileURLToPath(
    new URL(
        './security-enforcement.mjs',
        import.meta.url
    )
);

for (const timezone of [
    'UTC',
    'America/Edmonton',
    'Asia/Tokyo'
]) {
    test(
        'Security enforcement under timezone ' + timezone,
        () => {
            for (const kind of ['clean', 'corrected']) {
                assert.ok(
                    existsSync(
                        stage +
                        '/clearance-' +
                        kind +
                        '-evidence.json'
                    ),
                    'Required security fixture missing'
                );
            }

            const result = spawnSync(
                process.execPath,
                [script, stage],
                {
                    encoding: 'utf8',
                    env: {
                        ...process.env,
                        TZ: timezone
                    },
                    timeout: 30000
                }
            );

            assert.equal(
                result.status,
                0,
                String(result.stdout) +
                    '\n' +
                    String(result.stderr)
            );

            assert.match(
                result.stdout,
                /SECURITY ENFORCEMENT REGRESSION PASSED/
            );

            console.log(result.stdout);
        }
    );
}
