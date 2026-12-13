// Work saved while fMRIPrep was a "pipeline" node converts to the fmriprep tool node.
// Run: node utils/workflow_tests/test_legacy_pipelines.mjs
//
// The fixtures are written out by hand in the shapes that were stored: the code
// that produced them no longer exists.
import assert from 'node:assert/strict';
import { convertLegacyPipelines, convertLegacyPipelineGraph } from '../../src/utils/legacyPipelines.js';

const wire = (sourceOutput, targetInput) => ({ sourceOutput, targetInput });
const edge = (id, source, target, ...mappings) => ({ id, source, target, data: { mappings } });
const plain = (id, label, extra = {}) => ({
    id,
    type: 'default',
    position: { x: 0, y: 0 },
    data: { label, parameters: {}, ...extra },
});
const ids = (list) => list.map((item) => item.id);
const byId = (list, id) => list.find((item) => item.id === id);

/* ── A collapsed pipeline node ── */
{
    const pipeline = {
        id: 'prep',
        type: 'default',
        position: { x: 120, y: 80 },
        data: {
            label: 'fMRIPrep',
            isPipeline: true,
            pipelineId: 'fmriprep',
            pipelineOptions: {
                freesurfer: false,
                cifti_output: '91k',
                use_msmsulc: true,
                skull_strip_mode: 'skip',
                slice_timing: false,
                sdc_method: 'syn',
                have_t2w: true,
                output_spaces: ['MNI152NLin6Asym', 'fsaverage'],
            },
            notes: 'Keep these notes',
            parameters: { nprocs: 8 },
            dockerVersion: '24.1.1',
            onExpand: () => {},
            onOpenOptions: () => {},
        },
    };
    const nodes = [plain('bids', 'BIDS Input', { isBIDS: true }), pipeline, plain('smooth', 'susan')];
    const edges = [
        edge('e1', 'bids', 'prep', wire('bids_directory', 'bids_dir'), wire('T1w', 'anat_template/in_file')),
        edge('e2', 'prep', 'smooth', wire('output', 'input')),
    ];
    const out = convertLegacyPipelines({ nodes, edges });

    assert.deepEqual(ids(out.nodes), ['bids', 'prep', 'smooth']);
    const node = byId(out.nodes, 'prep');
    assert.deepEqual(node.position, { x: 120, y: 80 });
    assert.equal(node.type, 'default');
    assert.deepEqual(node.data, {
        label: 'fmriprep',
        notes: 'Keep these notes',
        dockerVersion: '24.1.1',
        parameters: {
            output_spaces: ['MNI152NLin6Asym', 'fsaverage'],
            cifti_output: '91k',
            fs_no_reconall: true,
            skull_strip_t1w: 'skip',
            ignore: ['slicetiming'],
            nprocs: 8,
        },
    });
    // The other nodes are the objects that were given.
    assert.equal(out.nodes[0], nodes[0]);
    assert.equal(out.nodes[2], nodes[2]);
    // A wire stays when it names a port of the tool; a connection stays even with no wire left.
    assert.deepEqual(byId(out.edges, 'e1').data.mappings, [wire('bids_directory', 'bids_dir')]);
    assert.deepEqual(byId(out.edges, 'e2').data.mappings, []);
    assert.deepEqual(ids(out.edges), ['e1', 'e2']);
    console.log('PASS a collapsed pipeline node becomes an fmriprep tool node with its options as parameters.');
}

