// Use a real relay, real consent UI and two niBuild tabs sharing one browser profile.
// The OAuth client receives a loopback callback. Only one committed bridge reply is deliberately dropped.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { browser, closeTestBrowser } from '../radial_tests/browser.mjs';
import { holdWrites } from './holdWrites.mjs';

const url = process.env.NIBUILD_URL || 'http://127.0.0.1:5173/niBuild/';
const relay = process.env.NIBUILD_TEST_RELAY || 'http://127.0.0.1:7345';
const alpha = 'fault-alpha',
    beta = 'fault-beta';
const callbackServer = createServer((_, res) => res.end('Authorization received.'));
callbackServer.listen(0, '127.0.0.1');
await once(callbackServer, 'listening');
const callback = 'http://127.0.0.1:' + callbackServer.address().port + '/callback';
const context = await browser.newContext({ viewport: { width: 1460, height: 960 } });
context.setDefaultTimeout(15000);
const http = context.request;
let message = 0;

async function tab(workflowId) {
    const page = await context.newPage();
    await page.addInitScript(
        ([a, b]) => {
            if (localStorage.getItem('workspaces')) return;
            localStorage.setItem(
                'workspaces',
                JSON.stringify([a, b].map((id) => ({ id, name: id, nodes: [], edges: [] }))),
            );
            localStorage.setItem('activeTabKey', JSON.stringify('ws-' + a));
        },
        [alpha, beta],
    );
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await select(page, workflowId);
    return page;
}
async function select(page, id) {
    await page.locator('.ide-tab-label').filter({ hasText: id }).click();
    await page.waitForFunction(() => typeof window.niBuild?.call === 'function');
}
async function authorize(page) {
    await page.getByRole('button', { name: 'Pair agent', exact: true }).click();
    await page.getByRole('button', { name: 'Generate pairing code' }).click();
    const registration = await http.post(relay + '/oauth/register', {
        data: { client_name: 'Revision recovery test', redirect_uris: [callback], token_endpoint_auth_method: 'none' },
    });
    assert.equal(registration.status(), 201);
    const { client_id } = await registration.json();
    const verifier = randomBytes(32).toString('base64url'),
        state = randomBytes(16).toString('hex');
    const params = new URLSearchParams({
        response_type: 'code',
        client_id,
        redirect_uri: callback,
        scope: 'nibuild.author',
        resource: relay + '/mcp',
        state,
        code_challenge_method: 'S256',
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    });
    const consent = await context.newPage();
    try {
        await consent.goto(relay + '/oauth/authorize?' + params);
        await consent.getByLabel('niBuild pairing code').fill(await page.getByTestId('pairing-code').innerText());
        await Promise.all([
            consent.getByRole('button', { name: 'Request access' }).click(),
            page.getByRole('button', { name: 'Allow access' }).click(),
        ]);
        await consent.waitForURL((url) => url.origin + url.pathname === callback);
        const redirect = new URL(consent.url());
        assert.equal(redirect.searchParams.get('state'), state);
        const token = await http.post(relay + '/oauth/token', {
            form: {
                grant_type: 'authorization_code',
                client_id,
                redirect_uri: callback,
                resource: relay + '/mcp',
                code_verifier: verifier,
                code: redirect.searchParams.get('code'),
            },
        });
        assert.equal(token.status(), 200);
        return (await token.json()).access_token;
    } finally {
        await consent.close();
    }
}
function raw(token, name, args = {}) {
    return http.post(relay + '/mcp', {
        headers: { Authorization: 'Bearer ' + token, 'MCP-Protocol-Version': '2025-06-18' },
        data: {
            jsonrpc: '2.0',
            id: ++message,
            method: 'tools/call',
            params: { name: 'nibuild_' + name, arguments: args },
        },
        timeout: 50000,
    });
}
async function call(token, name, args = {}) {
    const response = await raw(token, name, args);
    assert.equal(response.status(), 200);
    const { result } = await response.json();
    assert.ok(result?.structuredContent);
    assert.equal(result.isError, Boolean(result.structuredContent.error));
    return result.structuredContent;
}
const get = (token, workflowId, revision) => call(token, 'get_workflow', { workflowId, ...(revision && { revision }) });
const mutate = (token, workflowId, baseRevision, requestId, operations) =>
    call(token, 'apply_edits', { workflowId, baseRevision, requestId, operations });

