import assert from 'node:assert/strict';
import { browser, closeTestBrowser } from '../radial_tests/browser.mjs';
import { holdWrites } from './holdWrites.mjs';

const id = 'paired-canvas';
const ctx = await browser.newContext({ viewport: { width: 1480, height: 960 } });
await ctx.route(/https:\/\/fonts\./, (route) => route.abort());
const page = await ctx.newPage();
page.setDefaultTimeout(12000);
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
await page.addInitScript((id) => {
    if (localStorage.getItem('workspaces')) return;
    localStorage.setItem('workspaces', JSON.stringify([{ id, name: 'Paired canvas', nodes: [], edges: [] }]));
    localStorage.setItem('activeTabKey', JSON.stringify('ws-' + id));
    localStorage.setItem(
        'customWorkflows',
        JSON.stringify([
            {
                id: 'saved-custom',
                name: 'Shared extraction',
                kind: 'custom-node',
                nodes: [{ id: 'step', label: 'bet', parameters: {} }],
                edges: [],
            },
        ]),
    );
}, id);
const call = (name, args = {}) => page.evaluate(([name, args]) => window.niBuild.call(name, args), [name, args]);
try {
    await page.goto(process.env.NIBUILD_URL || 'http://127.0.0.1:5173/niBuild/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.niBuild));
    const initial = await call('nibuild_get_workflow', { workflowId: id });
    assert.equal(initial.workflow.revision, 1);
    const apply = {
        workflowId: id,
        baseRevision: 1,
        requestId: 'agent-bet',
        operations: [
            { op: 'put_node', node: { id: 'extract', kind: 'tool', toolId: 'bet', parameters: { output: 'brain' } } },
        ],
    };
    assert.equal((await call('nibuild_apply_edits', apply)).revision, 2);
    await page.locator('.react-flow__node[data-id="extract"] .radial-node-content').dblclick();
    const editor = page.locator('.pe-editor');
    await editor.getByRole('button', { name: /^›Optional|Optional.*11/ }).click();
    await editor.getByRole('textbox', { name: 'frac', exact: true }).fill('0.42');
    await editor.getByRole('button', { name: 'Save to workflow', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.pe-footer')?.textContent.includes('Saved to workflow'));
    const changed = await call('nibuild_get_workflow', { workflowId: id });
    assert.equal(changed.graph.nodes.find((n) => n.id === 'extract').parameters.frac, 0.42);
    assert.equal(changed.workflow.revision, 3);
    const stale = await call('nibuild_apply_edits', { ...apply, baseRevision: 2, requestId: 'stale' });
    assert.equal(stale.error.code, 'REVISION_CONFLICT');
    assert.equal(stale.error.currentRevision, 3);
    assert.equal((await call('nibuild_apply_edits', apply)).revision, 2);
    const definitions = await call('nibuild_list_workflows', { kind: 'custom-node' });
    assert.ok(definitions.items.some((s) => s.workflowId === 'saved-custom'));
    const create = {
        workflowId: 'background',
        name: 'Background workflow',
        catalogVersion: initial.workflow.catalogVersion,
    };
    assert.equal((await call('nibuild_create_workflow', create)).revision, 1);
    assert.ok(await page.locator('.react-flow__node[data-id="extract"]').isVisible());
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.niBuild));
    const restored = await call('nibuild_get_workflow', { workflowId: id });
    assert.equal(restored.workflow.revision, 3);
    assert.equal(restored.graph.nodes[0].parameters.frac, 0.42);

    const peer = await ctx.newPage();
    await peer.goto(page.url(), { waitUntil: 'domcontentloaded' });
    await peer.waitForFunction(() => Boolean(window.niBuild));
    const peerHead = await peer.evaluate(
        (workflowId) => window.niBuild.call('nibuild_get_workflow', { workflowId }),
        id,
    );
    assert.equal(peerHead.workflow.revision, 3);
    await page.locator('.react-flow__node[data-id="extract"] .radial-node-content').dblclick();
    const frac = editor.getByRole('textbox', { name: 'frac', exact: true });
    if (!(await frac.isVisible())) await editor.getByRole('button', { name: /^›Optional|Optional.*11/ }).click();
    await frac.fill('0.54');
    await peer.evaluate(holdWrites);
    await peer.evaluate((workflowId) => {
        window.racingEdit = window.niBuild.call('nibuild_apply_edits', {
            workflowId,
            baseRevision: 3,
            requestId: 'simultaneous',
            operations: [{ op: 'set_parameters', nodeId: 'extract', values: { frac: 0.66 }, unset: [] }],
        });
    }, id);
    await editor.getByRole('button', { name: 'Save to workflow', exact: true }).click();
    await peer.evaluate(() => window.releaseRevisionTestLock());
    const winningAgent = await peer.evaluate(() => window.racingEdit);
    assert.equal(winningAgent.revision, 4);
    await editor.getByRole('alert').filter({ hasText: 'The workflow changed' }).waitFor();
    assert.equal(await frac.inputValue(), '0.54');
    await page.waitForFunction(async (workflowId) => {
        const latest = await window.niBuild.call('nibuild_get_workflow', { workflowId });
        return latest.workflow?.revision === 4 && latest.graph.nodes[0].parameters.frac === 0.66;
    }, id);
    assert.equal(
        (await call('nibuild_get_workflow', { workflowId: id, revision: 5 })).error.code,
        'REVISION_NOT_FOUND',
    );
    assert.deepEqual(errors, []);
    console.log(
        'PASS offline canvas authoring, GUI parameter save, concurrent GUI/API writes on two tabs, stale edit, replay, background creation, library import and reload',
    );
} finally {
    await closeTestBrowser();
}
