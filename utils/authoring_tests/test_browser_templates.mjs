// Verify that the browser stages real assets once per ID, preserves a collapsed
// custom graph, and rejects a deployment returning its HTML fallback for an image.
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import JSZip from 'jszip';
import { pageFor, checkCrate, download } from './bet_crate_helpers.mjs';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || undefined });
const temp = await mkdtemp(join(tmpdir(), 'nibuild-template-'));
try {
    const page = await pageFor(browser, 'template-test');
    const call = (name, args) =>
        page.evaluate(([name, args]) => window.niBuild.call(name, args), ['nibuild_' + name, args]);
    const { catalogVersion } = await call('list_templates', {});
    const templateId = 'mni152_t1_1mm';
    const { template } = await call('get_template', { templateId });
    const { workflowId, revision } = await call('create_workflow', {
        workflowId: 'reference-extraction',
        name: 'Reference extraction',
        catalogVersion,
        graph: {
            nodes: [
                { id: 'mni', kind: 'template', templateId },
                { id: 'another', kind: 'template', templateId },
                {
                    id: 'extractor',
                    kind: 'custom',
                    name: 'Saved extractor',
                    definition: { workflowId: 'definition', revision: 1, catalogVersion },
                    graph: {
                        nodes: [{ id: 'extract', kind: 'tool', toolId: 'bet', parameters: { output: 'brain' } }],
                        edges: [],
                        outputs: null,
                    },
                },
            ],
            connections: [
                { source: { nodeId: 'mni', port: templateId }, target: { nodeId: 'extractor', port: 'extract/input' } },
            ],
            outputs: [{ nodeId: 'extractor', port: 'extract/brain_extraction' }],
        },
    });
    const at = { workflowId, revision };
    const compiled = await call('compile_workflow', at);
    assert.ok(compiled.cwl, JSON.stringify(compiled.error));
    const receipt = await call('export_crate', at);
    assert.ok(receipt.artifactId, JSON.stringify(receipt.error));
    const bytes = await download(page, () => page.getByRole('link', { name: /Download .*crate.zip/ }).click());
    const archive = await JSZip.loadAsync(bytes);
    const staged = archive.file('additional_inputs/' + template.filename);
    assert.deepEqual(
        gunzipSync(await staged.async('nodebuffer')),
        gunzipSync(await readFile(new URL('../../public/templates/' + template.filename, import.meta.url))),
    );
    assert.equal(
        Object.values(archive.files).filter((e) => e.name.startsWith('additional_inputs/') && !e.dir).length,
        1,
    );
    assert.equal(JSON.parse(await archive.file('nibuild-workflow.json').async('string')).graph.nodes[2].kind, 'custom');
    assert.deepEqual((await checkCrate(bytes, temp, 'export')).cwl, compiled.cwl);
    await page.route('**/templates/' + template.filename, (r) =>
        r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><html></html>' }),
    );
    assert.equal((await call('get_template', { templateId })).template.available, false);
    assert.equal((await call('export_crate', at)).error.code, 'ASSET_UNAVAILABLE');
    console.log(
        'PASS real standard template bytes, single staging, pinned custom node, selected nested output, cwltool validation and unavailable asset handling.',
    );
} finally {
    await browser.close();
    await rm(temp, { recursive: true, force: true });
}
