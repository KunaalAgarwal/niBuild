// Execution settings through the authoring API: what an agent can set and read
// back, how a value that cannot be used is answered, that a revision compiles
// and exports as the editor's workspace does for the same settings, and that a
// workspace and its revisions stay in step in both directions.
//
// Run from the repository root:  node utils/authoring_tests/test_execution.mjs
//
// The modules are loaded through Vite, as test_domain.mjs loads them, and no
// browser is needed: the revision store runs on a stand-in for IndexedDB (the
// browser tests run it on the real one), and the workspace reducer runs
// without React.
import assert from 'node:assert/strict';
import { createServer as createHttpServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import Ajv from 'ajv';
import { createServer } from 'vite';
import YAML from 'js-yaml';

/**
 * The part of IndexedDB that revisionStore.js uses: named stores of values by
 * key, transactions whose writes land together or not at all, writers that
 * take turns, and add() that refuses a key in use. Values are copied on the
 * way in and out.
 */
function standInIndexedDB() {
    const databases = new Map();
    const copy = (value) => (value === undefined ? undefined : structuredClone(value));
    const keyOf = (key) => JSON.stringify(key);

    function transaction(db, mode) {
        const tx = { error: null, oncomplete: null, onabort: null };
        let state = 'active';
        let pending = 0;
        let rows;
        let release;
        const writes = mode === 'readwrite';
        const turn = writes ? db.tail : Promise.resolve();
        if (writes) db.tail = new Promise((resolve) => (release = resolve));
        const begun = turn.then(() => {
            rows = writes ? new Map([...db.stores].map(([name, held]) => [name, new Map(held)])) : db.stores;
        });
        const finish = (next, error) => {
            if (state !== 'active') return;
            state = next;
            if (next === 'done' && writes) db.stores = rows;
            tx.error = error ?? null;
            release?.();
            (next === 'done' ? tx.oncomplete : tx.onabort)?.();
        };
        // A transaction is done once a turn of the event loop passes without a request of its own.
        const settle = () =>
            setTimeout(() => {
                if (pending === 0) finish('done');
            }, 0);
        const request = (work) => {
            const asked = { result: undefined, error: null, onsuccess: null, onerror: null };
            pending++;
            begun.then(() => {
                if (state === 'active') {
                    try {
                        asked.result = work();
                        asked.onsuccess?.();
                    } catch (error) {
                        asked.error = error;
                        asked.onerror?.();
                        finish('aborted', error);
                    }
                }
                pending--;
                settle();
            });
            return asked;
        };
        tx.abort = () => finish('aborted');
        tx.objectStore = (name) => ({
            get: (key) => request(() => copy(rows.get(name).get(keyOf(key)))),
            getAll: () => request(() => [...rows.get(name).values()].map(copy)),
            put: (value, key) => request(() => void rows.get(name).set(keyOf(key), copy(value))),
            add: (value, key) =>
                request(() => {
                    if (rows.get(name).has(keyOf(key))) throw new Error('The key is already in the store.');
                    rows.get(name).set(keyOf(key), copy(value));
                }),
        });
        begun.then(settle);
        return tx;
    }

    return {
        open(name) {
            const opening = { result: undefined, error: null };
            queueMicrotask(() => {
                let db = databases.get(name);
                const fresh = !db;
                if (fresh) {
                    db = { stores: new Map(), tail: Promise.resolve() };
                    databases.set(name, db);
                }
                opening.result = {
                    createObjectStore: (store) => void db.stores.set(store, new Map()),
                    transaction: (names, mode = 'readonly') => transaction(db, mode),
                    close() {},
                };
                if (fresh) opening.onupgradeneeded?.();
                opening.onsuccess?.();
            });
            return opening;
        },
    };
}

// The export module imports file-saver for the editor's download button. That package
// cannot be imported by name outside a browser bundle, and nothing here saves a file.
const withoutFileSaver = {
    name: 'test:file-saver',
    enforce: 'pre',
    resolveId: (id) => (id === 'file-saver' ? '\0file-saver' : null),
    load: (id) => (id === '\0file-saver' ? 'export const saveAs = () => {};' : null),
};
// The digest table that the app under test is built with. vite.config.js reads the real
// one from public/image-digests.json, a file that `npm run build` writes. Handing in this
// one makes the test give the same result whether that file is there or not.
const BUILT_WITH = {
    generated: '2026-11-20T09:00:00.000Z',
    images: { 'brainlife/fsl': { latest: { digest: `sha256:${'cd34'.repeat(16)}`, sameAs: '6.0.7.22' } } },
};
// A configuration that differs from the development server's makes Vite throw away the
// dependency cache in node_modules/.vite and build another. This server therefore keeps
// its cache in a folder of its own, and bundles no dependencies: modules loaded for
// Node take them from node_modules.
const server = await createServer({
    server: { middlewareMode: true, hmr: { server: createHttpServer() }, watch: null },
    appType: 'custom',
    // An export fetches its files from the base path, which fixtures.servePublic answers from public/.
    base: '/',
    plugins: [withoutFileSaver],
    define: { 'import.meta.env.VITE_NIBUILD_IMAGE_DIGESTS': JSON.stringify(BUILT_WITH) },
    ssr: { noExternal: ['file-saver'] },
    cacheDir: path.join(os.tmpdir(), 'nibuild-authoring-tests-vite'),
    optimizeDeps: { noDiscovery: true, include: [] },
});
const channels = [];
try {
    globalThis.indexedDB = standInIndexedDB();
    const load = (module) => server.ssrLoadModule('/src/' + module + '.js');
    const fixtures = await server.ssrLoadModule('/utils/execution_tests/_fixtures.js');
    const d = await load('authoring/domain');
    const { validateToolArguments } = await load('authoring/arguments');
    const { tools } = await load('authoring/tools');
    const { CATALOG_VERSION, BUILDER_VERSION } = await load('authoring/version');
    const { createBrowserWorkspaces, keepCanvasOnlyFields } = await load('authoring/browserWorkspaces');
    const { createRevisionStore } = await load('authoring/revisionStore');
    const { browserAPI } = await load('authoring/browserApi');
    const { workspaceReducer } = await load('hooks/useWorkspaces');
    const { buildCWLWorkflowObject, withExportedImages } = await load('hooks/buildWorkflow');
    const { buildWorkflowCrate } = await load('hooks/generateWorkflow');
    const settings = await load('utils/executionSettings');
    const { readImageDigests } = await load('utils/imageDigests');
    const { serializeNodes, serializeEdges, computeWorkflowDiff } = await load('utils/workflowDiff');
    const { TESTED_TOIL_VERSION } = await load('utils/workflowTemplates');
    fixtures.loadTools(fixtures.WORKSPACE_TOOLS);

    const ajv = new Ajv({ logger: false });
    const validators = new Map(tools.map((tool) => [tool.name, ajv.compile(tool.outputSchema)]));
    /** The result is one that the contract allows for the operation. */
    function conforms(name, result) {
        const validate = validators.get('nibuild_' + name);
        assert.ok(validate(JSON.parse(JSON.stringify(result))), name + ': ' + ajv.errorsText(validate.errors));
    }
    const summary = (workflowId = 'test', revision = 1) => ({
        workflowId,
        revision,
        catalogVersion: CATALOG_VERSION,
        builderVersion: BUILDER_VERSION,
        name: 'demo',
        kind: 'workflow',
        notes: '',
    });
    const snapshot = (graph, execution) => ({
        schemaVersion: 1,
        workflow: summary(),
        graph: d.normalizeGraph(graph),
        ...(execution !== undefined && { execution }),
    });
    const nodeOf = (graph, id) => graph.nodes.find((node) => node.id === id);
    /** path -> message of a list of issues. */
    const located = (issues) => Object.fromEntries(issues.map((issue) => [issue.path, issue.message]));

    /* ── Set and read back ────────────────────────────────────────── */

    // Every setting there is, as an agent may send it, and as a revision then holds it.
    const asSent = {
        stepCores: 2,
        stepMemoryGB: 6,
        partition: 'general',
        account: 'lab_a',
        stepTime: '5:30:00',
        resultsDir: '~/study/out',
        onUnfinishedRun: 'restart',
        setup: 'module load apptainer\nexport TMPDIR=/scratch/$USER\n',
        env: [{ name: 'APPTAINER_CACHEDIR', value: '/scratch/cache' }],
        toilOptions: [
            { flag: '--retryCount', value: '2' },
            { flag: '--stats', value: true },
            { flag: '--clean', value: 'onerror' },
        ],
        extraArgs: '--logFile "run log.txt"',
    };
    const asStored = {
        ...asSent,
        stepTime: '05:30:00',
        setup: 'module load apptainer\nexport TMPDIR=/scratch/$USER',
        toilOptions: [
            { flag: '--retryCount', value: '2' },
            { flag: '--stats', value: true },
            { flag: '--clean', value: 'onError' },
        ],
    };
    const custom = (resources) => ({
        id: 'prep',
        kind: 'custom',
        name: 'Prep',
        definition: { workflowId: 'cn1', revision: 1, catalogVersion: CATALOG_VERSION },
        graph: {
            nodes: [{ id: 'seg', kind: 'tool', toolId: 'fast', ...(resources && { resources }) }],
            edges: [],
            outputs: null,
        },
    });
    const valid = [
        { op: 'put_node', node: { id: 'extract', kind: 'tool', toolId: 'bet', resources: { cores: 4, memoryGB: 8 } } },
        { op: 'put_node', node: { id: 'plain', kind: 'tool', toolId: 'bet', resources: {} } },
        { op: 'put_node', node: custom({ memoryGB: 0.5 }) },
        { op: 'set_execution', execution: asSent },
    ];
    const empty = snapshot();
    const first = d.applyEdits(empty, valid);
    assert.deepEqual(nodeOf(first.graph, 'extract').resources, { cores: 4, memoryGB: 8 });
    assert.ok(!('resources' in nodeOf(first.graph, 'plain')), 'resources without a value are not kept');
    assert.deepEqual(nodeOf(first.graph, 'prep').graph.nodes[0].resources, { memoryGB: 0.5 });
    assert.deepEqual(first.execution, asStored);
    assert.deepEqual(d.applyEdits(empty, [{ op: 'set_metadata', notes: 'n' }]).execution, {});
    const held = { ...empty, graph: first.graph, execution: first.execution };
    conforms('get_workflow', held);

    // set_execution carries the whole object: what it leaves out is no longer set.
    assert.deepEqual(d.applyEdits(held, [{ op: 'set_execution', execution: { partition: 'short' } }]).execution, {
        partition: 'short',
    });
    assert.deepEqual(d.applyEdits(held, [{ op: 'set_execution', execution: {} }]).execution, {});
    assert.deepEqual(
        d.applyEdits(held, [{ op: 'set_execution', execution: { onUnfinishedRun: 'ask' } }]).execution,
        {},
        '"ask" is what happens with nothing set',
    );
    // Other edits leave the settings and the resources of other nodes alone.
    const tuned = d.applyEdits(held, [
        { op: 'set_parameters', nodeId: 'extract', values: { frac: 0.3 }, unset: [] },
        { op: 'set_metadata', notes: 'Tuned' },
    ]);
    assert.deepEqual(tuned.execution, asStored);
    assert.deepEqual(nodeOf(tuned.graph, 'extract').resources, { cores: 4, memoryGB: 8 });
    // A node put again without resources has none.
    const replaced = d.applyEdits(held, [{ op: 'put_node', node: { id: 'extract', kind: 'tool', toolId: 'bet' } }]);
    assert.ok(!('resources' in nodeOf(replaced.graph, 'extract')));

    // Both directions of canvas conversion, also inside a custom node.
    const canvas = d.toCanvasGraph(first.graph);
    const shown = (id) => canvas.nodes.find((node) => node.id === id).data;
    assert.deepEqual(shown('extract').resources, { cores: 4, memoryGB: 8 });
    assert.ok(!('resources' in shown('plain')));
    assert.deepEqual(shown('prep').internalNodes[0].resources, { memoryGB: 0.5 });
    const back = d.fromCanvasGraph(canvas);
    assert.deepEqual(nodeOf(back, 'extract').resources, { cores: 4, memoryGB: 8 });
    assert.deepEqual(nodeOf(back, 'prep').graph.nodes[0].resources, { memoryGB: 0.5 });
    // The Execution tab keeps a value while it is typed. A revision records what can be used.
    const typing = structuredClone(canvas);
    typing.nodes.find((node) => node.id === 'extract').data.resources = { cores: 'many', memoryGB: '8' };
    typing.nodes.find((node) => node.id === 'plain').data.resources = { cores: '' };
    assert.deepEqual(nodeOf(d.fromCanvasGraph(typing), 'extract').resources, { memoryGB: 8 });
    assert.ok(!('resources' in nodeOf(d.fromCanvasGraph(typing), 'plain')));
    console.log('PASS resources and execution settings are set, replaced, cleared and read back.');

    /* ── Values that cannot be used ───────────────────────────────── */

    const refused = (operations, check) => assert.throws(() => d.applyEdits(held, operations), check);
    refused(
        [
            {
                op: 'put_node',
                node: { id: 'big', kind: 'tool', toolId: 'bet', resources: { cores: 5000, memoryGB: 1e9, gpus: 1 } },
            },
        ],
        (error) => {
            assert.equal(error.code, 'INVALID_GRAPH');
            const where = { severity: 'error', code: 'INVALID_RESOURCES', nodeId: 'big', operationIndex: 0 };
            assert.deepEqual(error.issues, [
                { ...where, path: '/operations/0/node/resources/cores', message: 'A whole number from 1 to 1024.' },
                {
                    ...where,
                    path: '/operations/0/node/resources/memoryGB',
                    message: 'A number of gigabytes, for example 4 or 0.5.',
                },
                {
                    ...where,
                    path: '/operations/0/node/resources/gpus',
                    message: 'Not a resource setting: cores or memoryGB.',
                },
            ]);
            return true;
        },
    );
    // Inside a custom node, and in a later operation of the batch.
    refused(
        [
            { op: 'set_metadata', notes: 'Not applied' },
            { op: 'put_node', node: custom({ cores: 0 }) },
        ],
        (error) => {
            assert.equal(error.code, 'INVALID_GRAPH');
            assert.deepEqual(error.issues, [
                {
                    severity: 'error',
                    code: 'INVALID_RESOURCES',
                    nodeId: 'seg',
                    nodePath: 'prep/seg',
                    path: '/operations/1/node/graph/nodes/0/resources/cores',
                    message: 'A whole number from 1 to 1024.',
                    operationIndex: 1,
                },
            ]);
            return true;
        },
    );
    // In a graph that replaces the whole one.
    const whole = {
        nodes: [
            { id: 'a', kind: 'tool', toolId: 'bet' },
            { id: 'b', kind: 'tool', toolId: 'bet', resources: { memoryGB: -1 } },
        ],
        edges: [],
        outputs: null,
    };
    refused([{ op: 'replace_graph', graph: whole }], (error) => {
        assert.deepEqual(located(error.issues), {
            '/operations/0/graph/nodes/1/resources/memoryGB': 'A number of gigabytes, for example 4 or 0.5.',
        });
        return error.issues[0].nodeId === 'b' && error.issues[0].operationIndex === 0;
    });
    // A number sent as a text, which the Execution tab would read, is not what the contract takes.
    refused(
        [{ op: 'put_node', node: { id: 'c', kind: 'tool', toolId: 'bet', resources: { cores: '4' } } }],
        (error) => located(error.issues)['/operations/0/node/resources/cores'] === 'A number, not a text.',
    );

    const wrong = {
        stepCores: 0,
        stepMemoryGB: '6',
        partition: 7,
        stepTime: '90 minutes',
        onUnfinishedRun: 'resume',
        leaderTime: '1:00:00',
        setup: '   ',
        env: [
            { name: '1BAD', value: 'x' },
            { name: 'GOOD', value: 'a\nb' },
            { name: 'TWICE', value: '1' },
            { name: 'TWICE', value: '2' },
        ],
        toilOptions: [
            { flag: 'retryCount', value: '2' },
            { flag: '--stats', value: 'yes' },
            { flag: '--clean', value: 'sometimes' },
            { flag: '--retryCount', value: 3 },
        ],
        extraArgs: '--logFile "unclosed',
    };
    const problems = {
        '/stepCores': 'A whole number from 1 to 1024.',
        '/stepMemoryGB': 'A number, not a text.',
        '/partition': 'A text.',
        '/stepTime': 'Hours, minutes and seconds as HH:MM:SS, for example 12:00:00.',
        '/onUnfinishedRun': 'One of: ask, restart, fresh.',
        '/leaderTime': 'Not an execution setting.',
        '/setup': 'Empty. Leave the setting out to clear it.',
        '/env/0/name': 'Letters, digits and _, not starting with a digit.',
        '/env/1/value': 'A one-line text.',
        '/env/3/name': 'TWICE is given more than once.',
        '/toilOptions/0/flag': 'An option name such as --retryCount.',
        '/toilOptions/1/value': 'This option takes no value: true.',
        '/toilOptions/2/value': 'One of: always, onError, never, onSuccess.',
        '/toilOptions/3/value': 'A one-line text.',
        '/extraArgs': 'A quote is not closed.',
    };
    const under = (prefix) => Object.fromEntries(Object.entries(problems).map(([path, text]) => [prefix + path, text]));
    refused([{ op: 'set_execution', execution: wrong }], (error) => {
        assert.equal(error.code, 'INVALID_EXECUTION');
        assert.deepEqual(located(error.issues), under('/operations/0/execution'));
        assert.equal(error.issues.length, Object.keys(problems).length);
        return error.issues.every(
            (issue) =>
                issue.code === 'INVALID_EXECUTION_SETTING' && issue.severity === 'error' && issue.operationIndex === 0,
        );
    });
    refused([{ op: 'set_execution', execution: ['--retryCount'] }], (error) => {
        assert.deepEqual(located(error.issues), { '/operations/0/execution': 'An object of execution settings.' });
        return true;
    });

    // The same answers where the arguments of a request are checked, before anything is applied.
    const request = (operations) => ({ workflowId: 'test', baseRevision: 1, requestId: 'r', operations });
    validateToolArguments('nibuild_apply_edits', request(valid));
    validateToolArguments('nibuild_apply_edits', request([{ op: 'set_execution', execution: {} }]));
    assert.throws(
        () =>
            validateToolArguments(
                'nibuild_apply_edits',
                request([
                    { op: 'set_metadata', notes: 'n' },
                    { op: 'set_execution', execution: wrong },
                ]),
            ),
        (error) => {
            assert.equal(error.code, 'INVALID_REQUEST');
            assert.deepEqual(located(error.issues), under('/operations/1/execution'));
            assert.ok(error.message.includes('/operations/1/execution/stepCores'), error.message);
            return error.issues.every((issue) => issue.operationIndex === 1);
        },
    );
    assert.throws(
        () => validateToolArguments('nibuild_apply_edits', request([{ op: 'set_execution' }])),
        (error) =>
            error.code === 'INVALID_REQUEST' &&
            located(error.issues)['/operations/0/execution'] === 'An object of execution settings.',
    );
    assert.throws(
        () => validateToolArguments('nibuild_apply_edits', request([{ op: 'put_node', node: custom({ cores: 2.5 }) }])),
        (error) =>
            error.code === 'INVALID_REQUEST' &&
            error.issues[0].path === '/operations/0/node/graph/nodes/0/resources/cores' &&
            error.issues[0].nodePath === 'prep/seg',
    );
    assert.throws(
        () =>
            validateToolArguments('nibuild_create_workflow', {
                workflowId: 'new',
                name: 'New',
                catalogVersion: CATALOG_VERSION,
                graph: whole,
            }),
        (error) =>
            error.code === 'INVALID_REQUEST' &&
            error.issues[0].path === '/graph/nodes/1/resources/memoryGB' &&
            error.issues[0].nodeId === 'b' &&
            !('operationIndex' in error.issues[0]),
    );
    // What gets past these checks is what the contract's own schema takes.
    for (const [key, value] of Object.entries(asSent)) {
        validateToolArguments('nibuild_apply_edits', request([{ op: 'set_execution', execution: { [key]: value } }]));
    }
    console.log('PASS values that cannot be used come back as issues, each with its path and what is expected.');

    /* ── What can be set ──────────────────────────────────────────── */

    const options = await d.catalogOperation('nibuild_get_execution_options', {});
    conforms('get_execution_options', options);
    assert.equal(options.catalogVersion, CATALOG_VERSION);
    assert.equal(options.toilVersion, TESTED_TOIL_VERSION);
    assert.deepEqual(options.baseline, { cores: 1, memoryGB: 4 });
    assert.deepEqual(
        options.resources.map((field) => field.key),
        ['cores', 'memoryGB'],
    );
    const listed = options.execution.map((field) => field.key);
    assert.deepEqual(listed.toSorted(), Object.keys(asStored).toSorted(), 'every setting of the model is listed');
    assert.ok(options.execution.every((field) => field.label && field.expects));
    const field = (key) => options.execution.find((item) => item.key === key);
    assert.deepEqual(field('onUnfinishedRun').choices, ['ask', 'restart', 'fresh']);
    assert.equal(field('onUnfinishedRun').default, 'ask');
    assert.equal(field('resultsDir').default, 'results');
    assert.equal(field('stepCores').expects, 'A whole number from 1 to 1024.');
    // The schema that tools/list publishes names the same settings.
    const { $defs } = tools.find((tool) => tool.name === 'nibuild_apply_edits').inputSchema;
    assert.deepEqual(Object.keys($defs.Execution.properties).toSorted(), listed.toSorted());
    assert.deepEqual(Object.keys($defs.Resources.properties), ['cores', 'memoryGB']);
    assert.deepEqual($defs.ToolNode.properties.resources, { $ref: '#/$defs/Resources' });
    assert.equal(options.toilOptions.length, settings.TOIL_OPTIONS.length);
    const retries = await d.catalogOperation('nibuild_get_execution_options', { query: 'RetryCount' });
    conforms('get_execution_options', retries);
    assert.ok(retries.toilOptions.some((option) => option.flag === '--retryCount'));
    assert.ok(retries.toilOptions.length < 10);
    assert.deepEqual(options.toilOptions.find((option) => option.flag === '--clean').choices, [
        'always',
        'onError',
        'never',
        'onSuccess',
    ]);
    assert.deepEqual((await d.catalogOperation('nibuild_get_execution_options', { query: 'no such' })).toilOptions, []);
    console.log('PASS the read operation lists the settings, the Toil options and the 4 GB baseline.');

    /* ── A revision compiles as the editor's workspace does ───────── */

    const picked = { bet: '6.0.4' };
    const stepResources = { bet: { cores: 4, memoryGB: 8 }, siena: { cores: 3 }, prepFast: { memoryGB: 0.5 } };
    // The workspace as the editor holds it: the settings as they were typed.
    const editorWorkspace = fixtures.workspace({ resources: stepResources, tags: picked, execution: asSent });
    const editorWf = buildCWLWorkflowObject(editorWorkspace).wf;
    // The same workflow built by edits, from a revision that has neither resources nor settings.
    const bare = snapshot(d.fromCanvasGraph(fixtures.workspace({ tags: picked })));
    assert.ok(bare.graph.nodes.every((node) => !('resources' in node)));
    const prep = structuredClone(nodeOf(bare.graph, 'n4'));
    prep.graph.nodes.find((node) => node.id === 'i2').resources = stepResources.prepFast;
    const edited = d.applyEdits(bare, [
        { op: 'put_node', node: { ...nodeOf(bare.graph, 'n1'), resources: stepResources.bet } },
        { op: 'put_node', node: { ...nodeOf(bare.graph, 'n3'), resources: stepResources.siena } },
        { op: 'put_node', node: prep },
        { op: 'set_execution', execution: asSent },
    ]);
    const byAgent = { ...bare, graph: edited.graph, execution: edited.execution };
    conforms('get_workflow', byAgent);
    const report = d.validateWorkflow(byAgent);
    assert.ok(report.valid, JSON.stringify(report.issues.filter((issue) => issue.severity === 'error')));
    const compiled = d.compileWorkflow(byAgent);
    conforms('compile_workflow', compiled);
    assert.deepEqual(compiled.cwl, editorWf);
    assert.deepEqual(compiled.stepIds, {
        n1: 'bet_1',
        n2: 'recon-all',
        n3: 'siena',
        'n4/i1': 'bet_2',
        'n4/i2': 'fast',
    });
    const asked = (cwl, step) => cwl.steps[step].requirements?.ResourceRequirement;
    assert.deepEqual(asked(compiled.cwl, 'bet_1'), { coresMin: 4, ramMin: 8192 }); // set on the step
    assert.equal(asked(compiled.cwl, 'recon-all'), undefined); // its tool file asks for both
    assert.deepEqual(asked(compiled.cwl, 'siena'), { ramMin: 4096, coresMin: 3 }); // memory from its tool file
    assert.deepEqual(asked(compiled.cwl, 'bet_2'), { coresMin: 2, ramMin: 6144 }); // the defaults for all steps
    assert.deepEqual(asked(compiled.cwl, 'fast'), { coresMin: 2, ramMin: 512 });
    // The same revision read from the canvas gives the same workflow.
    const fromCanvas = snapshot(d.fromCanvasGraph(editorWorkspace), settings.normalizeExecution(asSent));
    assert.deepEqual(fromCanvas.graph, byAgent.graph);
    assert.deepEqual(fromCanvas.execution, byAgent.execution);
    // With nothing set, both give every step the baseline.
    const plain = d.compileWorkflow(bare).cwl;
    assert.deepEqual(plain, buildCWLWorkflowObject(fixtures.workspace({ tags: picked })).wf);
    assert.deepEqual(asked(plain, 'bet_1'), { ramMin: 4096 });
    assert.deepEqual(asked(plain, 'fast'), { ramMin: 4096 });
    console.log('PASS a revision compiles to the CWL that the editor builds for the same settings.');

    /* ── ... and exports the same crate ───────────────────────────── */

    // A digest table that pins one of the two tags in use, so that both kinds of image reference are compared.
    const table = readImageDigests({
        generated: '2026-12-01T10:00:00.000Z',
        images: { 'brainlife/fsl': { latest: { digest: `sha256:${'ab12'.repeat(16)}` } } },
    });
    // What runs the workflow and what describes the run.
    const ran = [
        'run_workflow.sh',
        'toil-constraints.txt',
        'workflows/demo.cwl',
        'workflows/demo_job.yml',
        'cwl/fsl/bet.cwl',
        'cwl/fsl/fast.cwl',
        'cwl/fsl/siena.cwl',
        'cwl/freesurfer/recon-all.cwl',
        'workflow_summary.md',
        'README.md',
    ];
    const restore = fixtures.servePublic();
    try {
        const exportRevision = async (revision) => {
            const { blob, fileName, warnings } = await buildWorkflowCrate(
                d.prepareCompilation(revision),
                revision.workflow.name,
                revision,
                undefined,
                { imageDigests: table },
            );
            return { files: await fixtures.crateFiles(blob), warnings, fileName };
        };
        const ofEditor = await fixtures.editorCrate(editorWorkspace, { imageDigests: table });
        const ofAgent = await exportRevision(byAgent);
        assert.equal(ofAgent.fileName, ofEditor.fileName);
        assert.deepEqual(ofAgent.warnings, ofEditor.warnings);
        assert.equal(ofAgent.warnings.length, 1, 'one tag has no digest in the table');
        for (const file of ran) {
            if (file === 'README.md') {
                // The agent's crate also holds nibuild-workflow.json, so its file tree
                // has one more line and different tree connectors. Strip the whole tree
                // block for this comparison; the tree itself is tested in crate_checks.
                const stripTree = (text) => text.replace(/```text\nmy_workflow\/\n[\s\S]*?```\n/, '');
                assert.equal(stripTree(ofAgent.files[file]), stripTree(ofEditor.files[file]), file);
            } else {
                assert.equal(ofAgent.files[file], ofEditor.files[file], file);
            }
        }

        // Compiled with the table, the revision is the workflow file of its crate: an image is
        // named by its build where the table knows one. The editor's preview keeps the tag.
        const compiledPinned = d.compileWorkflow(byAgent, { imageDigests: table });
        assert.deepEqual(compiledPinned.cwl, YAML.load(ofAgent.files['workflows/demo.cwl']));
        assert.equal(compiledPinned.jobTemplate, ofAgent.files['workflows/demo_job.yml']);
        const pulls = (cwl) =>
            Object.fromEntries(
                Object.entries(cwl.steps).map(([id, step]) => [id, step.hints.DockerRequirement.dockerPull]),
            );
        assert.deepEqual(pulls(compiledPinned.cwl), {
            bet_1: 'brainlife/fsl:6.0.4',
            'recon-all': 'freesurfer/freesurfer:7.4.1',
            siena: `brainlife/fsl@sha256:${'ab12'.repeat(16)}`,
            bet_2: `brainlife/fsl@sha256:${'ab12'.repeat(16)}`,
            fast: `brainlife/fsl@sha256:${'ab12'.repeat(16)}`,
        });
        const byTag = {
            bet_1: 'brainlife/fsl:6.0.4',
            'recon-all': 'freesurfer/freesurfer:7.4.1',
            siena: 'brainlife/fsl:latest',
            bet_2: 'brainlife/fsl:latest',
            fast: 'brainlife/fsl:latest',
        };
        assert.deepEqual(pulls(buildCWLWorkflowObject(editorWorkspace).wf), byTag);
        // Compiled without a table, it names every image by its tag.
        assert.deepEqual(pulls(d.compileWorkflow(byAgent).cwl), byTag);
        // What the export is made from keeps the tags: the export writes the builds itself.
        assert.deepEqual(pulls(d.prepareCompilation(byAgent, { imageDigests: table }).build.wf), byTag);

        // The crate of a revision holds one file more, the revision itself, and lists it.
        assert.deepEqual(
            Object.keys(ofAgent.files).toSorted(),
            [...ran, 'nibuild-workflow.json', 'nibuild_workspace.json', 'ro-crate-metadata.json'].toSorted(),
        );
        assert.deepEqual(
            Object.keys(ofEditor.files).toSorted(),
            [...ran, 'nibuild_workspace.json', 'ro-crate-metadata.json'].toSorted(),
        );
        assert.deepEqual(JSON.parse(ofAgent.files['nibuild-workflow.json']), JSON.parse(JSON.stringify(byAgent)));
        const entities = ({ files }) => JSON.parse(files['ro-crate-metadata.json'])['@graph'];
        const isRevisionFile = (entity) => entity['@id'] === 'nibuild-workflow.json';
        assert.equal(entities(ofAgent).filter(isRevisionFile).length, 1);
        const withoutRevisionFile = entities(ofAgent)
            .filter((entity) => !isRevisionFile(entity))
            .map((entity) =>
                entity.hasPart
                    ? {
                          ...entity,
                          description: entity.description.replace('13 part(s)', '12 part(s)'),
                          hasPart: entity.hasPart.filter((part) => !isRevisionFile(part)),
                      }
                    : entity,
            );
        assert.deepEqual(withoutRevisionFile, entities(ofEditor));

        // The workspace file holds the same settings and step resources. The two differ in
        // what a canvas holds for a custom node beyond its steps, which a revision does not record.
        const workspaceOf = ({ files }) => JSON.parse(files['nibuild_workspace.json']);
        const steps = ({ boundaryNodes: _boundary, authoringDefinition: _definition, ...node }) => node;
        assert.deepEqual(workspaceOf(ofAgent).execution, asStored);
        assert.deepEqual(workspaceOf(ofEditor).execution, asStored);
        assert.deepEqual(workspaceOf(ofAgent).nodes.map(steps), workspaceOf(ofEditor).nodes.map(steps));
        assert.deepEqual(workspaceOf(ofAgent).nodes[0].resources, { cores: 4, memoryGB: 8 });
        assert.deepEqual(
            { ...workspaceOf(ofAgent), nodes: null },
            { ...workspaceOf(ofEditor), nodes: null },
            'nothing else differs',
        );

        // The settings are in what runs, which a crate made through the API did not have before.
        const script = ofAgent.files['run_workflow.sh'];
        for (const line of [
            "ON_UNFINISHED_RUN='restart'",
            'set +eu\nmodule load apptainer\nexport TMPDIR=/scratch/$USER\nset -eu\n',
            'export APPTAINER_CACHEDIR="/scratch/cache"',
            '    "--retryCount=2"',
            '    --stats',
            '    "--clean=onError"',
            '    "--logFile"',
            '    "run log.txt"',
            '"$HOME/study/out"',
            'export TOIL_SLURM_PARTITION="${TOIL_SLURM_PARTITION:-general}"',
            'export TOIL_SLURM_TIME="${TOIL_SLURM_TIME:-05:30:00}"',
            'export TOIL_SLURM_ARGS="--account=lab_a${TOIL_SLURM_ARGS:+ $TOIL_SLURM_ARGS}"',
            // The tag that the table pins is fetched by its build, the other by its tag.
            `'brainlife/fsl@sha256:${'ab12'.repeat(16)}'`,
            "'brainlife/fsl:6.0.4'",
        ]) {
            assert.ok(script.includes(line), 'run_workflow.sh: ' + line);
        }
        const exportedSteps = YAML.load(ofAgent.files['workflows/demo.cwl']).steps;
        assert.deepEqual(exportedSteps.bet_1.requirements.ResourceRequirement, { coresMin: 4, ramMin: 8192 });
        assert.deepEqual(exportedSteps.fast.requirements.ResourceRequirement, { coresMin: 2, ramMin: 512 });

        // With nothing set, the two crates agree as well, and differ from the ones above.
        const plainOfEditor = await fixtures.editorCrate(fixtures.workspace({ tags: picked }), { imageDigests: table });
        const plainOfAgent = await exportRevision(bare);
        for (const file of ran) assert.equal(plainOfAgent.files[file], plainOfEditor.files[file], file);
        assert.ok(!plainOfAgent.files['run_workflow.sh'].includes('# Setup commands'));
        assert.ok(script.includes('# Setup commands'));
        assert.ok(plainOfAgent.files['run_workflow.sh'].includes("ON_UNFINISHED_RUN='ask'"));
        assert.notEqual(plainOfAgent.files['workflows/demo.cwl'], ofAgent.files['workflows/demo.cwl']);
        assert.equal(workspaceOf(plainOfAgent).execution, undefined);
        assert.deepEqual(JSON.parse(plainOfAgent.files['nibuild-workflow.json']).execution, undefined);
    } finally {
        restore();
    }
    console.log('PASS a revision exports the crate that the editor exports for the same settings.');

    /* ── A workspace and its revisions stay in step ───────────────── */

    const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    /** Wait for what arrives from another tab. */
    async function until(check, what) {
        for (let tries = 0; tries < 400; tries++) {
            if (check()) return;
            await pause(5);
        }
        assert.fail('Waited two seconds and it did not happen: ' + what);
    }

    /**
     * A browser tab without React: the editor's open workspaces (the app's own reducer)
     * and its saved workflows, observed by the authoring layer the way main.jsx wires them.
     */
    function openTab({ workspaces = [], saved = [] } = {}) {
        let state = { workspaces, currentIndex: 0, history: {} };
        let entries = saved;
        const warnings = [];
        const downloads = [];
        const observe = () => authoring.observe(state.workspaces, entries);
        const dispatch = (action) => {
            state = workspaceReducer(state, action);
            observe();
        };
        const authoring = createBrowserWorkspaces({
            store: createRevisionStore(),
            warn: (message) => warnings.push(message),
            install(workflow, canvas, create, libraryOnly, installed = {}) {
                if (create || libraryOnly) {
                    const entry = {
                        id: workflow.workflowId,
                        name: workflow.name,
                        notes: workflow.notes,
                        kind: workflow.kind,
                        nodes: serializeNodes(canvas.nodes),
                        edges: serializeEdges(canvas.edges),
                        ...installed,
                    };
                    entries = entries.some((item) => item.id === entry.id)
                        ? entries.map((item) => (item.id === entry.id ? { ...item, ...entry } : item))
                        : [...entries, entry];
                }
                // The app installs a workspace at once (flushSync). A saved entry is a state update that follows.
                if (libraryOnly) queueMicrotask(observe);
                else dispatch({ type: 'INSTALL_AUTHORING_SNAPSHOT', workflow, canvas, create, settings: installed });
            },
        });
        channels.push(authoring.listen());
        observe();
        const api = (workspaceId, scoped) =>
            browserAPI(
                {
                    authoring,
                    workspaceId,
                    sharedDefinitions: new Map(),
                    grantedDatasets: new Map(),
                    onDownload: (blob, receipt, crateWarnings) => downloads.push({ blob, receipt, crateWarnings }),
                },
                scoped,
            );
        return {
            authoring,
            warnings,
            downloads,
            dispatch,
            workspace: (id) => state.workspaces.find((ws) => ws.id === id),
            entry: (id) => entries.find((item) => item.id === id),
            /** What an agent that is paired with the workspace calls. */
            agent: (workspaceId) => api(workspaceId, true),
            /** What a script of the page calls: window.niBuild.call. */
            page: (workspaceId) => api(workspaceId, false),
            /** How many undo steps the workspace has. */
            undoSteps: (id) => state.history[id]?.past.length || 0,
            marks: () => [state.workspaces.map((ws) => ws.syncVersion || 0), entries.length],
        };
    }
    /** Wait until the tabs have stored what they hold and show what is stored. */
    async function settled(...tabs) {
        let before;
        for (let round = 0; round < 200; round++) {
            await pause(5);
            const now = [];
            for (const tab of tabs) {
                const { items } = await tab.authoring.listWorkflows();
                now.push(
                    items.map((item) => [item.workflowId, item.revision]),
                    tab.marks(),
                );
            }
            const seen = JSON.stringify(now);
            if (seen === before) return;
            before = seen;
        }
        assert.fail('The tabs did not come to rest.');
    }

    // Reads what is stored, whatever a tab shows.
    const store = createRevisionStore();
    const canvasOf = (options) => {
        const { nodes, edges } = fixtures.workspace({ tags: picked, ...options });
        return { nodes, edges };
    };
    const shownStep = (tab, workspaceId, nodeId) =>
        tab.workspace(workspaceId).nodes.find((node) => node.id === nodeId).data;
    const edit = (workflowId, baseRevision, requestId, operations) => ({
        workflowId,
        baseRevision,
        requestId,
        operations,
    });

    // The editor to its revisions. A new workspace has no settings, which is recorded as such.
    const tabA = openTab({ workspaces: [{ id: 'w1', name: 'demo', ...canvasOf() }] });
    await settled(tabA);
    let stored = await store.get('w1');
    assert.equal(stored.workflow.revision, 1);
    assert.deepEqual(stored.execution, {});

    // The Execution tab is filled in. One value cannot be used yet, and one option has no value yet.
    const typed = {
        stepCores: 2,
        partition: 'general',
        stepTime: '90 minutes',
        toilOptions: [{ flag: '--retryCount', value: '' }],
    };
    tabA.dispatch({ type: 'UPDATE_EXECUTION', workspaceId: 'w1', execution: typed });
    await settled(tabA);
    stored = await store.get('w1');
    assert.equal(stored.workflow.revision, 2);
    assert.deepEqual(stored.execution, { stepCores: 2, partition: 'general' });
    assert.equal(tabA.workspace('w1').execution, typed, 'the tab keeps what was typed');
    // More of a value that cannot be used is not a new revision.
    const typedMore = { ...typed, stepTime: '90 minutes or so' };
    tabA.dispatch({ type: 'UPDATE_EXECUTION', workspaceId: 'w1', execution: typedMore });
    await settled(tabA);
    assert.equal((await store.get('w1')).workflow.revision, 2);
    // A step's cores and memory are written through the canvas.
    const { nodes: before, edges } = tabA.workspace('w1');
    const nodes = before.map((node) =>
        node.id === 'n1' ? { ...node, data: { ...node.data, resources: { cores: 4, memoryGB: '8 or so' } } } : node,
    );
    tabA.dispatch({ type: 'UPDATE_CURRENT_ITEMS', workspaceId: 'w1', newItems: { nodes, edges } });
    await settled(tabA);
    stored = await store.get('w1');
    assert.equal(stored.workflow.revision, 3);
    assert.deepEqual(nodeOf(stored.graph, 'n1').resources, { cores: 4 });

    // An agent's edits to the workspace. It reads what the editor set.
    const agent = tabA.agent('w1');
    const read = await agent('nibuild_get_workflow', { workflowId: 'w1' });
    conforms('get_workflow', read);
    assert.equal(read.workflow.revision, 3);
    assert.deepEqual(read.execution, { stepCores: 2, partition: 'general' });
    assert.deepEqual(nodeOf(read.graph, 'n1').resources, { cores: 4 });
    // The workflow as "Save as Workflow" would store it now, for what the Changes tab then lists.
    const savedThen = {
        name: 'demo',
        nodes: serializeNodes(tabA.workspace('w1').nodes),
        edges: serializeEdges(tabA.workspace('w1').edges),
        execution: settings.executionToSave(tabA.workspace('w1').execution),
    };
    assert.equal(computeWorkflowDiff(savedThen, tabA.workspace('w1')).hasDifferences, false);

    // It gives one step more memory. The settings are as they were, so the tab keeps what is being typed.
    const moreMemory = { op: 'put_node', node: { ...nodeOf(read.graph, 'n3'), resources: { memoryGB: 16 } } };
    let answer = await agent('nibuild_apply_edits', edit('w1', 3, 'a1', [moreMemory]));
    conforms('apply_edits', answer);
    assert.equal(answer.revision, 4);
    await settled(tabA);
    assert.deepEqual(shownStep(tabA, 'w1', 'n3').resources, { memoryGB: 16 });
    assert.deepEqual(shownStep(tabA, 'w1', 'n1').resources, { cores: 4, memoryGB: '8 or so' });
    assert.equal(tabA.workspace('w1').execution, typedMore);
    assert.equal((await store.get('w1')).workflow.revision, 4, 'showing the edit is not an edit');

    // It sets every execution setting. The Execution tab shows them, and the Changes tab lists them.
    const setAll = edit('w1', 4, 'a2', [{ op: 'set_execution', execution: asSent }]);
    answer = await agent('nibuild_apply_edits', setAll);
    assert.equal(answer.revision, 5);
    await settled(tabA);
    assert.deepEqual(tabA.workspace('w1').execution, asStored);
    assert.deepEqual((await agent('nibuild_get_workflow', { workflowId: 'w1' })).execution, asStored);
    assert.equal((await store.get('w1')).workflow.revision, 5);
    const changes = computeWorkflowDiff(savedThen, tabA.workspace('w1'));
    assert.deepEqual(
        changes.execution.map((row) => row.displayName),
        [
            'Default Memory (GB)',
            'Account',
            'Step Time Limit',
            'Results Folder',
            'Unfinished Run',
            'Setup Commands',
            'Environment',
            'Toil Options',
            'Other Toil Arguments',
        ],
    );
    assert.deepEqual(changes.execution[1], {
        property: 'account',
        displayName: 'Account',
        saved: null,
        current: 'lab_a',
    });
    assert.deepEqual(changes.execution[7].subChanges, [
        { key: '--retryCount', saved: null, current: '2' },
        { key: '--stats', saved: null, current: 'on' },
        { key: '--clean', saved: null, current: 'onError' },
    ]);
    assert.deepEqual(changes.nodes.modified, [
        {
            id: 'n3',
            name: 'siena',
            label: 'siena',
            savedLabel: 'siena',
            changes: [
                {
                    property: 'resources',
                    displayName: 'Resources',
                    subChanges: [{ key: 'memoryGB', saved: null, current: 16 }],
                },
            ],
        },
    ]);
    // The same request sent again is answered as before, without another revision.
    assert.equal((await agent('nibuild_apply_edits', setAll)).revision, 5);

    // The revision compiles and exports as the workspace in the editor does. The page
    // names the images by the builds that its copy of niBuild was built with.
    const viaApi = await agent('nibuild_compile_workflow', { workflowId: 'w1', revision: 5 });
    conforms('compile_workflow', viaApi);
    const previewed = buildCWLWorkflowObject(tabA.workspace('w1'));
    assert.deepEqual(viaApi.cwl, withExportedImages(previewed.wf, previewed.stepImages, readImageDigests(BUILT_WITH)));
    const pullOf = (cwl, step) => cwl.steps[step].hints.DockerRequirement.dockerPull;
    assert.equal(pullOf(previewed.wf, 'siena'), 'brainlife/fsl:latest');
    assert.equal(pullOf(viaApi.cwl, 'siena'), `brainlife/fsl@sha256:${'cd34'.repeat(16)}`);
    assert.equal(pullOf(viaApi.cwl, 'recon-all'), 'freesurfer/freesurfer:7.4.1');
    assert.deepEqual(asked(viaApi.cwl, 'bet_1'), { coresMin: 4, ramMin: 6144 });
    assert.deepEqual(asked(viaApi.cwl, 'siena'), { ramMin: 16384, coresMin: 2 });
    const restoreAgain = fixtures.servePublic();
    try {
        const receipt = await agent('nibuild_export_crate', { workflowId: 'w1', revision: 5 });
        conforms('export_crate', receipt);
        const [download] = tabA.downloads;
        assert.equal(download.receipt, receipt);
        const exported = await fixtures.crateFiles(download.blob);
        const fromEditor = await fixtures.editorCrate(tabA.workspace('w1'));
        for (const file of ran) assert.equal(exported[file], fromEditor.files[file], file);
        assert.deepEqual(download.crateWarnings, fromEditor.warnings);
        // What the agent was given as the compiled workflow is the workflow file of the crate.
        assert.deepEqual(viaApi.cwl, YAML.load(exported['workflows/demo.cwl']));
        assert.equal(viaApi.jobTemplate, exported['workflows/demo_job.yml']);
        assert.ok(exported['run_workflow.sh'].includes('--account=lab_a'));
        assert.deepEqual(JSON.parse(exported['nibuild-workflow.json']).execution, asStored);
    } finally {
        restoreAgain();
    }
    const viaDispatcher = await agent('nibuild_get_execution_options', { query: 'retryCount' });
    conforms('get_execution_options', viaDispatcher);
    assert.deepEqual(viaDispatcher, retries);

    // An edit that cannot be used is answered with its issues, and nothing of its batch is stored.
    const unusable = [
        { op: 'set_metadata', notes: 'Not applied' },
        { op: 'set_execution', execution: { stepCores: 0, env: [{ name: 'A B', value: '1' }] } },
    ];
    answer = await agent('nibuild_apply_edits', edit('w1', 5, 'a3', unusable));
    assert.equal(answer.error.code, 'INVALID_REQUEST');
    assert.deepEqual(located(answer.error.issues), {
        '/operations/1/execution/stepCores': 'A whole number from 1 to 1024.',
        '/operations/1/execution/env/0/name': 'Letters, digits and _, not starting with a digit.',
    });
    // The same edit past the check of the arguments: applying it refuses it too.
    await assert.rejects(
        tabA.authoring.applyEdits(edit('w1', 5, 'a4', unusable)),
        (error) =>
            error.code === 'INVALID_EXECUTION' &&
            error.issues.length === 2 &&
            error.issues[0].path === '/operations/1/execution/stepCores' &&
            error.issues[0].operationIndex === 1,
    );
    await settled(tabA);
    stored = await store.get('w1');
    assert.equal(stored.workflow.revision, 5);
    assert.equal(stored.workflow.notes, '');
    assert.deepEqual(stored.execution, asStored);
    assert.deepEqual(tabA.workspace('w1').execution, asStored);

    // A second tab opens the workspace as its own storage last held it, without any of this.
    const tabB = openTab({ workspaces: [{ id: 'w1', name: 'demo', ...canvasOf() }] });
    await settled(tabA, tabB);
    assert.deepEqual(tabB.workspace('w1').execution, asStored);
    assert.deepEqual(shownStep(tabB, 'w1', 'n1').resources, { cores: 4 });
    assert.deepEqual(shownStep(tabB, 'w1', 'n3').resources, { memoryGB: 16 });
    assert.equal((await store.get('w1')).workflow.revision, 5, 'the second tab stored nothing of its own');
    // A setting changed in the first tab shows in the second.
    tabA.dispatch({ type: 'UPDATE_EXECUTION', workspaceId: 'w1', execution: { ...asStored, partition: 'short' } });
    await until(() => tabB.workspace('w1').execution?.partition === 'short', 'the second tab shows the new partition');
    await settled(tabA, tabB);
    assert.deepEqual(tabB.workspace('w1').execution, { ...asStored, partition: 'short' });
    assert.equal((await store.get('w1')).workflow.revision, 6);
    // An agent paired in the second tab clears the settings. Both tabs show none, and neither writes its own back.
    answer = await tabB.agent('w1')(
        'nibuild_apply_edits',
        edit('w1', 6, 'b1', [{ op: 'set_execution', execution: {} }]),
    );
    assert.equal(answer.revision, 7);
    await until(() => tabA.workspace('w1').execution === undefined, 'the first tab shows that nothing is set');
    await settled(tabA, tabB);
    assert.equal(tabB.workspace('w1').execution, undefined);
    stored = await store.get('w1');
    assert.equal(stored.workflow.revision, 7);
    assert.deepEqual(stored.execution, {});
    assert.deepEqual(shownStep(tabA, 'w1', 'n3').resources, { memoryGB: 16 }, 'the step resources stay');
    // A tab whose own storage still has settings from before does not bring them back.
    const { nodes: current, edges: wires } = tabA.workspace('w1');
    const tabLate = openTab({
        workspaces: [{ id: 'w1', name: 'demo', nodes: current, edges: wires, execution: { partition: 'general' } }],
    });
    await settled(tabA, tabB, tabLate);
    assert.equal(tabLate.workspace('w1').execution, undefined);
    assert.equal((await store.get('w1')).workflow.revision, 7);
    console.log('PASS the editor, an agent and a second tab stay in step, through the API of the page.');

    // A change of the settings, the name or the notes leaves the graph as the canvas on screen
    // holds it. The editor keeps that canvas, with its undo steps.
    const tabU = openTab({ workspaces: [{ id: 'u1', name: 'undo', ...canvasOf() }] });
    await settled(tabU);
    // A canvas action, which is an undo step: one node is taken away.
    const allNodes = tabU.workspace('u1');
    tabU.dispatch({
        type: 'UPDATE_CURRENT_ITEMS',
        workspaceId: 'u1',
        newItems: { nodes: allNodes.nodes.filter((node) => node.id !== 'n2'), edges: allNodes.edges },
    });
    await settled(tabU);
    assert.equal((await store.get('u1')).workflow.revision, 2);
    assert.equal(tabU.undoSteps('u1'), 1);
    const canvasThen = tabU.workspace('u1');
    const drawnThen = canvasThen.syncVersion || 0;
    const canvasKept = (what) => {
        const now = tabU.workspace('u1');
        assert.equal(now.nodes, canvasThen.nodes, `${what}: the nodes on screen stay`);
        assert.equal(now.edges, canvasThen.edges, `${what}: the edges on screen stay`);
        assert.equal(now.syncVersion || 0, drawnThen, `${what}: the canvas is not drawnThen again`);
        assert.equal(tabU.undoSteps('u1'), 1, `${what}: the undo step stays`);
    };
    const settingsAgent = tabU.agent('u1');
    answer = await settingsAgent(
        'nibuild_apply_edits',
        edit('u1', 2, 'u-1', [{ op: 'set_execution', execution: { partition: 'general', stepCores: 2 } }]),
    );
    assert.equal(answer.revision, 3);
    await settled(tabU);
    assert.deepEqual(tabU.workspace('u1').execution, { partition: 'general', stepCores: 2 });
    canvasKept('after a change of the settings');
    answer = await settingsAgent(
        'nibuild_apply_edits',
        edit('u1', 3, 'u-2', [{ op: 'set_metadata', name: 'renamed', notes: 'A note.' }]),
    );
    assert.equal(answer.revision, 4);
    await settled(tabU);
    assert.equal(tabU.workspace('u1').name, 'renamed');
    assert.equal(tabU.workspace('u1').authoringNotes, 'A note.');
    canvasKept('after a change of the name and the notes');
    assert.equal((await store.get('u1')).workflow.revision, 4, 'showing these is not an edit');
    // A change of the graph replaces the canvas. Undo steps from before it are dropped.
    const graphThen = (await settingsAgent('nibuild_get_workflow', { workflowId: 'u1' })).graph;
    answer = await settingsAgent(
        'nibuild_apply_edits',
        edit('u1', 4, 'u-3', [{ op: 'put_node', node: { ...nodeOf(graphThen, 'n1'), resources: { cores: 2 } } }]),
    );
    assert.equal(answer.revision, 5);
    await settled(tabU);
    assert.deepEqual(shownStep(tabU, 'u1', 'n1').resources, { cores: 2 });
    assert.notEqual(tabU.workspace('u1').nodes, canvasThen.nodes);
    assert.equal(tabU.workspace('u1').syncVersion, drawnThen + 1);
    assert.equal(tabU.undoSteps('u1'), 0);
    assert.deepEqual(tabU.workspace('u1').execution, { partition: 'general', stepCores: 2 });
    assert.equal((await store.get('u1')).workflow.revision, 5);
    assert.deepEqual(tabU.warnings, []);
    console.log('PASS a change of the settings or the name by an agent leaves the canvas and its undo steps alone.');

    /* ── Revisions stored before the settings were recorded ───────── */

    // The build before this one stored neither `execution` nor `resources` in a revision,
    // while the editor's own storage held both.
    const olderGraph = d.fromCanvasGraph(canvasOf());
    const older = (workflowId, builderVersion = BUILDER_VERSION) => ({
        schemaVersion: 1,
        workflow: { ...summary(workflowId), builderVersion },
        graph: olderGraph,
    });
    await store.create(older('old1', 'the-build-before'));
    await store.create(older('old2'));
    await store.create(older('old3'));
    await store.create(older('old4'));
    await store.create(older('old5'));
    // In the last one, the editor's storage has another tool under an id that the revision uses.
    const otherTool = canvasOf().nodes.map((node) =>
        node.id === 'n3' ? fixtures.canvasNode('n3', 'fast', { resources: { cores: 3 } }) : node,
    );
    const kept = { partition: 'general', stepTime: '90 minutes' };
    const tabC = openTab({
        workspaces: [
            {
                id: 'old1',
                name: 'demo',
                ...canvasOf({ resources: { bet: { cores: 4 }, prepFast: { memoryGB: 0.5 } } }),
                execution: kept,
            },
            { id: 'old2', name: 'demo', ...canvasOf() },
            { id: 'old4', name: 'demo', ...canvasOf({ resources: { siena: { cores: 3 } } }) },
            { id: 'old5', name: 'demo', nodes: otherTool, edges: [] },
        ],
    });
    await settled(tabC);
    // What the editor holds stays, and the next revision records it.
    stored = await store.get('old1');
    assert.equal(stored.workflow.revision, 2);
    assert.deepEqual(stored.execution, { partition: 'general' });
    assert.deepEqual(nodeOf(stored.graph, 'n1').resources, { cores: 4 });
    assert.deepEqual(nodeOf(nodeOf(stored.graph, 'n4').graph, 'i2').resources, { memoryGB: 0.5 });
    assert.equal(tabC.workspace('old1').execution, kept);
    assert.deepEqual(shownStep(tabC, 'old1', 'n1').resources, { cores: 4 });
    assert.deepEqual(shownStep(tabC, 'old1', 'n4').internalNodes[1].resources, { memoryGB: 0.5 });
    // Step resources alone are recorded too.
    stored = await store.get('old4');
    assert.equal(stored.workflow.revision, 2);
    assert.deepEqual(nodeOf(stored.graph, 'n3').resources, { cores: 3 });
    assert.deepEqual(stored.execution, {});
    assert.deepEqual(shownStep(tabC, 'old4', 'n3').resources, { cores: 3 });
    // Resources go to the step they were set for, not to another tool that has its id.
    assert.equal(shownStep(tabC, 'old5', 'n3').label, 'siena');
    assert.ok(!('resources' in shownStep(tabC, 'old5', 'n3')));
    assert.equal((await store.get('old5')).workflow.revision, 1);
    // An editor that holds nothing makes no revision. The old one is served as having no settings.
    stored = await store.get('old2');
    assert.equal(stored.workflow.revision, 1);
    assert.ok(!Object.hasOwn(stored, 'execution'));
    const served = await tabC.agent('old2')('nibuild_get_workflow', { workflowId: 'old2' });
    conforms('get_workflow', served);
    assert.deepEqual(served.execution, {});
    // The first change is recorded like any other.
    const account = [{ op: 'set_execution', execution: { account: 'lab_b' } }];
    answer = await tabC.agent('old2')('nibuild_apply_edits', edit('old2', 1, 'c1', account));
    assert.equal(answer.revision, 2);
    await settled(tabC);
    assert.deepEqual((await store.get('old2')).execution, { account: 'lab_b' });
    assert.deepEqual(tabC.workspace('old2').execution, { account: 'lab_b' });
    // The request that created such a workflow, sent again, is still recognised as the same request.
    const createAgain = { workflowId: 'old3', name: 'demo', catalogVersion: CATALOG_VERSION, graph: olderGraph };
    answer = await tabC.page('old2')('nibuild_create_workflow', createAgain);
    assert.equal(answer.error, undefined, answer.error?.message);
    assert.equal(answer.revision, 1);
    answer = await tabC.page('old2')('nibuild_create_workflow', { ...createAgain, name: 'Another' });
    assert.equal(answer.error.code, 'WORKFLOW_EXISTS');
    await settled(tabC);
    // A change to its graph alone makes a revision that says "no settings", as every new revision does.
    const moved = [{ op: 'put_node', node: { ...nodeOf(olderGraph, 'n2'), position: { x: 40, y: 0 } } }];
    answer = await tabC.page('old2')('nibuild_apply_edits', edit('old3', 1, 'c2', moved));
    assert.equal(answer.revision, 2);
    assert.deepEqual((await store.get('old3')).execution, {});
    await settled(tabC);
    assert.equal(tabC.workspace('old3').execution, undefined);

    // A node that the revision does not have under its id (fMRIPrep, once stored as its steps) is
    // taken from the canvas, with its step resources.
    const pipeline = { label: 'fMRIPrep', parameters: { fd: 0.5 }, notes: 'As run in 2025', resources: { cores: 8 } };
    const folded = keepCanvasOnlyFields(
        { nodes: [{ id: 'p', data: { label: 'fMRIPrep', parameters: {}, notes: '' } }], edges: [] },
        { nodes: [{ id: 'p__anat' }, { id: 'p__func' }] },
        { nodes: [{ id: 'p', data: pipeline }] },
    );
    assert.deepEqual(folded.nodes[0].data, pipeline);

    // A workflow created with step resources shows them. One that cannot be used is refused where it is checked.
    const made = {
        workflowId: 'made1',
        name: 'Made',
        catalogVersion: CATALOG_VERSION,
        graph: { nodes: [{ id: 'a', kind: 'tool', toolId: 'bet', resources: { cores: 2 } }], edges: [], outputs: null },
    };
    answer = await tabC.page('old2')('nibuild_create_workflow', made);
    assert.equal(answer.revision, 1);
    await settled(tabC);
    assert.deepEqual(shownStep(tabC, 'made1', 'a').resources, { cores: 2 });
    assert.deepEqual((await store.get('made1')).execution, {});
    const madeWrong = structuredClone({ ...made, workflowId: 'made2' });
    madeWrong.graph.nodes[0].resources = { cores: 0 };
    answer = await tabC.page('old2')('nibuild_create_workflow', madeWrong);
    assert.equal(answer.error.code, 'INVALID_REQUEST');
    assert.equal(answer.error.issues[0].path, '/graph/nodes/0/resources/cores');
    await assert.rejects(
        tabC.authoring.createWorkflow(madeWrong),
        (error) => error.code === 'INVALID_GRAPH' && error.issues[0].path === '/graph/nodes/0/resources/cores',
    );
    await assert.rejects(store.get('made2'), (error) => error.code === 'WORKFLOW_NOT_FOUND');

    // A saved workflow that is not open is kept in step the same way.
    const entry = {
        id: 'e1',
        name: 'Saved',
        kind: 'workflow',
        notes: '',
        nodes: serializeNodes(canvasOf({ resources: { siena: { cores: 3 } } }).nodes),
        edges: [],
        execution: { partition: 'general' },
    };
    const tabD = openTab({ saved: [entry] });
    await settled(tabD);
    stored = await store.get('e1');
    assert.deepEqual(stored.execution, { partition: 'general' });
    assert.deepEqual(nodeOf(stored.graph, 'n3').resources, { cores: 3 });
    const page = tabD.page('e1');
    answer = await page(
        'nibuild_apply_edits',
        edit('e1', 1, 'e-1', [
            { op: 'set_execution', execution: { account: 'lab_b' } },
            { op: 'put_node', node: { ...nodeOf(stored.graph, 'n1'), resources: { memoryGB: 2 } } },
        ]),
    );
    assert.equal(answer.revision, 2);
    await settled(tabD);
    assert.deepEqual(tabD.entry('e1').execution, { account: 'lab_b' });
    assert.deepEqual(tabD.entry('e1').nodes.find((node) => node.id === 'n1').resources, { memoryGB: 2 });
    assert.deepEqual(tabD.entry('e1').nodes.find((node) => node.id === 'n3').resources, { cores: 3 });
    answer = await page('nibuild_apply_edits', edit('e1', 2, 'e-2', [{ op: 'set_execution', execution: {} }]));
    assert.equal(answer.revision, 3);
    await settled(tabD);
    assert.equal(tabD.entry('e1').execution, undefined);
    assert.equal((await store.get('e1')).workflow.revision, 3);

    for (const tab of [tabA, tabB, tabLate, tabC, tabD]) assert.deepEqual(tab.warnings, []);
    console.log('PASS revisions stored before the settings were recorded keep what the editor holds.');
} finally {
    for (const close of channels) close();
    await server.close();
}
