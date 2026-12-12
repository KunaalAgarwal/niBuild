// Run against a niBuild development server with standard templates available. Requires Playwright, Chromium, Python and cwltool.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import JSZip from 'jszip';
import YAML from 'js-yaml';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || undefined });
const dir = await mkdtemp(path.join(tmpdir(), 'nibuild-bids-'));
try {
    const page = await browser.newPage({ acceptDownloads: true });
    await page.route(/https:\/\/fonts\.(googleapis|gstatic)\.com\//, (route) => route.abort());
    await page.addInitScript(() => {
        localStorage.setItem('workspaces', JSON.stringify([{ id: 'start', name: 'Start', nodes: [], edges: [] }]));
        localStorage.setItem('activeTabKey', JSON.stringify('ws-start'));
    });
    await page.goto(process.env.NIBUILD_URL || 'http://127.0.0.1:5173/niBuild/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => typeof window.niBuild?.call === 'function');
    async function call(name, args) {
        const value = await page.evaluate(([n, a]) => window.niBuild.call(n, a), ['nibuild_' + name, args]);
        assert.ok(!value.error, JSON.stringify(value.error));
        return value;
    }
    const group = { subjects: 'all', sessions: 'all', suffix: 'T1w', datatype: 'anat' };
    const labels = ['bids_directory', 'A B', 'A-B', 'selection/key'];
    const nodes = ['a', 'b'].map((id) => ({
        id,
        kind: 'bids',
        datasetName: 'Study ' + id,
        selections: Object.fromEntries(labels.map((label) => [label, group])),
    }));
    const routes = [
        ['a', 'selection/bids_directory', 'bet'],
        ['a', 'bids_directory', 'mriqc'],
        ['a', 'A B', 'bet'],
        ['a', 'A-B', 'bet'],
        ['a', 'selection/selection%2Fkey', 'bet'],
        ['b', 'selection/bids_directory', 'bet'],
        ['b', 'bids_directory', 'mriqc'],
    ];
    const connections = routes.map(([nodeId, port, toolId], index) => {
        const id = 'step' + index;
        nodes.push({ id, kind: 'tool', toolId, ...(toolId === 'bet' && { parameters: { output: 'brain' + index } }) });
        return { source: { nodeId, port }, target: { nodeId: id, port: toolId === 'bet' ? 'input' : 'bids_dir' } };
    });
    const template = 'mni152_t1_2mm_brain_mask';
    nodes.push(
        { id: 'reference', kind: 'template', templateId: template },
        { id: 'register', kind: 'tool', toolId: 'flirt' },
    );
    connections.push(
        { source: { nodeId: 'reference', port: template }, target: { nodeId: 'register', port: 'reference' } },
        { source: { nodeId: 'step0', port: 'brain_extraction' }, target: { nodeId: 'register', port: 'input' } },
    );
    const { catalogVersion } = await call('list_tools', { query: 'bet' });
    const { workflowId, revision } = await call('create_workflow', {
        workflowId: 'bids-parity',
        name: 'BIDS test',
        catalogVersion,
        graph: { nodes, connections, outputs: null },
    });
    const ref = { workflowId, revision };
    const portList = await call('get_node_ports', { ...ref, nodeId: 'a' });
    assert.deepEqual(
        portList.outputs.map((p) => p.port).sort(),
        routes
            .filter(([n]) => n === 'a')
            .map(([, port]) => port)
            .sort(),
    );
    const compiled = await call('compile_workflow', ref);
    assert.equal(new Set(compiled.inputBindings.map((b) => b.inputName)).size, routes.length + 1);
    await call('export_crate', ref);
    const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('link', { name: /^Download .*\.zip/ }).click(),
    ]);
    const zip = await JSZip.loadAsync(await readFile(await download.path()));
    for (const file of Object.values(zip.files)) {
        if (file.dir) continue;
        const dest = path.resolve(dir, file.name);
        assert.ok(dest.startsWith(dir + path.sep));
        await mkdir(path.dirname(dest), { recursive: true });
        await writeFile(dest, await file.async('nodebuffer'));
    }
    const json = async (name) => JSON.parse(await readFile(path.join(dir, name), 'utf8'));
    const manifest = await json('bids_manifest.json');
    assert.deepEqual(await json('bids_query.json'), manifest);
    assert.equal(manifest.version, 1);
    assert.equal(manifest.datasets.length, 2);
    const metadata = await json('ro-crate-metadata.json');
    const root = metadata['@graph'].find((r) => r['@id'] === './');
    for (const file of ['bids_manifest.json', ...manifest.datasets.map((m) => m.queryFile)]) {
        assert.ok(root.hasPart.some((p) => p['@id'] === file));
        assert.ok(metadata['@graph'].some((r) => r['@id'] === file));
    }
    const snapshot = await json('nibuild-workflow.json');
    assert.deepEqual(snapshot.graph.nodes[0].selections, nodes[0].selections);
    const job = Object.keys(zip.files).find((n) => /^workflows\/.*_job\.yml$/.test(n));
    const originalJob = await readFile(path.join(dir, job), 'utf8');
    const resolvedJob = job.replace(/_job\.yml$/, '_resolved_job.yml');
    const args = [];
    for (const entry of manifest.datasets) {
        const dataset = path.join(dir, 'data ' + entry.slot);
        const folder = path.join(dataset, 'sub-01', 'anat');
        await mkdir(folder, { recursive: true });
        await writeFile(path.join(dataset, 'dataset_description.json'), '{}');
        await writeFile(path.join(folder, 'sub-01_T1w.nii.gz'), '');
        assert.deepEqual(
            (await json(entry.queryFile)).selections,
            nodes.find((n) => n.id === entry.nodePath).selections,
        );
        assert.deepEqual(
            entry.bindings,
            Object.fromEntries(
                compiled.inputBindings.filter((b) => b.nodePath === entry.nodePath).map((b) => [b.port, b.inputName]),
            ),
        );
        args.push('--bids-dir', entry.slot + '=' + dataset);
    }
    // The crate has no wrapper that takes dataset roots. Run its Python resolver,
    // then validate the bundled CWL against the job the resolver wrote.
    const main = Object.keys(zip.files).find((n) => /^workflows\/[^/]+\.cwl$/.test(n));
    const resolver = [
        '--query',
        'bids_query.json',
        '--job',
        job,
        '--output',
        resolvedJob,
        '--relative-to',
        'workflows',
    ];
    execFileSync('python3', ['resolve_bids.py', ...args, ...resolver], { cwd: dir, stdio: 'pipe' });
    execFileSync(process.env.CWLTOOL_BIN || 'cwltool', ['--validate', main, resolvedJob], { cwd: dir, stdio: 'pipe' });
    assert.equal(await readFile(path.join(dir, job), 'utf8'), originalJob);
    const resolved = YAML.load(await readFile(path.join(dir, resolvedJob), 'utf8'));
    const reference = compiled.inputBindings.find((b) => b.nodePath === 'reference');
    const staged = resolved[reference.inputName];
    assert.deepEqual(staged, { class: 'File', path: '../additional_inputs/MNI152_T1_2mm_brain_mask.nii.gz' });
    const stagedFile = await readFile(path.resolve(dir, path.dirname(resolvedJob), staged.path));
    assert.deepEqual([...stagedFile.subarray(0, 2)], [0x1f, 0x8b]);
    for (const b of compiled.inputBindings.filter((b) => b.nodePath !== 'reference')) {
        const { slot } = manifest.datasets.find((e) => e.nodePath === b.nodePath);
        assert.deepEqual(
            resolved[b.inputName],
            b.port === 'bids_directory'
                ? { class: 'Directory', path: '../data ' + slot }
                : [{ class: 'File', path: '../data ' + slot + '/sub-01/anat/sub-01_T1w.nii.gz' }],
        );
    }
    assert.ok(Object.keys(resolved).every((k) => Object.hasOwn(compiled.cwl.inputs, k)));
    const bad = spawnSync(
        'python3',
        ['resolve_bids.py', '--query', 'bids_manifest.json', '--bids-dir', 'other=' + dir, '--output', 'bad.yml'],
        { cwd: dir },
    );
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr.toString(), /Supply these BIDS slots/);
    console.log(
        'PASS: Multi-dataset crate preserved all original labels, exposed distinct ports, resolved directory and image bindings against separate roots, retained a staged MNI reference relative to the resolved job, and passed cwltool --validate on that job.',
    );
} finally {
    await browser.close();
    await rm(dir, { recursive: true, force: true });
}