/* ── Options left at their defaults carry nothing ── */
{
    const defaults = {
        freesurfer: true,
        cifti_output: null,
        use_msmsulc: false,
        skull_strip_mode: 'auto',
        slice_timing: true,
        sdc_method: 'pepolar',
        have_t2w: false,
        output_spaces: ['MNI152NLin2009cAsym'],
    };
    // A saved ("flat") node, as a saved workflow and a custom node store it.
    const saved = {
        id: 'prep',
        label: 'fMRIPrep',
        isPipeline: true,
        pipelineId: 'fmriprep',
        pipelineOptions: defaults,
        position: { x: 1, y: 2 },
        notes: '',
        parameters: '{"mem_mb":16000}',
    };
    const out = convertLegacyPipelines({ nodes: [saved], edges: [] });
    assert.deepEqual(out.nodes, [
        { id: 'prep', label: 'fmriprep', position: { x: 1, y: 2 }, notes: '', parameters: { mem_mb: 16000 } },
    ]);
    const bare = convertLegacyPipelines({
        nodes: [{ id: 'p', label: 'fMRIPrep', isPipeline: true, pipelineId: 'fmriprep' }],
        edges: [],
    });
    assert.deepEqual(bare.nodes, [{ id: 'p', label: 'fmriprep', parameters: {} }]);
    console.log('PASS default options carry no parameter, and a saved node converts in its flat form.');
}

/* ── An expanded pipeline: its steps fold into the node they came from ── */
const collapsedRecord = {
    label: 'fMRIPrep',
    isPipeline: true,
    pipelineId: 'fmriprep',
    pipelineOptions: { freesurfer: false, output_spaces: ['MNI152NLin2009cAsym'] },
    notes: 'From the pipeline node',
    parameters: {},
    dockerVersion: 'latest',
};
const step = (instanceId, stepId, label, position, extra = {}) => ({
    id: `${instanceId}__${stepId}`,
    type: 'default',
    position,
    data: {
        label,
        stage: 'Anatomical',
        parameters: { edited: true },
        pipelineMember: { instanceId, stepId, collapsed: collapsedRecord, after: [] },
        ...extra,
    },
});
{
    const nodes = [
        plain('bids', 'BIDS Input', { isBIDS: true }),
        step('prep', 'conform', 'mri_convert', { x: 400, y: 300 }),
        step('prep', 'template', 'Anatomical template', { x: 250, y: 420 }, { _gap: true }),
        plain('out', 'Output', {
            isDummy: true,
            selectedOutputs: { 'prep__n4/output_image': true, 'bids/T1w': true, 'prep__conform/out_file': false },
        }),
        step('prep', 'n4', 'N4BiasFieldCorrection', { x: 600, y: 260 }),
    ];
    const edges = [
        edge('a', 'bids', 'prep__conform', wire('T1w', 'input')),
        edge('prep__e1', 'prep__conform', 'prep__template', wire('out_file', 'in_file')),
        edge('prep__e2', 'prep__template', 'prep__n4', wire('out_file', 'input_image')),
        edge('b::0', 'bids', 'prep__n4', wire('T1w', 'mask_image')),
        edge('c', 'prep__n4', 'out', wire('output_image', 'output_image')),
    ];
    const out = convertLegacyPipelines({ nodes, edges });

    // One node, where the first step stood in the list, at the top-left corner of the steps.
    assert.deepEqual(ids(out.nodes), ['bids', 'prep', 'out']);
    const node = byId(out.nodes, 'prep');
    assert.deepEqual(node.position, { x: 250, y: 260 });
    assert.equal(node.type, 'default');
    assert.deepEqual(node.data, {
        label: 'fmriprep',
        notes: 'From the pipeline node',
        dockerVersion: 'latest',
        parameters: { fs_no_reconall: true },
    });
    // Connections between steps are gone; the ones from outside now end at the node, unwired, once per pair.
    assert.deepEqual(
        out.edges.map((e) => [e.id, e.source, e.target, e.data.mappings]),
        [
            ['a', 'bids', 'prep', []],
            ['c', 'prep', 'out', []],
        ],
    );
    // The Output node no longer selects outputs of steps.
    assert.deepEqual(byId(out.nodes, 'out').data.selectedOutputs, { 'bids/T1w': true });
    console.log('PASS the steps of an expanded pipeline fold into one fmriprep node.');
}

