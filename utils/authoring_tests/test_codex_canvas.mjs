// A real installed Codex app-server drives its MCP client. No model turn, API key,
// installed niBuild helper, or change to the researcher's CLI configuration is needed.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import YAML from 'js-yaml';
import { pageFor, checkCrate, download, guiBetCrate } from './bet_crate_helpers.mjs';
import { join } from 'node:path';
import { verifyMilestone2 } from './milestone2_bet.mjs';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = process.env.NIBUILD_URL || 'http://127.0.0.1:5173/niBuild/';
const relay = process.env.NIBUILD_TEST_RELAY || 'http://127.0.0.1:7345';
const home = await mkdtemp(join(tmpdir(), 'nibuild-codex-'));
let browser, proc, timeout;
const pending = new Map(),
    events = [];
let seq = 0;
function rpc(method, params) {
    const id = ++seq;
    return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
}
async function run() {
    browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || undefined });
    const context = await browser.newContext({ viewport: { width: 1450, height: 960 } });
    const page = await context.newPage();
    await context.route(/https:\/\/fonts\./, (r) => r.abort());
    page.setDefaultTimeout(18000);
    page.on('pageerror', (e) => console.error('Canvas error', e.message));
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    await page.getByTitle('New workspace', { exact: true }).click();
    await page.getByRole('button', { name: 'Pair agent', exact: true }).click();
    await page.getByRole('button', { name: 'Generate pairing code' }).click();
    const pairingCode = await page.getByTestId('pairing-code').innerText();
    const cx = join(home, 'codex');
    await mkdir(cx);
    await writeFile(
        join(cx, 'config.toml'),
        'mcp_oauth_credentials_store = "file"\n[mcp_servers.nibuild]\nurl = ' + JSON.stringify(relay + '/mcp') + '\n',
    );
    proc = spawn(process.env.CODEX_BIN || 'codex', ['app-server'], {
        cwd: home,
        env: {
            HOME: home,
            CODEX_HOME: cx,
            PATH: process.env.PATH,
            TMPDIR: process.env.TMPDIR || tmpdir(),
            BROWSER: 'true',
            RUST_LOG: 'error',
            CODEX_DISABLE_UPDATE_CHECK: '1',
        },
        stdio: ['pipe', 'pipe', 'pipe'],
    });
    // Do not record authentication URLs, tokens or workflow payloads.
    proc.stderr.resume();
    proc.on('exit', () => {
        for (const waiter of pending.values()) waiter.reject(new Error('Codex exited.'));
    });
    createInterface({ input: proc.stdout }).on('line', (line) => {
        let m;
        try {
            m = JSON.parse(line);
        } catch {
            return;
        }
        const p = pending.get(m.id);
        if (p) {
            pending.delete(m.id);
            m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
        } else if (m.method === 'mcpServer/oauthLogin/completed') events.push(m.params);
    });
    await rpc('initialize', {
        clientInfo: { name: 'nibuild-verification', version: '1.0.0' },
        capabilities: { experimentalApi: true },
    });
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'initialized' }) + '\n');
    console.log('Codex started. Requesting native OAuth login.');
    const login = await rpc('mcpServer/oauth/login', { name: 'nibuild', clientRegistration: 'dcr', timeoutSecs: 70 });
    const auth = await context.newPage();
    auth.on('response', async (r) => {
        if (new URL(r.url()).pathname === '/oauth/authorize' && r.status() >= 400)
            console.error('Consent response', r.status(), (await r.json()).error_description);
    });
    await auth.goto(login.authorizationUrl);
    await auth.getByLabel('niBuild pairing code').fill(pairingCode);
    await Promise.all([
        auth.getByRole('button', { name: 'Request access' }).click({ noWaitAfter: true }),
        page.getByRole('button', { name: 'Allow access' }).click(),
    ]);
    for (let i = 0; i < 150 && !events.length; i++) await sleep(200);
    assert.equal(events[0]?.success, true, 'Codex native OAuth did not complete');
    console.log('Codex OAuth callback completed. Opening an ephemeral Codex chat.');
    const threadId = (
        await rpc('thread/start', { cwd: home, ephemeral: true, approvalPolicy: 'never', sandbox: 'read-only' })
    ).thread.id;
    const status = await rpc('mcpServerStatus/list', { threadId, detail: 'toolsAndAuthOnly' });
    const server = status.data.find((item) => item.name === 'nibuild');
    assert.ok(server?.tools?.nibuild_apply_edits, 'Codex did not discover authoring tools');
    async function call(tool, args = {}) {
        const r = await rpc('mcpServer/tool/call', {
            threadId,
            server: 'nibuild',
            tool: 'nibuild_' + tool,
            arguments: args,
        });
        const value = r.structuredContent;
        assert.deepEqual(JSON.parse(r.content[0].text), value, tool + ' MCP text and structured payload disagree');
        assert.equal(Boolean(r.isError), Boolean(value.error), tool + ' MCP tool error flag');
        return value;
    }
    const list = await call('list_workflows');
    assert.equal(list.items?.length, 1, JSON.stringify(list.error));
    const workflowId = list.items[0].workflowId;
    const s = await call('get_workflow', { workflowId });
    const edit = {
        workflowId,
        baseRevision: s.workflow.revision,
        requestId: crypto.randomUUID(),
        operations: [
            { op: 'put_node', node: { id: 'input', kind: 'input', position: { x: 50, y: 90 } } },
            {
                op: 'put_node',
                node: {
                    id: 'codex-bet',
                    kind: 'tool',
                    toolId: 'bet',
                    parameters: { frac: 0.4, output: 'brain' },
                    position: { x: 330, y: 90 },
                },
            },
            {
                op: 'connect',
                source: { nodeId: 'input', port: 'data' },
                target: { nodeId: 'codex-bet', port: 'input' },
            },
        ],
    };
    const added = await call('apply_edits', edit);
    assert.ok(added.revision > s.workflow.revision, JSON.stringify(added.error));
    const bet = page.locator('.react-flow__node[data-id="codex-bet"] .radial-node-content');
    await bet.waitFor();
    console.log('Codex added BET to the visible canvas without reloading.');
    await page.getByRole('button', { name: 'Hide agent access' }).click();
    await bet.dblclick();
    const editor = page.locator('.pe-editor');
    const frac = editor.getByRole('textbox', { name: 'frac', exact: true });
    if (!(await frac.isVisible()))
        await editor
            .getByRole('button', { name: /Optional/ })
            .first()
            .click();
    await frac.fill('0.62');
    await editor.getByRole('button', { name: 'Save to workflow', exact: true }).click();
    let changed;
    for (let i = 0; i < 20; i++) {
        changed = await call('get_workflow', { workflowId });
        if (changed.graph?.nodes.find((n) => n.id === 'codex-bet')?.parameters?.frac === 0.62) break;
        await sleep(150);
    }
    assert.equal(changed.graph.nodes.find((n) => n.id === 'codex-bet').parameters.frac, 0.62);
    const stale = await call('apply_edits', { ...edit, requestId: crypto.randomUUID() });
    assert.equal(stale.error?.code, 'REVISION_CONFLICT');
    assert.equal(stale.error.currentRevision, changed.workflow.revision);
    assert.deepEqual(await call('apply_edits', edit), added);
    const compiled = await call('compile_workflow', { workflowId, revision: changed.workflow.revision });
    assert.ok(compiled.cwl.steps);
    const receipt = await call('export_crate', { workflowId, revision: changed.workflow.revision });
    assert.ok(receipt.sha256?.match(/^[a-f0-9]{64}$/), JSON.stringify(receipt.error));
    await page.getByRole('link', { name: /Download .*crate.zip/ }).waitFor();
    const bytes = await download(page, () => page.getByRole('link', { name: /Download .*crate.zip/ }).click());
    assert.equal(createHash('sha256').update(bytes).digest('hex'), receipt.sha256);
    const real = await checkCrate(bytes, home, 'mcp-crate');
    assert.deepEqual(real, { cwl: compiled.cwl, job: YAML.load(compiled.jobTemplate) });
    const gui = await pageFor(browser, 'independent-gui');
    const manual = await checkCrate(await guiBetCrate(gui, 0.62), home, 'gui-crate');
    assert.deepEqual(real, manual);
    console.log(
        'PASS parsed CWL, selected outputs and job inputs match an independent GUI-built BET. Both downloaded crates passed cwltool --validate with bundled wrappers.',
    );
    console.log(
        'PASS real Codex read GUI frac=0.62, rejected stale edit, replayed receipt, compiled and requested a browser download.',
    );
    if (process.env.NIBUILD_SMOKE_ONLY !== '1')
        await verifyMilestone2({ call, page, browser, home, original: changed });
}
try {
    await Promise.race([
        run(),
        new Promise((_, reject) => {
            timeout = setTimeout(() => reject(new Error('Test timed out.')), 180000);
        }),
    ]);
} finally {
    clearTimeout(timeout);
    proc?.kill();
    await browser?.close();
    await rm(home, { recursive: true, force: true, maxRetries: 3 });
}
