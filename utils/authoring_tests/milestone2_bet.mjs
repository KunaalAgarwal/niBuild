// Called after the original Codex smoke check. All authoring requests use its
// already-authenticated MCP session. Playwright represents the researcher.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import JSZip from 'jszip';
import YAML from 'js-yaml';
import { pageFor, checkCrate, download, guiBetCrate } from './bet_crate_helpers.mjs';

export async function verifyMilestone2({ call, page, browser, home, original }) {
    const name = 'T1 brain extraction',
        workflowId = crypto.randomUUID();
    const catalog = await call('list_tools', { query: 'BET' });
    const bet = catalog.items.find((t) => t.toolId === 'bet');
    assert.equal(bet.package, 'fsl');
    assert.ok(catalog.catalogVersion);
    const tool = await call('get_tool', { toolId: bet.toolId, catalogVersion: catalog.catalogVersion });
    const wrapper = YAML.load(await readFile(new URL('../../public/cwl/fsl/bet.cwl', import.meta.url), 'utf8'));
    // Compare CWL types independent of the command-line binding attached to a
    // record field. Compact CWL array syntax is equivalent to its object form.
    const portType = (type) =>
        JSON.parse(
            JSON.stringify(type, (k, v) =>
                k === 'inputBinding'
                    ? undefined
                    : typeof v === 'string' && v.endsWith('[]')
                      ? { type: 'array', items: v.slice(0, -2) }
                      : v,
            ),
        );
    for (const side of ['inputs', 'outputs']) {
        assert.deepEqual(Object.keys(tool[side]).sort(), Object.keys(wrapper[side]).sort());
        for (const [key, definition] of Object.entries(wrapper[side]))
            assert.deepEqual(tool[side][key].type, portType(definition.type), side + '.' + key);
    }
    assert.equal(tool.inputs.input.required, true);
    assert.equal(tool.inputs.output.required, true);
    assert.equal(tool.inputs.frac.required, false);
    assert.deepEqual(tool.inputs.frac.bounds, [0, 1]);
    assert.equal(tool.outputs.brain_mask.requires, 'mask');
    assert.equal(Object.hasOwn(tool.inputs.frac, 'default'), false); // no CWL default in BET's wrapper
    const withDefault = await call('get_tool', { toolId: 'randomise', catalogVersion: catalog.catalogVersion });
    assert.equal(withDefault.inputs.num_perm.default, 5000);
    console.log(
        'PASS list_tools and get_tool: stable bet ID, catalog version, exact wrapper ports/types, frac bounds, mask prerequisite and a typed catalog default.',
    );

    const created = await call('create_workflow', { workflowId, name, catalogVersion: catalog.catalogVersion });
    assert.equal(created.revision, 1, JSON.stringify(created.error));
    assert.equal(created.workflowId, workflowId);
    assert.equal(created.name, name);
    assert.deepEqual(
        (await call('list_workflows')).items.map((x) => x.workflowId),
        [original.workflow.workflowId],
    );
    assert.deepEqual(await call('get_workflow', { workflowId: original.workflow.workflowId }), original);
    assert.equal((await call('get_workflow', { workflowId })).error?.code, 'FORBIDDEN');
    await page.getByRole('button', { name: 'Switch agent to ' + name, exact: true }).click();
    // The very same Codex tool handle now receives the explicitly granted scope.
    const listing = await call('list_workflows');
    assert.deepEqual(
        listing.items.map((x) => [x.workflowId, x.name, x.revision]),
        [[workflowId, name, 1]],
    );
    assert.equal((await call('get_workflow', { workflowId: original.workflow.workflowId })).error?.code, 'FORBIDDEN');
    console.log(
        'PASS create_workflow and list_workflows: original canvas preserved, created revision 1 visible after browser confirmation on the existing connection.',
    );

    const empty = await call('validate_workflow', { workflowId, revision: 1 });
    assert.equal(empty.valid, false);
    assert.ok(empty.issues.some((i) => i.code === 'EMPTY_WORKFLOW'));
    const source = { nodeId: 't1', port: 'data' },
        target = { nodeId: 'extract', port: 'input' };
    const outputs = [{ nodeId: 'extract', port: 'brain_extraction' }];
    const operations = [
        { op: 'put_node', node: { id: 't1', kind: 'input', label: 'T1', position: { x: 50, y: 90 } } },
        { op: 'put_node', node: { id: 'extract', kind: 'tool', toolId: bet.toolId, position: { x: 300, y: 90 } } },
        { op: 'connect', source, target },
        { op: 'set_parameters', nodeId: 'extract', values: { output: 'brain', frac: 0.5 }, unset: [] },
        { op: 'select_outputs', outputs },
    ];
    const edit = { workflowId, baseRevision: 1, requestId: crypto.randomUUID(), operations };
    const saved = await call('apply_edits', edit);
    assert.equal(saved.revision, 2, JSON.stringify(saved.error));
    const at = { workflowId, revision: 2 };
    const graph = (await call('get_workflow', at)).graph;
    assert.deepEqual(graph.nodes.find((n) => n.id === 'extract').parameters, { output: 'brain', frac: 0.5 });
    assert.ok(graph.nodes.some((n) => n.kind === 'input' && n.id === 't1' && n.label === 'T1'));
    assert.ok(
        graph.edges.some(
            (e) =>
                e.source === 't1' &&
                e.target === 'extract' &&
                e.mappings.some((m) => m.sourceOutput === 'data' && m.targetInput === 'input'),
        ),
    );
    assert.deepEqual(graph.outputs, outputs);
    await page.locator('.react-flow__node[data-id="t1"]').getByText('T1', { exact: true }).waitFor();
    await page.locator('.react-flow__node[data-id="extract"] .radial-node-content').waitFor();
    const sink = page.locator('.react-flow__node[data-id="workflow_output"]');
    await sink.waitFor();
    // Inspect the visual selection; reopening the editor must preserve a sparse selection.
    await sink.hover();
    await sink.getByRole('button', { name: 'Config (1)', exact: true }).click();
    const modal = page.getByRole('dialog').filter({ hasText: 'Configure Workflow Outputs' });
    assert.equal(await modal.locator('.output-config-item.selected').count(), 1);
    assert.equal(await modal.locator('.output-config-item.selected .io-name').innerText(), 'brain_extraction');
    await modal.getByRole('button', { name: 'Cancel', exact: true }).click();
    assert.deepEqual((await call('get_workflow', { workflowId, revision: 1 })).graph.nodes, []);
    // Advance the head. Each subsequent product must still describe revision 2.
    const advanced = await call('apply_edits', {
        workflowId,
        baseRevision: 2,
        requestId: crypto.randomUUID(),
        operations: [{ op: 'set_parameters', nodeId: 'extract', values: { frac: 0.7 }, unset: [] }],
    });
    assert.equal(advanced.revision, 3);
    assert.equal(
        (await call('get_workflow', { workflowId })).graph.nodes.find((n) => n.id === 'extract').parameters.frac,
        0.7,
    );
    assert.deepEqual(await call('apply_edits', edit), saved);
    for (const tool of ['get_workflow', 'validate_workflow', 'compile_workflow', 'export_crate'])
        assert.equal((await call(tool, { workflowId, revision: 99 })).error?.code, 'REVISION_NOT_FOUND', tool);
    console.log(
        'PASS apply_edits and get_workflow: five ordered edits committed at r2, T1/BET and configured output visible, historical r1 and r2 readable with r3 live.',
    );

    const validation = await call('validate_workflow', at);
    assert.equal(validation.valid, true, JSON.stringify(validation.issues));
    assert.deepEqual(validation.runtimeInputs, ['input']);
    const compiled = await call('compile_workflow', at);
    assert.equal(compiled.revision, 2);
    assert.deepEqual(compiled.stepIds, { extract: 'bet' });
    assert.deepEqual(Object.keys(compiled.cwl.outputs), ['brain_extraction']);
    assert.equal(compiled.cwl.outputs.brain_extraction.outputSource, 'bet/brain_extraction');
    assert.equal(compiled.cwl.inputs.input.type, 'File');
    assert.equal(compiled.cwl.steps.bet.run, '../cwl/fsl/bet.cwl');
    const job = YAML.load(compiled.jobTemplate);
    assert.equal(job.output, 'brain');
    assert.equal(job.frac, 0.5);
    const receipt = await call('export_crate', at);
    assert.equal(receipt.workflowId, workflowId);
    assert.equal(receipt.revision, 2);
    assert.ok(receipt.artifactId);
    const bytes = await download(page, () =>
        page.getByRole('link', { name: 'Download ' + receipt.fileName, exact: true }).click(),
    );
    assert.equal(receipt.sizeBytes, bytes.length);
    assert.equal(receipt.sha256, createHash('sha256').update(bytes).digest('hex'));
    const archive = await JSZip.loadAsync(bytes);
    const embedded = JSON.parse(await archive.file('nibuild-workflow.json').async('string'));
    assert.equal(embedded.workflow.revision, 2);
    assert.deepEqual(embedded.graph, graph);
    const actual = await checkCrate(bytes, home, 'milestone2-mcp');
    assert.deepEqual(actual, { cwl: compiled.cwl, job });
    const guiErrors = [];
    const independent = await pageFor(browser, 'manual-selected-bet', guiErrors);
    const manual = await checkCrate(await guiBetCrate(independent, 0.5, { selectBrain: true }), home, 'milestone2-gui');
    assert.deepEqual(actual, manual);
    assert.deepEqual(guiErrors, []);
    if (process.env.NIBUILD_TEST_EVIDENCE_DIR) {
        const dir = process.env.NIBUILD_TEST_EVIDENCE_DIR;
        await mkdir(dir, { recursive: true });
        await writeFile(join(dir, receipt.fileName), bytes);
        await writeFile(join(dir, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
    }
    console.log(
        'PASS validate_workflow, compile_workflow and export_crate: r2 with r3 live, runtime input File, output=brain, frac=0.5, only bet/brain_extraction. Independent GUI CWL/job matched; both downloaded crates passed cwltool --validate.',
    );
}
