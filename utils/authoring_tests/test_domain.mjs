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

    // fMRIPrep is an ordinary tool: one step, a single call of its container.
    const prepared = snapshot({
        nodes: [{ id: 'prep', kind: 'tool', toolId: 'fmriprep' }],
        edges: [],
        outputs: null,
    });
    const direct = d.compileWorkflow(prepared);
    assert.deepEqual(direct.stepIds, { prep: 'fmriprep' });
    assert.deepEqual(Object.keys(direct.cwl.steps), ['fmriprep']);
    assert.equal(direct.cwl.steps.fmriprep.run, '../cwl/fmriprep/fmriprep.cwl');
    // A step runs the image tag its tool's CWL file names, unless another is picked on the node.
    assert.equal(direct.cwl.steps.fmriprep.hints.DockerRequirement.dockerPull, 'nipreps/fmriprep:25.2.8');
    const { getToolConfigSync } = await load('utils/toolRegistry');
    const { dockerTagFor, dockerTagChoices } = await load('utils/cwlConstants');
    const reconAll = getToolConfigSync('recon-all');
    assert.equal(reconAll.dockerTag, '7.4.1');
    assert.equal(getToolConfigSync('bet').dockerTag, 'latest');
    for (const [picked, tool, tag] of [
        [undefined, reconAll, '7.4.1'],
        ['latest', reconAll, '7.4.1'], // what a node holds when no tag was picked
        ['8.1.0', reconAll, '8.1.0'],
        ['latest', getToolConfigSync('bet'), 'latest'],
        ['6.0.4', getToolConfigSync('bet'), '6.0.4'],
        [undefined, getToolConfigSync('bedpostx'), '6.0.4-patched2'],
        [undefined, getToolConfigSync('amico_noddi'), '0.1.2'],
        ['latest', null, 'latest'],
    ])
        assert.equal(dockerTagFor(picked, tool), tag);
    // The picker offers `latest` only where the tool's file names it.
    assert.ok(dockerTagChoices(getToolConfigSync('bet')).includes('latest'));
    for (const name of ['recon-all', 'bedpostx', 'amico_noddi', 'fmriprep']) {
        const tool = getToolConfigSync(name);
        assert.ok(!dockerTagChoices(tool).includes('latest'), name);
        assert.ok(dockerTagChoices(tool).includes(tool.dockerTag), name);
    }
    assert.ok(dockerTagChoices(getToolConfigSync('antsRegistration')).includes('2.6.5-notshared'));
    const tagged = (toolId, dockerVersion) =>
        snapshot({
            nodes: [{ id: 'step', kind: 'tool', toolId, ...(dockerVersion ? { dockerVersion } : {}) }],
            edges: [],
            outputs: null,
        });
    const pulled = (toolId, dockerVersion) =>
        Object.values(d.compileWorkflow(tagged(toolId, dockerVersion)).cwl.steps)[0].hints.DockerRequirement.dockerPull;
    const floating = (toolId, dockerVersion) =>
        d.validateWorkflow(tagged(toolId, dockerVersion)).issues.some((i) => i.code === 'FLOATING_CONTAINER_TAG');
    assert.equal(pulled('mri_convert'), 'freesurfer/freesurfer:7.4.1');
    assert.equal(pulled('mri_convert', 'latest'), 'freesurfer/freesurfer:7.4.1');
    assert.equal(pulled('mri_convert', '8.1.0'), 'freesurfer/freesurfer:8.1.0');
    assert.equal(pulled('bet'), 'brainlife/fsl:latest');
    assert.equal(pulled('bet', '6.0.4'), 'brainlife/fsl:6.0.4');
    // The warning about a tag that can change is for `latest` only.
    assert.equal(floating('bet'), true);
    assert.equal(floating('bet', '6.0.4'), false);
    assert.equal(floating('mri_convert'), false);
    assert.equal(floating('fmriprep'), false);
    assert.deepEqual(
        d.getNodePorts(prepared, 'prep').outputs.map((p) => p.port),
        ['output_directory', 'log'],
    );
    const wiredPrepared = snapshot({
        nodes: [viaCrate.graph.nodes[0], prepared.graph.nodes[0]],
        connections: [connection('study', 'bids_directory', 'prep', 'bids_dir')],
        outputs: [address('prep', 'output_directory')],
    });
    const wiredCwl = d.compileWorkflow(wiredPrepared).cwl;
    assert.equal(wiredCwl.steps.fmriprep.in.bids_dir, 'bids_directory');
    assert.equal(wiredCwl.steps.fmriprep.scatter, undefined);
    assert.equal(wiredCwl.outputs.output_directory.outputSource, 'fmriprep/output_directory');
    // It cannot be expanded into steps.
    assert.throws(() => d.applyEdits(prepared, [{ op: 'expand_pipeline', nodeId: 'prep' }]), /Unknown edit/);
    // A revision stored while fMRIPrep was a pipeline node reads as that tool node: its
    // options as parameters, and the steps of an expanded pipeline as the one node they came from.
    const wire = (sourceOutput, targetInput) => ({ sourceOutput, targetInput });
    const pipelineEra = {
        nodes: [
            viaCrate.graph.nodes[0],
            {
                id: 'prep',
                kind: 'pipeline',
                pipelineId: 'fmriprep',
                options: {
                    freesurfer: false,
                    cifti_output: '91k',
                    skull_strip_mode: 'skip',
                    slice_timing: false,
                    sdc_method: 'syn',
                    output_spaces: ['MNI152NLin6Asym', 'fsaverage'],
                },
                notes: 'Kept',
            },
            { id: 'open__anat_conform', kind: 'tool', toolId: 'mri_convert', stage: 'Anatomical' },
            {
                id: 'open__anat_template',
                kind: 'pipeline_gap',
                pipelineId: 'fmriprep',
                stepId: 'anat_template',
                stage: 'Anatomical',
            },
        ],
        edges: [
            { id: 'e1', source: 'study', target: 'prep', mappings: [wire('bids_directory', 'bids_dir')] },
            {
                id: 'open__e1',
                source: 'open__anat_conform',
                target: 'open__anat_template',
                mappings: [wire('out_file', 'in_file')],
                pipelineOrigin: { pipelineId: 'fmriprep', wrapperId: 'open', edgeId: 'e1' },
            },
        ],
        outputs: [address('prep', 'output_directory'), address('open__anat_conform', 'out_file')],
    };
    const stored = snapshot(pipelineEra);
    const carried = {
        output_spaces: ['MNI152NLin6Asym', 'fsaverage'],
        cifti_output: '91k',
        fs_no_reconall: true,
        skull_strip_t1w: 'skip',
        ignore: ['slicetiming'],
    };
    assert.deepEqual(stored.graph.nodes.slice(1), [
        { id: 'prep', kind: 'tool', toolId: 'fmriprep', notes: 'Kept', parameters: carried },
        { id: 'open', kind: 'tool', toolId: 'fmriprep' },
    ]);
    assert.deepEqual(
        stored.graph.edges.map((e) => e.id),
        ['e1'],
    );
    assert.deepEqual(stored.graph.outputs, [address('prep', 'output_directory')]);
    // The fmriprep tool takes each carried parameter, and they reach the job file.
    assert.deepEqual(
        d.applyEdits(stored, [{ op: 'set_parameters', nodeId: 'prep', values: carried, unset: [] }]).graph,
        stored.graph,
    );
    const storedJob = YAML.load(
        d.compileWorkflow(snapshot({ ...stored.graph, nodes: stored.graph.nodes.slice(0, 2) })).jobTemplate,
    );
    for (const [name, value] of Object.entries(carried)) assert.deepEqual(storedJob[name], value);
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
    // The pipeline operations are gone from the catalog and from the tool list.
    for (const name of ['nibuild_list_pipelines', 'nibuild_get_pipeline']) {
        await assert.rejects(d.catalogOperation(name, {}, { checkAsset: () => true }), /Unknown catalog operation/);
        assert.ok(!tools.some((tool) => tool.name === name));
    }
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
    conforms('validate_workflow', d.validateWorkflow(prepared));
    conforms('validate_workflow', d.validateWorkflow(stored));
    conforms('get_node_ports', d.getNodePorts(prepared, 'prep'));
    // The contract allows the graph as it is read, and not as it was stored.
    const { $defs } = tools.find((tool) => tool.name === 'nibuild_get_workflow').outputSchema;
    const allowedGraph = ajv.compile({ $ref: '#/$defs/Graph', $defs });
    assert.ok(allowedGraph(JSON.parse(JSON.stringify(stored.graph))), ajv.errorsText(allowedGraph.errors));
    assert.ok(!allowedGraph(JSON.parse(JSON.stringify(pipelineEra))));
    conforms('compile_workflow', cc);
    conforms('compile_workflow', direct);
    const { buildCWLWorkflowObject } = await load('hooks/buildWorkflow');
    // The editor's compiler gives fMRIPrep the same single step.
    assert.deepEqual(buildCWLWorkflowObject(d.toCanvasGraph(prepared.graph)).wf, direct.cwl);
    assert.deepEqual(buildCWLWorkflowObject(d.toCanvasGraph(wiredPrepared.graph)).wf.steps, wiredCwl.steps);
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

    // A canvas written back from a revision keeps each node that the revision records as it stands.
    const { keepCanvasOnlyFields } = await load('authoring/browserWorkspaces');
    const { convertLegacyPipelines } = await load('utils/legacyPipelines');
    const canvasNode = (id, data) => ({ id, type: 'default', position: { x: 0, y: 0 }, data });
    const toolNode = (id, label, parameters = {}) =>
        canvasNode(id, { label, isDummy: false, parameters, dockerVersion: 'latest' });
    const shown = { nodes: [toolNode('same', 'bet', { frac: 0.3 }), toolNode('other', 'bet')], edges: [] };
    const otherEdit = { op: 'set_parameters', nodeId: 'other', values: { frac: 0.4 }, unset: [] };
    const edited = d.applyEdits(snapshot(d.fromCanvasGraph(shown)), [otherEdit]).graph;
    const written = keepCanvasOnlyFields(d.toCanvasGraph(edited), edited, shown).nodes;
    assert.equal(written[0], shown.nodes[0]);
    assert.notEqual(written[1], shown.nodes[1]);
    assert.equal(written[1].data.parameters.frac, 0.4);
    // A revision that still holds the steps of an expanded fMRIPrep has no node for the
    // pipeline itself. Its parameters and notes were only on the canvas, and stay there.
    const member = (stepId, label, extra = {}) =>
        canvasNode('prep__' + stepId, {
            label,
            isDummy: false,
            parameters: {},
            dockerVersion: 'latest',
            stage: 'Anatomical',
            pipelineMember: {
                instanceId: 'prep',
                stepId,
                after: [],
                collapsed: {
                    label: 'fMRIPrep',
                    isPipeline: true,
                    pipelineId: 'fmriprep',
                    pipelineOptions: { freesurfer: false },
                    isDummy: false,
                    parameters: { nprocs: 8 },
                    notes: 'On the pipeline node',
                    dockerVersion: 'latest',
                },
            },
            ...extra,
        });
    const openedCanvas = convertLegacyPipelines({
        nodes: [member('anat_conform', 'mri_convert'), member('anat_template', 'Anatomical template', { _gap: true })],
        edges: [],
    });
    assert.deepEqual(
        openedCanvas.nodes.map((n) => [n.id, n.data.label]),
        [['prep', 'fmriprep']],
    );
    const openedRevision = {
        nodes: [
            { id: 'prep__anat_conform', kind: 'tool', toolId: 'mri_convert', stage: 'Anatomical' },
            {
                id: 'prep__anat_template',
                kind: 'pipeline_gap',
                pipelineId: 'fmriprep',
                stepId: 'anat_template',
                stage: 'Anatomical',
            },
        ],
        edges: [],
        outputs: null,
    };
    const folded = keepCanvasOnlyFields(d.toCanvasGraph(openedRevision), openedRevision, openedCanvas).nodes;
    assert.deepEqual(
        folded.map((n) => [n.id, n.data.label, n.data.parameters, n.data.notes]),
        [['prep', 'fmriprep', { fs_no_reconall: true, nprocs: 8 }, 'On the pipeline node']],
    );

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
        'PASS: BET, transactional graph edits, GUI round trips, composite BIDS/template compilation, fMRIPrep compiled as one tool step, image tags from the tool files, stored pipeline nodes converted, canvas fields kept and combined Output nodes.',
    );
} finally {
    await server.close();
}
