// Verify that opening a sparse API output selection in the real GUI preserves its meaning.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pageFor } from './bet_crate_helpers.mjs';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || undefined });
try {
    const workflowId = 'sparse-outputs';
    const page = await pageFor(browser, workflowId);
    const call = async (n, args) => {
        const result = await page.evaluate(([n, a]) => window.niBuild.call('nibuild_' + n, a), [n, args]);
        assert.ok(!result.error, JSON.stringify(result.error));
        return result;
    };
    const { workflow } = await call('get_workflow', { workflowId });
    const at = {
        workflowId,
        revision: (
            await call('apply_edits', {
                workflowId,
                baseRevision: workflow.revision,
                requestId: 'select-one',
                operations: [
                    {
                        op: 'put_node',
                        node: {
                            id: 'extract',
                            kind: 'tool',
                            toolId: 'bet',
                            parameters: { frac: 0.5, output: 'brain' },
                        },
                    },
                    { op: 'select_outputs', outputs: [{ nodeId: 'extract', port: 'brain_extraction' }] },
                ],
            })
        ).revision,
    };
    const before = await call('compile_workflow', at);
    assert.deepEqual(Object.keys(before.cwl.outputs), ['brain_extraction']);
    const sink = page.locator('.react-flow__node').filter({ has: page.getByText('Output', { exact: true }) });
    // React Flow fits a newly projected graph after measuring its nodes. Moving the
    // pointer back to the node retries a hover that the layout displaced.
    for (let attempt = 0; attempt < 4; attempt++) {
        await sink.hover();
        try {
            await sink.getByRole('button', { name: 'Config (1)' }).click({ timeout: 2000 });
            break;
        } catch (e) {
            if (attempt === 3) throw e;
        }
    }
    const modal = page.getByRole('dialog').filter({ hasText: 'Configure Workflow Outputs' });
    await modal.waitFor();
    assert.equal(await modal.locator('.output-config-item.selected').count(), 1);
    assert.equal(await modal.locator('.output-config-item.selected .io-name').innerText(), 'brain_extraction');
    await modal.getByRole('button', { name: /Save|Apply/ }).click();
    const end = await call('get_workflow', { workflowId });
    const compiled = await call('compile_workflow', { workflowId, revision: end.workflow.revision });
    assert.deepEqual(compiled.cwl, before.cwl);
    assert.equal(compiled.jobTemplate, before.jobTemplate);
    // Saving zero selections is intentionally different from reverting to terminal defaults.
    await modal.waitFor({ state: 'hidden' });
    await sink.hover();
    await sink.getByRole('button', { name: 'Config (1)' }).click();
    await modal.getByRole('button', { name: 'Select None' }).click();
    await modal.getByRole('button', { name: 'Save (0)' }).click();
    await modal.waitFor({ state: 'hidden' });
    await page.waitForFunction(async (workflowId) => {
        const h = await window.niBuild.call('nibuild_get_workflow', { workflowId });
        return h.graph?.nodes.some(
            (n) => n.kind === 'output' && n.selectedOutputs && !Object.values(n.selectedOutputs).some(Boolean),
        );
    }, workflowId);
    const empty = await call('get_workflow', { workflowId });
    assert.deepEqual(
        (await call('compile_workflow', { workflowId, revision: empty.workflow.revision })).cwl.outputs,
        {},
    );
    assert.deepEqual((await call('compile_workflow', at)).cwl, before.cwl);
    console.log('PASS: GUI output editor opened and saved exactly the one BET output selected by the API.');
} finally {
    await browser.close();
}