function observeNextWrite() {
    window.recoveryWriteQueued = false;
    const original = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (...args) {
        const tx = original.apply(this, args);
        if (
            this.name === 'niBuild-authoring-v1' &&
            tx.mode === 'readwrite' &&
            tx.objectStoreNames.contains('receipts')
        ) {
            window.recoveryWriteQueued = true;
            IDBDatabase.prototype.transaction = original;
        }
        return tx;
    };
}

try {
    await context.route(/https:\/\/fonts\./, (r) => r.abort());
    const a = await tab(alpha),
        b = await tab(beta);
    console.log('Opened both real canvases in one browser profile.');
    const original = await authorize(a),
        other = await authorize(b);
    console.log('Confirmed two independent workspace grants.');
    assert.deepEqual(
        (await call(original, 'list_workflows')).items.map((w) => w.workflowId),
        [alpha],
    );
    assert.deepEqual(
        (await call(other, 'list_workflows')).items.map((w) => w.workflowId),
        [beta],
    );
    const initial = await get(original, alpha);
    assert.equal(initial.workflow.revision, 1);
    assert.equal(
        (await mutate(other, beta, 1, 'beta-note', [{ op: 'set_metadata', notes: 'Only in beta' }])).revision,
        2,
    );

    const prefix = [
        { op: 'set_metadata', notes: 'Notes from the batch' },
        { op: 'put_node', node: { id: 'data', kind: 'input' } },
        { op: 'put_node', node: { id: 'brain', kind: 'tool', toolId: 'bet', parameters: { frac: 0.44 } } },
    ];
    const connect = (port) => ({
        op: 'connect',
        source: { nodeId: 'data', port: 'data' },
        target: { nodeId: 'brain', port },
    });
    const requestId = 'recovery-edit';
    const invalid = await mutate(original, alpha, 1, requestId, [...prefix, connect('no_such_input')]);
    assert.equal(invalid.error.code, 'INVALID_GRAPH');
    assert.ok(
        invalid.error.issues.some(
            (issue) =>
                issue.code === 'UNKNOWN_PORT' &&
                issue.operationIndex === 3 &&
                issue.nodeId === 'brain' &&
                issue.port === 'no_such_input' &&
                issue.severity === 'error',
        ),
    );
    assert.deepEqual(await get(original, alpha), initial);
    assert.equal((await get(original, alpha, 2)).error.code, 'REVISION_NOT_FOUND');
    assert.equal(await a.locator('.react-flow__node').count(), 0);
    console.log('The invalid batch left its revision and canvas unchanged.');

    // Hide a committed result from the relay itself. The MCP client cannot learn the outcome.
    // Reusing the rejected batch's ID also proves a failed batch wrote no request receipt.
    const lost = Promise.withResolvers();
    const path = relay + '/bridge/result';
    const drop = async (route) => {
        const payload = route.request().postDataJSON()?.payload;
        if (!payload || payload.workflowId !== alpha || payload.revision !== 2) return route.continue();
        await route.abort('connectionreset');
        lost.resolve(payload);
    };
    await a.route(path, drop);
    const valid = [...prefix, connect('input')];
    const pending = mutate(original, alpha, 1, requestId, valid);
    const hidden = await Promise.race([
        lost.promise,
        pending.then(() => {
            throw Error('The client received a reply before fault injection.');
        }),
    ]);
    await a.unroute(path, drop);
    await a.locator('.react-flow__node[data-id="brain"]').waitFor();
    await a.getByRole('button', { name: 'Disconnect', exact: true }).click();
    assert.equal((await pending).error.code, 'SERVICE_UNAVAILABLE');
    assert.equal((await raw(original, 'get_workflow', { workflowId: alpha, revision: 1 })).status(), 401);
    await a.reload({ waitUntil: 'domcontentloaded' });
    await select(a, alpha);
    const renewed = await authorize(a);
    const recovered = await get(renewed, alpha);
    assert.deepEqual(recovered.workflow, hidden);
    assert.equal(recovered.graph.nodes.length, 2);
    assert.equal(recovered.graph.edges.length, 1);
    assert.equal(
        (
            await mutate(renewed, alpha, 2, 'later', [
                { op: 'set_parameters', nodeId: 'brain', values: { frac: 0.66 }, unset: [] },
            ])
        ).revision,
        3,
    );
    const latest = await get(renewed, alpha);
    assert.equal(latest.graph.nodes.find((n) => n.id === 'brain').parameters.frac, 0.66);
    // A fresh OAuth grant for the same workspace replays the original receipt, even after head advances.
    assert.deepEqual(await mutate(renewed, alpha, 1, requestId, valid), hidden);
    assert.equal((await mutate(renewed, alpha, 1, requestId, prefix)).error.code, 'REQUEST_ID_REUSED');
    const stale = await mutate(renewed, alpha, 1, 'different-id', valid);
    assert.equal(stale.error.code, 'REVISION_CONFLICT');
    assert.equal(stale.error.currentRevision, 3);
    assert.deepEqual(await get(renewed, alpha), latest);
    assert.deepEqual((await get(renewed, alpha, 2)).graph, recovered.graph);
    assert.equal((await get(renewed, alpha, 4)).error.code, 'REVISION_NOT_FOUND');

    // Both IDs and revisions exist in the same IndexedDB database, with a live grant for each.
    for (const [token, id] of [
        [renewed, beta],
        [other, alpha],
    ]) {
        for (const revision of [undefined, 1, 2])
            assert.equal((await get(token, id, revision)).error.code, 'FORBIDDEN');
        assert.equal((await call(token, 'compile_workflow', { workflowId: id, revision: 1 })).error.code, 'FORBIDDEN');
        assert.equal((await mutate(token, id, 2, 'outside-grant', prefix)).error.code, 'FORBIDDEN');
    }
    assert.deepEqual(await get(renewed, alpha), latest);
    assert.equal((await get(other, beta)).workflow.revision, 2);

    // Hold a real write lock in B. The read-only observer in A indicates exactly when A has
    // opened its write transaction, before any of its IndexedDB requests can complete.
    await b.evaluate(holdWrites);
    await a.evaluate(observeNextWrite);
    const interrupted = mutate(renewed, alpha, 3, 'interrupted', [{ op: 'set_metadata', notes: 'Must never commit' }]);
    try {
        await a.waitForFunction(() => window.recoveryWriteQueued === true);
        await a.close();
    } finally {
        await b.evaluate(() => window.releaseRevisionTestLock());
    }
    assert.equal((await interrupted).error.code, 'SERVICE_UNAVAILABLE');
    const reopened = await tab(alpha),
        replacement = await authorize(reopened);
    assert.deepEqual(await get(replacement, alpha), latest);
    assert.equal((await get(replacement, alpha, 4)).error.code, 'REVISION_NOT_FOUND');
    // A changed intentional retry can only succeed if the interrupted attempt wrote no receipt.
    assert.equal(
        (await mutate(replacement, alpha, 3, 'interrupted', [{ op: 'set_metadata', notes: 'Explicit retry' }]))
            .revision,
        4,
    );
    assert.equal((await get(replacement, alpha)).workflow.notes, 'Explicit retry');
    console.log(
        'PASS located invalid batch, lost reply after commit and durable replay, stale/reused IDs, cross-grant denial of live and historical workflows, and tab-close rollback before commit.',
    );
    // Reuse the same OAuth access token through an explicit canvas handoff.
    // A replayed create, a separate local create and a denied suggestion cannot retarget it.
    const create = (workflowId, name) => ({ workflowId, name, catalogVersion: initial.workflow.catalogVersion });
    const local = (tool, args) =>
        reopened.evaluate(([tool, args]) => window.niBuild.call('nibuild_' + tool, args), [tool, args]);
    const originalHead = await get(replacement, alpha);
    const localDef = await local('create_workflow', {
        ...create('handoff-shared', 'Shared definition'),
        kind: 'custom-node',
    });
    assert.equal(localDef.revision, 1);
    assert.equal(await reopened.getByRole('button', { name: 'Switch agent to Shared definition' }).count(), 0);
    await reopened.getByRole('button', { name: 'Hide agent access' }).click();
    await reopened.getByRole('button', { name: 'Agent connected' }).click();
    await reopened.getByText('Share additional inputs', { exact: true }).click();
    await reopened.getByRole('checkbox', { name: 'Shared definition' }).click();
    await reopened.getByRole('checkbox', { name: 'Shared definition', checked: true }).waitFor();
    assert.deepEqual(
        (await call(replacement, 'list_custom_nodes')).items.map((w) => w.workflowId),
        [localDef.workflowId],
    );
    const declined = create('handoff-declined', 'Declined workspace');
    await call(replacement, 'create_workflow', declined);
    await reopened.getByRole('button', { name: 'Stay here' }).click();
    assert.equal((await call(replacement, 'create_workflow', declined)).revision, 1);
    assert.equal(await reopened.getByRole('button', { name: 'Switch agent to Declined workspace' }).count(), 0);
    const next = create('handoff-new', 'New handoff workspace');
    assert.equal((await call(replacement, 'create_workflow', next)).revision, 1);
    assert.equal((await get(replacement, next.workflowId)).error.code, 'FORBIDDEN');
    assert.deepEqual(
        (await call(replacement, 'list_workflows')).items.map((w) => w.workflowId),
        [alpha],
    );
    await b.evaluate(holdWrites);
    await reopened.evaluate(observeNextWrite);
    const blocked = mutate(replacement, alpha, originalHead.workflow.revision, 'blocked-during-handoff', [
        { op: 'set_metadata', notes: 'Must not appear on either canvas' },
    ]);
    try {
        await reopened.waitForFunction(() => window.recoveryWriteQueued === true);
        await reopened.getByRole('button', { name: 'Switch agent to New handoff workspace', exact: true }).click();
        await reopened.getByText('Agent access moved to this workspace.', { exact: false }).waitFor();
    } finally {
        await b.evaluate(() => window.releaseRevisionTestLock());
    }
    assert.equal((await blocked).error.code, 'SERVICE_UNAVAILABLE');
    assert.deepEqual((await call(replacement, 'list_custom_nodes')).items, []);
    assert.deepEqual(
        (await call(replacement, 'list_workflows')).items.map((w) => w.workflowId),
        [next.workflowId],
    );
    assert.equal((await get(replacement, alpha, 1)).error.code, 'FORBIDDEN');
    assert.equal((await get(replacement, next.workflowId)).workflow.notes, '');
    assert.deepEqual(await local('get_workflow', { workflowId: alpha }), originalHead);
    const revoke = reopened.waitForResponse(
        (r) => r.request().method() === 'DELETE' && new URL(r.url()).pathname === '/bridge/pair',
    );
    await select(reopened, alpha);
    await revoke;
    assert.equal((await raw(replacement, 'list_workflows')).status(), 401);
    console.log(
        'PASS same OAuth grant moved only by researcher click, old scope and shared inputs cleared, waiting write rolled back and manual return revoked the token.',
    );
} finally {
    callbackServer.closeAllConnections();
    await new Promise((resolve) => callbackServer.close(resolve));
    await closeTestBrowser();
}
