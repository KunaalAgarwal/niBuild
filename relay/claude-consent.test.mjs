// Optional native Claude Code OAuth integration against a running local GUI and relay.
// No provider model calls, MCP headers or pre-provisioned client credentials.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import test from 'node:test';

const local = (url) => ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname);
test(
    'Claude Code completes native OAuth from the pairing UI',
    { skip: !process.env.NIBUILD_CLAUDE_CONSENT, timeout: 60000 },
    async (t) => {
        const gui = process.env.NIBUILD_URL || 'http://127.0.0.1:5173/niBuild/';
        const relay = process.env.NIBUILD_TEST_RELAY || 'http://127.0.0.1:7345';
        assert.ok(local(gui) && local(relay), 'Use a loopback test instance.');
        const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
        const home = await mkdtemp(join(tmpdir(), 'nibuild-claude-consent-'));
        let browser, child, exited;
        t.after(async () => {
            try {
                if (child) {
                    child.stdin.end();
                    child.kill();
                    await exited;
                }
                await browser?.close();
            } finally {
                await rm(home, { recursive: true, force: true, maxRetries: 3 });
            }
        });
        const config = join(home, 'mcp.json');
        await writeFile(config, JSON.stringify({ mcpServers: { nibuild: { type: 'http', url: relay + '/mcp' } } }));
        // On macOS Claude uses the security CLI. Its normal file fallback here can only access the temporary test home.
        const bin = join(home, 'bin');
        await mkdir(bin);
        await writeFile(join(bin, 'security'), '#!/bin/sh\nexit 44\n');
        await chmod(join(bin, 'security'), 0o700);
        browser = await chromium.launch({
            executablePath: process.env.CHROME_BIN || process.env.CHROME_EXECUTABLE || undefined,
        });
        const context = await browser.newContext({ viewport: { width: 1450, height: 960 } });
        await context.route('**/*', (route) => (local(route.request().url()) ? route.continue() : route.abort()));
        const page = await context.newPage();
        page.setDefaultTimeout(10000);
        await page.goto(gui, { waitUntil: 'domcontentloaded' });
        await page.getByTitle('New workspace', { exact: true }).click();
        await page.getByRole('button', { name: 'Pair agent', exact: true }).click();
        await page.getByRole('button', { name: 'Generate pairing code' }).click();
        const pairingCode = await page.getByTestId('pairing-code').innerText();
        child = spawn(
            process.env.MCP_TEST_CLAUDE || 'claude',
            [
                '--bare',
                '-p',
                '--strict-mcp-config',
                '--mcp-config',
                config,
                '--no-session-persistence',
                '--setting-sources',
                '',
                '--tools',
                '',
                '--input-format',
                'stream-json',
                '--output-format',
                'stream-json',
                '--verbose',
            ],
            {
                cwd: home,
                env: {
                    PATH: bin + ':' + process.env.PATH,
                    HOME: home,
                    CLAUDE_CONFIG_DIR: home,
                    TMPDIR: process.env.TMPDIR || tmpdir(),
                    ANTHROPIC_BASE_URL: 'http://127.0.0.1:1',
                    ANTHROPIC_API_KEY: 'local-test-only',
                    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
                    DISABLE_AUTOUPDATER: '1',
                    HTTP_PROXY: 'http://127.0.0.1:1',
                    HTTPS_PROXY: 'http://127.0.0.1:1',
                    NO_PROXY: '127.0.0.1,localhost',
                },
                stdio: ['pipe', 'pipe', 'pipe'],
            },
        );
        exited = new Promise((resolve) => child.once('close', resolve));
        const pending = new Map();
        let n = 0;
        function request(subtype, args = {}) {
            const id = String(++n);
            return new Promise((resolve, reject) => {
                const timeout = setTimeout(() => reject(new Error('Timed out on Claude ' + subtype)), 15000);
                pending.set(id, (response) => {
                    clearTimeout(timeout);
                    if (response.subtype !== 'success')
                        reject(
                            new Error(
                                'Claude ' + subtype + ': ' + String(response.error).replace(/https?:\/\/\S+/g, '[URL]'),
                            ),
                        );
                    else resolve(response.response);
                });
                child.stdin.write(
                    JSON.stringify({ type: 'control_request', request_id: id, request: { subtype, ...args } }) + '\n',
                );
            });
        }
        child.stderr.resume();
        createInterface({ input: child.stdout }).on('line', (line) => {
            let msg;
            try {
                msg = JSON.parse(line);
            } catch {
                return;
            }
            if (msg.type === 'control_response') {
                pending.get(msg.response.request_id)?.(msg.response);
                pending.delete(msg.response.request_id);
            }
        });
        await request('initialize');
        const login = await request('mcp_authenticate', { serverName: 'nibuild' });
        assert.equal(login.callbackExpected, true);
        const authUrl = new URL(login.authUrl);
        assert.equal(authUrl.origin, relay);
        assert.equal(authUrl.pathname, '/oauth/authorize');
        assert.equal(authUrl.searchParams.get('code_challenge_method'), 'S256');
        const callback = new URL(authUrl.searchParams.get('redirect_uri'));
        assert.ok(local(callback));
        const consent = await context.newPage();
        consent.setDefaultTimeout(10000);
        await consent.goto(authUrl.href);
        await consent.getByLabel('niBuild pairing code').fill(pairingCode);
        const [response] = await Promise.all([
            consent.waitForResponse((r) => {
                const u = new URL(r.url());
                return u.origin === callback.origin && u.pathname === callback.pathname;
            }),
            consent.getByRole('button', { name: 'Request access' }).click({ noWaitAfter: true }),
            page.getByRole('button', { name: 'Allow access' }).click(),
        ]);
        assert.ok(response.status() >= 200 && response.status() < 400, 'Claude callback accepted');
        let server;
        for (let i = 0; i < 30 && server?.status !== 'connected'; i++) {
            await sleep(200);
            server = (await request('mcp_status')).mcpServers.find((s) => s.name === 'nibuild');
        }
        assert.equal(server?.status, 'connected');
        assert.ok(server.tools.some((tool) => tool.name === 'nibuild_get_workflow'));
        t.diagnostic(
            'Claude registered its client, returned an S256 authorization URL, accepted its loopback callback and discovered ' +
                server.tools.length +
                ' tools.',
        );
    },
);
