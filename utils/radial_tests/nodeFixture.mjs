import { node } from './browser.mjs';
export const links = [
    ['in', 'data', 'bet', 'input'],
    ['bet', 'brain_extraction', 'custom', 'math/input'],
    ['custom', 'math/output_image', 'flirt', 'input'],
    ['bids', 'T1w', 'flirt', 'reference'],
    ['flirt', 'registered_image', 'out', 'data'],
];
export const mixed = {
    id: 'mixed-radial',
    name: 'Mixed radial workflow',
    nodes: [
        node('in', 'Input', 20, 160, { isDummy: true }),
        node('bet', 'bet', 300, 160),
        node('custom', 'Preprocess', 580, 160, {
            isCustomWorkflow: true,
            internalNodes: [{ id: 'math', label: 'fslmaths', parameters: {}, position: { x: 0, y: 0 } }],
            internalEdges: [],
        }),
        node('flirt', 'flirt', 860, 160, { whenExpression: '$(true)' }),
        node('out', 'Output', 1140, 160, { isDummy: true, isOutputNode: true }),
        node('bids', 'BIDS Input', 580, 360, {
            isDummy: true,
            isBIDS: true,
            bidsStructure: { subjects: {} },
            bidsSelections: { selections: { T1w: [] } },
        }),
    ],
    edges: links.map(([source, sourceOutput, target, targetInput], i) => ({
        id: 'existing-' + i,
        source,
        target,
        data: { mappings: [{ sourceOutput, targetInput }] },
    })),
};
export const extras = [
    node('template', 'MNI152', 20, 360, { isDummy: true, isStandardTemplate: true, templateId: 'mni152_t1_1mm' }),
    // Stored while fMRIPrep was a pipeline node: it loads as the fmriprep tool node.
    node('fmriprep', 'fMRIPrep', 300, 360, { isPipeline: true, pipelineId: 'fmriprep' }),
];
