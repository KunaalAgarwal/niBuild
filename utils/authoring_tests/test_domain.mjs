import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import Ajv from 'ajv';
import { createServer } from 'vite';
import YAML from 'js-yaml';

// Load the same browser modules and Vite constants that the canvas uses.
const server = await createServer({
    server: { middlewareMode: true, hmr: { server: createHttpServer() }, watch: null },
    appType: 'custom',
});
try {
    const load = (module) => server.ssrLoadModule('/src/' + module + '.js');
    const d = await load('authoring/domain');
    const { TOOL_ANNOTATIONS } = await load('utils/toolAnnotations');
    const parser = await load('utils/cwlParser');
    for (const { cwlPath } of Object.values(TOOL_ANNOTATIONS)) {
        if (!cwlPath) continue;
        const wrapper = YAML.load(readFileSync('public/' + cwlPath, 'utf8'));
        parser._injectParsedForTest(cwlPath, parser._parseCWLDocumentForTest(wrapper, cwlPath));
    }
    (await load('utils/toolRegistry')).invalidateMergeCache();
    const snapshot = (g) => ({
        workflow: {
            workflowId: 'test',
            revision: 1,
            catalogVersion: 'catalog',
            builderVersion: 'builder',
            name: 'Test',
        },
        graph: d.normalizeGraph(g),
    });
    const address = (nodeId, port) => ({ nodeId, port });
    const connection = (a, b, c, e) => ({ source: address(a, b), target: address(c, e) });
    const s = snapshot();
    const edits = [
        { op: 'put_node', node: { id: 't1', kind: 'input' } },
        {
            op: 'put_node',
            node: { id: 'extract', kind: 'tool', toolId: 'bet', parameters: { frac: 0.5, output: 'brain' } },
        },
        { op: 'connect', ...connection('t1', 'data', 'extract', 'input') },
        { op: 'select_outputs', outputs: [address('extract', 'brain_extraction')] },
    ];
    s.graph = d.applyEdits(s, edits).graph;
    const c = d.compileWorkflow(s);
    assert.deepEqual(c.stepIds, { extract: 'bet' });
    assert.deepEqual(d.validateWorkflow(s).runtimeInputs, ['input']);
    assert.equal(c.cwl.outputs.brain_extraction.outputSource, 'bet/brain_extraction');
    assert.equal(YAML.load(c.jobTemplate).frac, 0.5);
    assert.deepEqual(d.applyEdits(s, [edits[2]]).graph, s.graph);
    assert.throws(
        () => d.applyEdits(s, [{ op: 'set_parameters', nodeId: 'extract', values: { frac: 3 }, unset: [] }]),
        /0.*1/,
    );
    assert.equal(s.graph.nodes[1].parameters.frac, 0.5);
    for (const [nodeId, port, code] of [
        ['extract', 'unknown_output', 'UNKNOWN_PORT'],
        ['missing', 'brain_extraction', 'UNKNOWN_NODE'],
    ]) {
        assert.throws(
            () => d.applyEdits(s, [{ op: 'select_outputs', outputs: [address(nodeId, port)] }]),
            (e) =>
                e.issues.some(
                    (i) => i.code === code && i.nodeId === nodeId && i.port === port && i.operationIndex === 0,
                ),
        );
    }
    const beforeFailure = structuredClone(s.graph);
    assert.throws(
        () =>
            d.applyEdits(s, [
                { op: 'set_parameters', nodeId: 'extract', values: { output: 'changed' }, unset: [] },
                { op: 'set_parameters', nodeId: 'extract', values: { frac: 1.1 }, unset: [] },
            ]),
        (e) =>
            e.code === 'INVALID_GRAPH' &&
            e.issues.some((i) => i.nodeId === 'extract' && i.port === 'frac' && i.operationIndex === 1),
    );
    assert.deepEqual(s.graph, beforeFailure);
    const expressions = snapshot({
        nodes: [
            {
                id: 'a',
                kind: 'tool',
                toolId: 'bet',
                expressions: { frac: 'self / 2' },
                whenExpression: 'inputs.output !== null',
            },
        ],
        edges: [],
        outputs: null,
    });
    const exprStep = d.compileWorkflow(expressions).cwl.steps.bet;
    assert.equal(exprStep.in.frac.valueFrom, '$(self / 2)');
    assert.equal(exprStep.when, '$(inputs.output !== null)');
    const badRecord = snapshot({
        nodes: [{ id: 'a', kind: 'tool', toolId: 'bet', parameters: { exclusive: { robust: 'false' } } }],
        edges: [],
        outputs: null,
    });
    assert.ok(
        d.validateWorkflow(badRecord).issues.some((i) => i.code === 'INVALID_PARAMETER' && i.port === 'exclusive'),
    );
    const multiScalar = snapshot({
        nodes: ['a', 'b', 'c'].map((id) => ({ id, kind: 'tool', toolId: 'bet' })),
        connections: ['a', 'b'].map((id) => connection(id, 'brain_extraction', 'c', 'input')),
        outputs: null,
    });
    assert.ok(
        d
            .validateWorkflow(multiScalar)
            .issues.some((i) => i.code === 'MULTIPLE_SOURCES' && i.nodeId === 'c' && i.port === 'input'),
    );
    assert.throws(
        () => d.compileWorkflow(multiScalar),
        (e) => e.code === 'VALIDATION_FAILED',
    );
    multiScalar.graph.nodes[2].scatterInputs = ['input'];
    assert.ok(d.validateWorkflow(multiScalar).valid);
    const requiresScatter = snapshot({
        nodes: ['a', 'b'].map((id) => ({ id, kind: 'tool', toolId: 'bet' })),
        connections: [connection('a', 'brain_registration', 'b', 'input')],
        outputs: null,
    });
    assert.ok(
        d.validateWorkflow(requiresScatter).issues.some((i) => i.code === 'SCATTER_REQUIRED' && i.nodeId === 'b'),
    );
    const canvasSnapshot = snapshot(d.fromCanvasGraph(d.toCanvasGraph(s.graph)));
    assert.deepEqual(d.compileWorkflow(canvasSnapshot).cwl, c.cwl);

    const viaCrate = snapshot({
        nodes: [
            {
                id: 'study',
                kind: 'bids',
                selections: { T1w: { datatype: 'anat', suffix: 'T1w', subjects: 'all', sessions: 'all' } },
            },
            { id: 'mni', kind: 'template', templateId: 'mni152_t1_1mm' },
            {
                id: 'preprocess',
                kind: 'custom',
                name: 'Extract and register',
                definition: { workflowId: 'er', revision: 1, catalogVersion: 'catalog' },
                graph: {
                    nodes: [
                        { id: 'brain', kind: 'tool', toolId: 'bet', parameters: { output: 'brain', frac: 0.55 } },
                        { id: 'register', kind: 'tool', toolId: 'flirt' },
                    ],
                    connections: [connection('brain', 'brain_extraction', 'register', 'input')],
                    outputs: null,
                },
            },
            { id: 'post', kind: 'tool', toolId: 'bet' },
        ],
        connections: [
            connection('study', 'T1w', 'preprocess', 'brain/input'),
            connection('mni', 'mni152_t1_1mm', 'preprocess', 'register/reference'),
            connection('preprocess', 'register/registered_image', 'post', 'input'),
        ],
        outputs: [address('post', 'brain_extraction')],
    });
    const stale = structuredClone(viaCrate);
    stale.graph.nodes.find((n) => n.kind === 'custom').definition.catalogVersion = 'older-catalog';
    assert.ok(
        d
            .validateWorkflow(stale)
            .issues.some((item) => item.code === 'VERSION_UNAVAILABLE' && item.nodePath === 'preprocess'),
    );
    const cc = d.compileWorkflow(viaCrate);
    assert.equal(Object.keys(cc.cwl.steps).length, 3);
    assert.equal(cc.cwl.steps[cc.stepIds['preprocess/brain']].scatter, 'input');
    assert.equal(cc.cwl.steps[cc.stepIds['preprocess/register']].in.reference, 'mni152_t1_1mm');
    assert.equal(
        d.getNodePorts(viaCrate, 'preprocess').inputs.find((p) => p.port === 'register/input').internallyWired,
        true,
    );
    assert.deepEqual(d.compileWorkflow(snapshot(d.fromCanvasGraph(d.toCanvasGraph(viaCrate.graph)))).cwl, cc.cwl);

    const pipeline = snapshot({
        nodes: [{ id: 'prep', kind: 'pipeline', pipelineId: 'fmriprep' }],
        edges: [],
        outputs: null,
    });
    const issues = d.validateWorkflow(pipeline).issues;
    assert.ok(issues.some((i) => i.code === 'PIPELINE_GAP'));
    assert.ok(issues.some((i) => i.code === 'UNKNOWN_PORT' && i.port === 'out_file'));
    const expanded = d.applyEdits(pipeline, [{ op: 'expand_pipeline', nodeId: 'prep' }]).graph;
    assert.ok(expanded.nodes.some((n) => n.kind === 'pipeline_gap'));
    assert.ok(expanded.edges.every((e) => e.pipelineOrigin));
    const { tools } = await load('authoring/tools');
    const ajv = new Ajv({ logger: false });
    const validators = new Map(tools.map((t) => [t.name, ajv.compile(t.outputSchema)]));
    function conforms(name, result) {
        const validate = validators.get('nibuild_' + name);
        assert.ok(validate(JSON.parse(JSON.stringify(result))), name + ': ' + ajv.errorsText(validate.errors));
    }
    const catalog = async (name, args = {}) => {
        const result = await d.catalogOperation('nibuild_' + name, args, { checkAsset: () => true });
        conforms(name, result);
        return result;
    };
    const bet = await catalog('get_tool', { toolId: 'bet' });
    assert.deepEqual(bet.inputs.input.type, 'File');
    assert.equal(bet.inputs.input.required, true);
    assert.equal(bet.inputs.output.type, 'string');
    assert.deepEqual(bet.inputs.frac.type, ['null', 'double']);
    assert.equal(bet.inputs.frac.required, false);
    assert.equal(Object.hasOwn(bet.inputs.frac, 'default'), false);
    assert.deepEqual(bet.inputs.frac.bounds, [0, 1]);
    assert.deepEqual(bet.outputs.brain_extraction.type, ['null', 'File']);
    assert.equal(bet.outputs.brain_mask.requires, 'mask');
    for (const [toolId, param, expected] of [
        ['susan', 'n_usans', 0],
        ['bianca', 'output_name', 'bianca_output'],
        ['3dDeconvolve', 'stim_times', []],
    ])
        assert.deepEqual((await catalog('get_tool', { toolId })).inputs[param].default, expected);
    const { outputChoices, initialOutputChoices } = await load('authoring/outputChoices');
    const custom = d.toCanvasGraph(viaCrate.graph).nodes.find((n) => n.id === 'preprocess');
    const group = { nodeId: custom.id, outputs: outputChoices(custom) };
    const chosen = { 'preprocess/register/registered_image': true };
    const selected = initialOutputChoices([group], chosen);
    assert.ok(!selected['preprocess/brain/brain_extraction']);
    assert.deepEqual(
        Object.keys(selected).filter((k) => selected[k]),
        Object.keys(chosen),
    );
    for (const item of (await catalog('list_tools')).items) await catalog('get_tool', { toolId: item.toolId });
    for (const item of (await catalog('list_templates')).items)
        await catalog('get_template', { templateId: item.templateId });
    for (const item of (await catalog('list_pipelines')).items)
        await catalog('get_pipeline', { pipelineId: item.pipelineId });
    const structure = {
        subjects: {
            'sub-01': {
                sessions: {
                    _nosession: {
                        anat: [
                            { suffix: 'T1w', entities: { sub: '01' }, relativePath: 'sub-01/anat/sub-01_T1w.nii.gz' },
                        ],
                    },
                },
            },
        },
    };
    const dataset = { datasetId: 'study', datasetName: 'study', bidsVersion: '1.9.0', structure };
    const ctx = {
        datasets: [dataset],
        roots: [{ rootId: 'root', label: 'Study data' }],
        registerDataset: async () => dataset,
    };
    const bids = async (name, args) => {
        const value = await d.bidsOperation('nibuild_' + name, args, ctx);
        conforms(name, value);
        return value;
    };
    await bids('list_bids_datasets', {});
    await bids('register_bids_dataset', { rootId: 'root', relativePath: '.' });
    await bids('get_bids_inventory', { datasetId: 'study', includeStructure: true });
    const preview = await bids('preview_bids', { datasetId: 'study', selections: viaCrate.graph.nodes[0].selections });
    assert.equal(preview.counts.T1w, 1);
    conforms('get_node_ports', d.getNodePorts(viaCrate, 'preprocess'));
    conforms('validate_workflow', d.validateWorkflow(viaCrate));
    conforms('validate_workflow', d.validateWorkflow(pipeline));
    conforms('compile_workflow', cc);
    const { buildCWLWorkflowObject } = await load('hooks/buildWorkflow');
    const fixtures = 'utils/workflow_tests/fixtures/';
    for (const name of readdirSync(fixtures).filter((file) => file.endsWith('.json'))) {
        const original = JSON.parse(readFileSync(fixtures + name, 'utf8'));
        const sample = snapshot(d.fromCanvasGraph(original));
        const report = d.validateWorkflow(sample);
        assert.ok(report.valid, name + ': ' + JSON.stringify(report.issues.filter((i) => i.severity === 'error')));
        assert.deepEqual(d.compileWorkflow(sample).cwl, buildCWLWorkflowObject(original).wf, name);
    }
    const pair = snapshot({
        nodes: [
            { id: 'a', kind: 'bids' },
            { id: 'b', kind: 'bids' },
            { id: 'qc1', kind: 'tool', toolId: 'mriqc' },
            { id: 'qc2', kind: 'tool', toolId: 'mriqc' },
        ],
        connections: [
            connection('a', 'bids_directory', 'qc1', 'bids_dir'),
            connection('b', 'bids_directory', 'qc2', 'bids_dir'),
        ],
        outputs: null,
    });
    const legacy = d.toCanvasGraph(pair.graph);
    legacy.nodes[0].data.bidsSelections = {
        selections: { bids_directory: { datatype: 'anat', suffix: 'T1w', subjects: 'all', sessions: 'all' } },
    };
    legacy.nodes.push({ id: 't', data: { label: 'bet' } });
    legacy.edges.push({
        id: 'old',
        source: 'a',
        target: 't',
        data: { mappings: [{ sourceOutput: 'bids_directory', targetInput: 'input' }] },
    });
    const imported = d.fromCanvasGraph(legacy);
    assert.equal(imported.edges.find((e) => e.id === 'old').mappings[0].sourceOutput, 'selection/bids_directory');
    assert.equal(imported.edges.find((e) => e.target === 'qc1').mappings[0].sourceOutput, 'bids_directory');
    const multi = d.compileWorkflow(pair);
    assert.equal(new Set(multi.inputBindings.map((b) => b.inputName)).size, 2);
    for (const [i, b] of multi.inputBindings.entries()) {
        assert.deepEqual(multi.cwl.inputs[b.inputName], { type: 'Directory' });
        const step = multi.cwl.steps[multi.stepIds['qc' + (i + 1)]];
        assert.equal(step.in.bids_dir, b.inputName);
        assert.equal(step.scatter, undefined);
    }

    // The editor keeps pipeline data on canvas nodes that the authoring graph does not hold.
    // A canvas written back from a revision must keep it.
    const { keepCanvasOnlyFields } = await load('authoring/browserWorkspaces');
    const { canonicalJSON } = await load('authoring/revisionStore');
    const { expandPipeline, collapsePipelines } = await load('utils/pipelineGraph');
    const { serializeNodes, deserializeNode } = await load('utils/workflowDiff');
    const { getPipelineDefinition, getDefaultPipelineOptions } = await load('data/pipelineDefinitions');
    const definition = getPipelineDefinition('fmriprep');
    const canvasNode = (id, data) => ({ id, type: 'default', position: { x: 0, y: 0 }, data });
    const toolNode = (id, label, parameters = {}) =>
        canvasNode(id, { label, isDummy: false, parameters, dockerVersion: 'latest' });
    const wrapper = canvasNode('prep', {
        label: definition.name,
        isPipeline: true,
        pipelineId: 'fmriprep',
        pipelineOptions: getDefaultPipelineOptions(definition),
        isDummy: false,
        parameters: '',
        dockerVersion: 'latest',
    });
    const opened = expandPipeline(serializeNodes([wrapper])[0], [], { after: null }); // the editor's Expand
    const openCanvas = {
        nodes: [...opened.nodes.map(deserializeNode), toolNode('other', 'bet')],
        edges: [...opened.edges, ...opened.innerEdges],
    };
    const openGraph = d.fromCanvasGraph(openCanvas);
    const gaps = openGraph.nodes.filter((n) => n.kind === 'pipeline_gap');
    assert.equal(gaps.length, 13);
    assert.ok(gaps.every((n) => n.id === 'prep__' + n.stepId)); // read by exact step id, not by label
    const stepEdit = {
        op: 'set_parameters',
        nodeId: 'prep__anat_denoise_t1w',
        values: { shrink_factor: 2 },
        unset: [],
    };
    const otherEdit = { op: 'set_parameters', nodeId: 'other', values: { frac: 0.4 }, unset: [] };
    const editedOpen = d.applyEdits(snapshot(openGraph), [otherEdit, stepEdit]).graph;
    const keptOpen = keepCanvasOnlyFields(d.toCanvasGraph(editedOpen), editedOpen, openCanvas);
    assert.equal(keptOpen.nodes.filter((n) => n.data.pipelineMember).length, opened.nodes.length);
    assert.equal(canonicalJSON(d.fromCanvasGraph(keptOpen)), canonicalJSON(editedOpen));
    // The editor's Collapse still gathers the steps, with the agent's edit inside the pipeline.
    const closed = collapsePipelines(serializeNodes(keptOpen.nodes), keptOpen.edges, { only: 'prep' }).nodes;
    assert.deepEqual(closed.map((n) => n.id).sort(), ['other', 'prep']);
    const closedCanvas = { nodes: closed.map(deserializeNode), edges: [] };
    const editedStep = (node) => node.data.pipelineGraph?.nodes.find((step) => step.id === 'anat_denoise_t1w');
    assert.equal(editedStep(closedCanvas.nodes.find((n) => n.id === 'prep')).parameters.shrink_factor, 2);
    const writtenBack = (operation) => {
        const next = d.applyEdits(snapshot(d.fromCanvasGraph(closedCanvas)), [operation]).graph;
        return keepCanvasOnlyFields(d.toCanvasGraph(next), next, closedCanvas).nodes.find((n) => n.id === 'prep');
    };
    assert.equal(editedStep(writtenBack({ ...otherEdit, values: { frac: 0.6 } })).parameters.shrink_factor, 2);
    // Edited steps belong to the options they were made under.
    const reoptioned = writtenBack({ op: 'set_parameters', nodeId: 'prep', values: { freesurfer: false }, unset: [] });
    assert.equal(reoptioned.data.pipelineOptions.freesurfer, false);
    assert.equal(editedStep(reoptioned), undefined);

    // Every configured Output node counts, in the editor's compiler and in this one.
    const sinkNode = (id, selectedOutputs) =>
        canvasNode(id, { label: 'Output', isDummy: true, isOutputNode: true, selectedOutputs });
    const twoSinks = {
        nodes: [
            toolNode('one', 'bet', { output: 'one' }),
            toolNode('two', 'bet', { output: 'two', mask: true }),
            sinkNode('first', { 'one/brain_extraction': true }),
            sinkNode('second', { 'two/brain_mask': true }),
        ],
        edges: [],
    };
    const bothSinks = snapshot(d.fromCanvasGraph(twoSinks));
    assert.equal(Object.keys(d.compileWorkflow(bothSinks).cwl.outputs).length, 2);
    assert.deepEqual(d.compileWorkflow(bothSinks).cwl, buildCWLWorkflowObject(twoSinks).wf);
    // select_outputs still exports exactly what it was given.
    const request = { op: 'select_outputs', outputs: [address('two', 'brain_extraction')] };
    const exact = snapshot(d.applyEdits(bothSinks, [request]).graph);
    assert.deepEqual(
        Object.values(d.compileWorkflow(exact).cwl.outputs).map((output) => output.outputSource),
        ['bet_2/brain_extraction'],
    );
    assert.deepEqual(d.compileWorkflow(exact).cwl, buildCWLWorkflowObject(d.toCanvasGraph(exact.graph)).wf);
    // The output of a step inside a custom node has one name in both compilers.
    const nestedRequest = { op: 'select_outputs', outputs: [address('preprocess', 'register/registered_image')] };
    const nested = d.applyEdits(viaCrate, [nestedRequest]).graph;
    const nestedOutputs = buildCWLWorkflowObject(d.toCanvasGraph(nested)).wf.outputs;
    assert.deepEqual(
        Object.values(nestedOutputs).map((output) => output.outputSource),
        ['flirt/registered_image'],
    );
    assert.deepEqual(nestedOutputs, d.compileWorkflow(snapshot(nested)).cwl.outputs);
    console.log(
        'PASS: BET, transactional graph edits, GUI round trips, composite BIDS/template compilation, pipeline diagnostics, pipeline steps kept on the canvas and combined Output nodes.',
    );
} finally {
    await server.close();
}
