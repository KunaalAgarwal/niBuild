import assert from 'node:assert/strict';
import { browser, closeTestBrowser } from '../radial_tests/browser.mjs';

const base = process.env.NIBUILD_URL || 'http://127.0.0.1:5173/niBuild/';
const context = await browser.newContext();
const page = await context.newPage();
await context.route(/https:\/\/fonts\./, (route) => route.abort());
try {
    // Same origin as niBuild, before its first render. Mimic an existing profile
    // that saved an immutable revision using an earlier production build.
    await page.route('**/revision-fixture', (route) =>
        route.fulfill({ contentType: 'text/html', body: '<title>Fixture</title>' }),
    );
    await page.goto(new URL('revision-fixture', base).href);
    await page.evaluate(async (base) => {
        const { createRevisionStore } = await import(new URL('src/authoring/revisionStore.js', base).href);
        const graph = {
            nodes: [{ id: 'brain', kind: 'tool', toolId: 'bet', parameters: { frac: 0.42 } }],
            edges: [],
            outputs: null,
        };
        const seed = {
            schemaVersion: 1,
            graph,
            workflow: {
                workflowId: 'historical',
                revision: 1,
                name: 'Prior pipeline',
                kind: 'workflow',
                notes: 'Before upgrading',
                catalogVersion: 'prior-catalog',
                builderVersion: 'prior-builder',
            },
        };
        await createRevisionStore().create(seed);
        const workspaces = ['historical', 'alpha', 'beta'].map((id) => ({ id, name: id, nodes: [], edges: [] }));
        localStorage.setItem('workspaces', JSON.stringify(workspaces));
        localStorage.setItem('activeTabKey', JSON.stringify('ws-historical'));
        localStorage.setItem(
            'customWorkflows',
            JSON.stringify([
                {
                    id: 'library-node',
                    kind: 'custom-node',
                    name: 'Extract',
                    nodes: [{ id: 'extract', label: 'bet', parameters: { frac: 0.5 } }],
                    edges: [],
                },
            ]),
        );
    }, base);
    await page.goto(base, { waitUntil: 'domcontentloaded' });
    const copyButton = page.getByRole('button', { name: 'Create editable copy' });
    await copyButton.waitFor();
    const call = (name, args) =>
        page.evaluate(([name, args]) => window.niBuild.call('nibuild_' + name, args), [name, args]);
    const historical = await call('get_workflow', { workflowId: 'historical' });
    assert.equal(historical.workflow.builderVersion, 'prior-builder');
    assert.equal(
        (await call('compile_workflow', { workflowId: 'historical', revision: 1 })).error.code,
        'VERSION_UNAVAILABLE',
    );
    assert.equal(
        (
            await call('apply_edits', {
                workflowId: 'historical',
                baseRevision: 1,
                requestId: 'old',
                operations: [{ op: 'remove_node', nodeId: 'brain' }],
            })
        ).error.code,
        'VERSION_UNAVAILABLE',
    );
    await copyButton.click();
    await copyButton.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => !!window.niBuild);
    const list = await call('list_workflows', {});
    const copy = list.items.find((w) => w.name === 'Prior pipeline (copy)');
    assert.ok(copy);
    assert.notEqual(copy.workflowId, 'historical');
    assert.notEqual(copy.builderVersion, historical.workflow.builderVersion);
    assert.deepEqual((await call('get_workflow', { workflowId: copy.workflowId })).graph, historical.graph);
    assert.equal((await call('get_workflow', { workflowId: 'historical' })).workflow.revision, 1);
    assert.equal(
        (await call('compile_workflow', { workflowId: copy.workflowId, revision: 1 })).workflowId,
        copy.workflowId,
    );

    // Use the production scoped dispatcher and IndexedDB controller with two
    // independent grants. The relay transports these same calls and result objects.
    const r = await page.evaluate(async (base) => {
        const module = (path) => import(new URL(path, base).href);
        const { browserAPI } = await module('src/authoring/browserApi.js');
        const { createBrowserWorkspaces } = await module('src/authoring/browserWorkspaces.js');
        const { parseBIDSDirectory } = await module('src/utils/bidsParser.js');
        const authoring = createBrowserWorkspaces({
            install() {},
            warn(m) {
                throw Error(m);
            },
        });
        const workspaceId = 'alpha';
        const config = { authoring, workspaceId, sharedDefinitions: new Map(), grantedDatasets: new Map() };
        const other = { authoring, workspaceId: 'beta', sharedDefinitions: new Map(), grantedDatasets: new Map() };
        const a = browserAPI(config, true),
            b = browserAPI(other, true);
        const local = (name, args) => window.niBuild.call('nibuild_' + name, args);
        const call = (client, name, args = {}) => client('nibuild_' + name, args);
        const result = {};
        result.aList = (await call(a, 'list_workflows')).items.map((x) => x.workflowId);
        result.bList = (await call(b, 'list_workflows')).items.map((x) => x.workflowId);
        const update = {
            workflowId: 'beta',
            baseRevision: 1,
            requestId: 'outside',
            operations: [{ op: 'set_metadata', name: 'Outside' }],
        };
        result.cross = [
            (await call(a, 'get_workflow', { workflowId: 'beta' })).error.code,
            (await call(a, 'apply_edits', update)).error.code,
            (await call(b, 'get_workflow', { workflowId: 'alpha' })).error.code,
        ];
        const current = (await call(a, 'get_workflow', { workflowId: workspaceId })).workflow;
        const create = { workflowId: 'new-workflow', name: 'New workspace', catalogVersion: current.catalogVersion };
        result.create = [
            (await call(a, 'create_workflow', create)).revision,
            (await call(b, 'create_workflow', create)).error.code,
            (await call(a, 'create_workflow', create)).revision,
            (await call(a, 'create_workflow', { ...create, workflowId: 'beta', name: 'beta' })).error.code,
            (await call(a, 'get_workflow', { workflowId: 'new-workflow' })).error.code,
        ];

        const definition = await local('get_workflow', { workflowId: 'library-node' });
        config.sharedDefinitions.set('library-node', definition);
        const getDef = { workflowId: 'library-node', revision: definition.workflow.revision };
        const disclosed = await call(a, 'get_custom_node', getDef);
        result.definitions = [
            (await call(a, 'list_custom_nodes')).items.length,
            (await call(b, 'list_custom_nodes')).items.length,
            (await call(b, 'get_custom_node', getDef)).error.code,
            (await call(a, 'get_custom_node', { ...getDef, revision: getDef.revision + 1 })).error.code,
            (await call(a, 'apply_edits', { ...update, workflowId: 'library-node' })).error.code,
        ];
        const instance = {
            id: 'instance',
            kind: 'custom',
            name: definition.workflow.name,
            definition: { ...getDef, catalogVersion: current.catalogVersion },
            graph: disclosed.graph,
        };
        instance.graph = structuredClone(instance.graph);
        instance.graph.nodes[0].parameters.frac = 0.7;
        await call(a, 'apply_edits', {
            workflowId: workspaceId,
            baseRevision: current.revision,
            requestId: 'insert-shared',
            operations: [{ op: 'put_node', node: instance }],
        });
        result.fractions = [
            (await call(a, 'get_workflow', { workflowId: workspaceId })).graph.nodes[0].graph.nodes[0].parameters.frac,
            (await local('get_workflow', { workflowId: 'library-node' })).graph.nodes[0].parameters.frac,
        ];
        config.sharedDefinitions.clear();
        result.revoked = (await call(a, 'get_custom_node', getDef)).error.code;

        const file = (path, contents) => {
            const f = new File([contents], path.split('/').at(-1));
            Object.defineProperty(f, 'webkitRelativePath', { value: path });
            return f;
        };
        const pixel = file('study/sub-01/anat/sub-01_T1w.nii.gz', 'PIXEL-CONTENT-SENTINEL');
        for (const method of ['text', 'arrayBuffer', 'stream', 'slice'])
            pixel[method] = () => {
                throw Error('Image bytes accessed');
            };
        const { bidsStructure } = await parseBIDSDirectory([
            pixel,
            file('study/dataset_description.json', '{"Name":"Shared study","BIDSVersion":"1.9.0"}'),
        ]);
        config.grantedDatasets.set('shared-folder', { datasetId: 'shared-folder', structure: bidsStructure });
        const query = { datasetId: 'shared-folder' };
        const inventory = await call(a, 'get_bids_inventory', { ...query, includeStructure: true });
        const preview = await call(a, 'preview_bids', {
            ...query,
            selections: { T1w: { datatype: 'anat', suffix: 'T1w', subjects: 'all', sessions: 'all' } },
        });
        result.bids = {
            roots: (await call(a, 'list_bids_datasets')).roots.map((r) => r.rootId),
            otherRoots: (await call(b, 'list_bids_datasets')).roots,
            inventorySubjects: inventory.totalSubjects,
            preview: preview.matches[0]?.relativePath,
            forbidden: (await call(b, 'get_bids_inventory', query)).error.code,
            wrongRoot: (await call(b, 'register_bids_dataset', { rootId: 'shared-folder', relativePath: '.' })).error
                .code,
            pixelData: JSON.stringify([inventory, preview]).includes('PIXEL-CONTENT-SENTINEL'),
        };
        config.grantedDatasets.clear();
        result.revokedDataset = (await call(a, 'get_bids_inventory', query)).error.code;
        return result;
    }, base);
    assert.deepEqual(r.aList, ['alpha']);
    assert.deepEqual(r.bList, ['beta']);
    assert.deepEqual(r.cross, ['FORBIDDEN', 'FORBIDDEN', 'FORBIDDEN']);
    assert.deepEqual(r.create, [1, 'WORKFLOW_EXISTS', 1, 'WORKFLOW_EXISTS', 'FORBIDDEN']);
    assert.deepEqual(r.definitions, [1, 0, 'FORBIDDEN', 'FORBIDDEN', 'FORBIDDEN']);
    assert.deepEqual(r.fractions, [0.7, 0.5]);
    assert.equal(r.revoked, 'FORBIDDEN');
    assert.deepEqual(r.bids, {
        roots: ['shared-folder'],
        otherRoots: [],
        inventorySubjects: 1,
        preview: 'sub-01/anat/sub-01_T1w.nii.gz',
        forbidden: 'DATASET_NOT_FOUND',
        wrongRoot: 'FORBIDDEN',
        pixelData: false,
    });
    assert.equal(r.revokedDataset, 'DATASET_NOT_FOUND');
    console.log(
        'PASS historical-head copy in the GUI; scoped workflow isolation, pinned custom definitions, and metadata-only BIDS grants',
    );
} finally {
    await closeTestBrowser();
}