/* ── Steps that carry no record of the pipeline node ── */
{
    const nodes = [
        plain('p2__bet', 'bet', { stage: 'Anatomical' }),
        plain('p2__gap', 'Surface workflow', { _gap: true, stage: 'Surfaces' }),
        plain('free', 'flirt', { stage: 'Registration' }), // no "__" in its id: not part of any group
        plain('alone', 'Lost step', { _gap: true }), // a step with no tool and no group
        plain('susan', 'susan'),
    ];
    nodes[0].position = { x: 30, y: 90 };
    nodes[1].position = { x: 10, y: 200 };
    const edges = [
        edge('e1', 'p2__bet', 'p2__gap', wire('brain_extraction', 'in_file')),
        edge('e2', 'alone', 'susan', wire('out', 'input')),
        edge('e3', 'free', 'susan', wire('registered_image', 'input')),
    ];
    const out = convertLegacyPipelines({ nodes, edges });
    assert.deepEqual(ids(out.nodes), ['p2', 'free', 'susan']);
    assert.deepEqual(byId(out.nodes, 'p2'), {
        id: 'p2',
        type: 'default',
        position: { x: 10, y: 90 },
        data: { label: 'fmriprep', parameters: {} },
    });
    // A step outside any group stays an ordinary tool node, without its stage.
    assert.deepEqual(byId(out.nodes, 'free').data, { label: 'flirt', parameters: {} });
    assert.equal(byId(out.nodes, 'susan'), nodes[4]);
    // The connection of the removed step goes with it; an untouched connection is the object given.
    assert.deepEqual(ids(out.edges), ['e3']);
    assert.equal(out.edges[0], edges[2]);
    console.log('PASS steps are recognised by stage and placeholder marks; a placeholder with no group is removed.');
}

/* ── The id of the pipeline node is taken: the steps stay as ordinary tools ── */
{
    const nodes = [
        plain('prep', 'susan'),
        step('prep', 'conform', 'mri_convert', { x: 0, y: 0 }),
        step('prep', 'template', 'Anatomical template', { x: 0, y: 0 }, { _gap: true }),
    ];
    const edges = [edge('prep__e1', 'prep__conform', 'prep__template', wire('out_file', 'in_file'))];
    const out = convertLegacyPipelines({ nodes, edges });
    assert.deepEqual(ids(out.nodes), ['prep', 'prep__conform']);
    assert.deepEqual(byId(out.nodes, 'prep__conform').data, { label: 'mri_convert', parameters: { edited: true } });
    assert.deepEqual(out.edges, []);
    console.log('PASS steps stay ordinary tool nodes when another node holds the id of their pipeline node.');
}

/* ── A node wired between two steps would form a loop with the folded node ── */
{
    const nodes = [
        step('prep', 'a', 'bet', { x: 0, y: 0 }),
        plain('mid', 'susan'),
        step('prep', 'b', 'fast', { x: 200, y: 0 }),
        plain('after', 'fslmaths'),
    ];
    const edges = [
        edge('in', 'prep__a', 'mid', wire('brain_extraction', 'input')),
        edge('back', 'mid', 'prep__b', wire('smoothed_image', 'input')),
        edge('on', 'prep__b', 'after', wire('segmented_files', 'input')),
    ];
    const out = convertLegacyPipelines({ nodes, edges });
    assert.deepEqual(ids(out.nodes), ['prep', 'mid', 'after']);
    assert.deepEqual(out.edges, []);
    console.log('PASS unwired connections are dropped where they would close a loop.');
}

/* ── Output selections ── */
{
    const pipeline = {
        id: 'prep',
        type: 'default',
        position: { x: 0, y: 0 },
        data: { label: 'fMRIPrep', isPipeline: true, pipelineId: 'fmriprep', pipelineOptions: {} },
    };
    const output = (id, selectedOutputs) => plain(id, 'Output', { isDummy: true, selectedOutputs });
    const kept = { 'prep/output_directory': true, 'prep/log': false };
    const nodes = [
        pipeline,
        output('same', kept),
        output('partly', { 'prep/output_directory': true, 'prep/bold_confounds/confounds_file': true }),
        output('none', { 'prep/bold_confounds/confounds_file': true }),
        output('unselected', { 'prep/bold_confounds/confounds_file': false }),
    ];
    const out = convertLegacyPipelines({ nodes, edges: [] });
    assert.equal(byId(out.nodes, 'same').data.selectedOutputs, kept);
    assert.deepEqual(byId(out.nodes, 'partly').data.selectedOutputs, { 'prep/output_directory': true });
    // Every output it had selected is gone: it reads as "not chosen yet" again.
    assert.equal(byId(out.nodes, 'none').data.selectedOutputs, null);
    assert.deepEqual(byId(out.nodes, 'unselected').data.selectedOutputs, {});
    console.log('PASS output selections lose the outputs that are gone.');
}

