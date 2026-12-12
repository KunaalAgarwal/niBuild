// Verify that opening a sparse API output selection in the real GUI preserves its meaning.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pageFor, openOutputPanel } from './bet_crate_helpers.mjs';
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
    const panel = await openOutputPanel(page, sink);
    assert.equal(await panel.locator('.output-config-item.selected').count(), 1);
    assert.equal(await panel.locator('.output-config-item.selected .io-name').innerText(), 'brain_extraction');
    // Opening the panel saves nothing.
    assert.equal((await call('get_workflow', { workflowId })).workflow.revision, at.revision);
    // The workflow's Output node once it holds exactly these selected outputs.
    const saved = async (selected) => {
        await page.waitForFunction(
            async ([workflowId, selected]) => {
                const head = await window.niBuild.call('nibuild_get_workflow', { workflowId });
                const choices = head.graph?.nodes.find((n) => n.kind === 'output')?.selectedOutputs;
                const on = Object.keys(choices || {}).filter((key) => choices[key]);
                return choices != null && JSON.stringify(on.sort()) === JSON.stringify(selected);
            },
            [workflowId, selected],
        );
        return call('get_workflow', { workflowId });
    };
    // Each click is saved at once, as the panel's full list. Selecting a second
    // output and clearing it again must still mean the one output the API selected.
    const mask = panel.locator('.output-config-item').filter({ has: page.getByText('brain_mask', { exact: true }) });
    await mask.click();
    await saved(['extract/brain_extraction', 'extract/brain_mask']);
    await mask.click();
    const end = await saved(['extract/brain_extraction']);
    assert.ok(Object.keys(end.graph.nodes.find((n) => n.kind === 'output').selectedOutputs).length > 1);
    const compiled = await call('compile_workflow', { workflowId, revision: end.workflow.revision });
    assert.deepEqual(compiled.cwl, before.cwl);
    assert.equal(compiled.jobTemplate, before.jobTemplate);
    // Saving zero selections is intentionally different from reverting to terminal defaults.
    await panel.getByRole('button', { name: 'Select None' }).click();
    const empty = await saved([]);
    assert.deepEqual(
        (await call('compile_workflow', { workflowId, revision: empty.workflow.revision })).cwl.outputs,
        {},
    );
    assert.deepEqual((await call('compile_workflow', at)).cwl, before.cwl);
    console.log('PASS: The sidebar Output panel showed and saved exactly the one BET output selected by the API.');
} finally {
    await browser.close();
}
