// Start niBuild with npm run dev. Requires Playwright, Chromium and cwltool on PATH.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

import { createHash } from 'node:crypto';
import { pageFor, checkCrate, download, guiBetCrate } from './bet_crate_helpers.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || undefined });
const temporary = await mkdtemp(path.join(tmpdir(), 'nibuild-authoring-crates-'));
const errors = [];
async function call(page, name, args) {
    const v = await page.evaluate(([name, args]) => window.niBuild.call(name, args), ['nibuild_' + name, args]);
    assert.ok(!v?.error, JSON.stringify(v?.error));
    return v;
}
try {
    const gui = await pageFor(browser, 'gui', errors);
    const guiZip = await guiBetCrate(gui, 0.5, { selectBrain: true });
    const expected = await checkCrate(guiZip, temporary, 'gui');
    assert.equal(expected.job.output, 'brain');
    assert.equal(expected.job.frac, 0.5);
    assert.deepEqual(Object.keys(expected.cwl.outputs), ['brain_extraction']);
    assert.equal(expected.cwl.outputs.brain_extraction.outputSource, 'bet/brain_extraction');
    const api = await pageFor(browser, 'api-empty', errors);
    const listing = await call(api, 'list_tools', { query: 'bet' });
    const { workflowId, revision } = await call(api, 'create_workflow', {
        workflowId: 'api-bet',
        name: 'BET parity',
        catalogVersion: listing.catalogVersion,
    });
    const head = await call(api, 'apply_edits', {
        workflowId,
        baseRevision: revision,
        requestId: 'configure-bet',
        operations: [
            { op: 'put_node', node: { id: 'input', kind: 'input', label: 'T1' } },
            {
                op: 'put_node',
                node: { id: 'extract', kind: 'tool', toolId: 'bet', parameters: { output: 'brain', frac: 0.5 } },
            },
            { op: 'connect', source: { nodeId: 'input', port: 'data' }, target: { nodeId: 'extract', port: 'input' } },
            { op: 'select_outputs', outputs: [{ nodeId: 'extract', port: 'brain_extraction' }] },
        ],
    });
    const at = { workflowId, revision: head.revision };
    const validation = await call(api, 'validate_workflow', at);
    assert.equal(validation.valid, true);
    assert.deepEqual(validation.runtimeInputs, ['input']);
    const compiled = await call(api, 'compile_workflow', at);
    assert.deepEqual(compiled.cwl, expected.cwl);
    const receipt = await call(api, 'export_crate', at);
    const apiBytes = await download(api, () => api.getByRole('link', { name: /^Download .*\.zip/ }).click());
    assert.equal(receipt.sha256, createHash('sha256').update(apiBytes).digest('hex'));
    assert.deepEqual(await checkCrate(apiBytes, temporary, 'api'), expected);
    assert.deepEqual(errors, []);
    console.log(
        'PASS: GUI and browser API authored BET independently, downloaded equivalent CWL and job templates, and both crates passed cwltool --validate with bundled wrappers.',
    );
} finally {
    await browser.close();
    await rm(temporary, { recursive: true, force: true });
}