/* ── A custom node that holds a pipeline ── */
{
    const custom = plain('group', 'My workflow', {
        isCustomWorkflow: true,
        internalNodes: [
            {
                id: 'inner',
                label: 'fMRIPrep',
                isPipeline: true,
                pipelineId: 'fmriprep',
                pipelineOptions: { cifti_output: '170k' },
                position: { x: 5, y: 5 },
            },
            { id: 'x__bet', label: 'bet', stage: 'Anatomical', position: { x: 9, y: 9 } },
        ],
        internalEdges: [edge('i1', 'inner', 'x__bet', wire('output', 'input'))],
    });
    const nodes = [plain('bids', 'BIDS Input', { isBIDS: true }), custom];
    const edges = [
        edge(
            'e1',
            'bids',
            'group',
            wire('bids_directory', 'inner/bids_dir'),
            wire('T1w', 'inner/anat_template/in_file'),
            wire('T1w', 'x__bet/input'),
        ),
    ];
    const out = convertLegacyPipelines({ nodes, edges });
    const group = byId(out.nodes, 'group');
    assert.deepEqual(group.data.internalNodes, [
        { id: 'inner', label: 'fmriprep', position: { x: 5, y: 5 }, parameters: { cifti_output: '170k' } },
        { id: 'x', label: 'fmriprep', parameters: {}, position: { x: 9, y: 9 } },
    ]);
    assert.deepEqual(
        group.data.internalEdges.map((e) => [e.source, e.target, e.data.mappings]),
        [['inner', 'x', []]],
    );
    // A wire to the custom node stays when the inner port it names still exists.
    assert.deepEqual(byId(out.edges, 'e1').data.mappings, [wire('bids_directory', 'inner/bids_dir')]);
    console.log('PASS a pipeline inside a custom node converts, and the wires to the custom node follow.');
}

/* ── The graph of an agent API revision ── */
{
    const graph = {
        nodes: [
            { id: 'bids', kind: 'bids', datasetId: 'ds' },
            {
                id: 'prep',
                kind: 'pipeline',
                pipelineId: 'fmriprep',
                options: { freesurfer: false, output_spaces: ['fsLR'] },
                notes: 'n',
                position: { x: 3, y: 4 },
            },
            { id: 'p__bet', kind: 'tool', toolId: 'bet', stage: 'Anatomical', position: { x: 50, y: 70 } },
            { id: 'p__gap', kind: 'pipeline_gap', pipelineId: 'fmriprep', stepId: 'gap', stage: 'Surfaces' },
            { id: 'p__fast', kind: 'tool', toolId: 'fast', stage: 'Anatomical', position: { x: 20, y: 90 } },
            { id: 'bet', kind: 'tool', toolId: 'bet' },
            {
                id: 'out',
                kind: 'output',
                selectedOutputs: { 'p__fast/segmented_files': true, 'prep/output_directory': true },
            },
        ],
        edges: [
            { id: 'e1', source: 'bids', target: 'prep', mappings: [wire('bids_directory', 'bids_dir')] },
            {
                id: 'p__e1',
                source: 'p__bet',
                target: 'p__gap',
                mappings: [wire('brain_extraction', 'in_file')],
                pipelineOrigin: { pipelineId: 'fmriprep', wrapperId: 'p', edgeId: 'e1' },
            },
            { id: 'e2', source: 'p__fast', target: 'bet', mappings: [wire('segmented_files', 'input')] },
            { id: 'e3', source: 'prep', target: 'out', mappings: [wire('output_directory', 'output_directory')] },
        ],
        outputs: null,
    };
    const out = convertLegacyPipelineGraph(graph);
    assert.deepEqual(out.nodes, [
        graph.nodes[0],
        {
            id: 'prep',
            kind: 'tool',
            toolId: 'fmriprep',
            notes: 'n',
            position: { x: 3, y: 4 },
            parameters: { output_spaces: ['fsLR'], fs_no_reconall: true },
        },
        { id: 'p', kind: 'tool', toolId: 'fmriprep', position: { x: 20, y: 70 } },
        graph.nodes[5],
        { id: 'out', kind: 'output', selectedOutputs: { 'prep/output_directory': true } },
    ]);
    assert.deepEqual(out.edges, [
        graph.edges[0],
        { id: 'e2', source: 'p', target: 'bet', mappings: [] },
        graph.edges[3],
    ]);
    assert.equal(out.outputs, null);

    // A graph with no Output node lists its outputs; a custom node holds a graph of its own.
    const listed = convertLegacyPipelineGraph({
        nodes: [
            { id: 'p__bet', kind: 'tool', toolId: 'bet', stage: 'Anatomical' },
            { id: 'fast', kind: 'tool', toolId: 'fast' },
            {
                id: 'group',
                kind: 'custom',
                graph: {
                    nodes: [{ id: 'inner', kind: 'pipeline', pipelineId: 'fmriprep' }],
                    edges: [],
                    outputs: [
                        { nodeId: 'inner', port: 'output_directory' },
                        { nodeId: 'inner', port: 'bold_confounds/confounds_file' },
                    ],
                },
            },
        ],
        edges: [],
        outputs: [
            { nodeId: 'p__bet', port: 'brain_extraction' },
            { nodeId: 'fast', port: 'segmented_files' },
        ],
    });
    assert.deepEqual(listed.outputs, [{ nodeId: 'fast', port: 'segmented_files' }]);
    assert.deepEqual(byId(listed.nodes, 'group').graph, {
        nodes: [{ id: 'inner', kind: 'tool', toolId: 'fmriprep' }],
        edges: [],
        outputs: [{ nodeId: 'inner', port: 'output_directory' }],
    });
    const emptied = convertLegacyPipelineGraph({
        nodes: [{ id: 'p__bet', kind: 'tool', toolId: 'bet', stage: 'Anatomical' }],
        edges: [],
        outputs: [{ nodeId: 'p__bet', port: 'brain_extraction' }],
    });
    assert.deepEqual(emptied, { nodes: [{ id: 'p', kind: 'tool', toolId: 'fmriprep' }], edges: [], outputs: null });
    console.log('PASS the graph of an agent API revision converts the same way.');
}

/* ── Nothing to convert ── */
{
    const nodes = [plain('bet', 'bet'), plain('fast', 'fast'), plain('group', 'Mine', { isCustomWorkflow: true })];
    nodes[2].data.internalNodes = [{ id: 'inner', label: 'bet' }];
    nodes[2].data.internalEdges = [];
    const edges = [edge('e', 'bet', 'fast', wire('brain_extraction', 'input'))];
    const canvas = convertLegacyPipelines({ nodes, edges });
    assert.equal(canvas.nodes, nodes);
    assert.equal(canvas.edges, edges);

    const graph = {
        nodes: [
            { id: 'bet', kind: 'tool', toolId: 'bet' },
            { id: 'fast', kind: 'tool', toolId: 'fast' },
        ],
        edges: [{ id: 'e', source: 'bet', target: 'fast', mappings: [wire('brain_extraction', 'input')] }],
        outputs: [{ nodeId: 'fast', port: 'segmented_files' }],
    };
    const revision = convertLegacyPipelineGraph(graph);
    assert.equal(revision.nodes, graph.nodes);
    assert.equal(revision.edges, graph.edges);
    assert.equal(revision.outputs, graph.outputs);
    assert.deepEqual(convertLegacyPipelines({ nodes: undefined, edges: undefined }), {
        nodes: undefined,
        edges: undefined,
    });
    console.log('PASS a graph with nothing to convert comes back as the arrays that were given.');
}
