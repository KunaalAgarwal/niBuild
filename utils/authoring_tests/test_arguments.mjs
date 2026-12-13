import assert from 'node:assert/strict';
import { validateToolArguments } from '../../src/authoring/arguments.js';

const apply = (op) =>
    validateToolArguments('nibuild_apply_edits', {
        workflowId: 'canvas',
        requestId: 'changes',
        baseRevision: 1,
        operations: [{ op: 'set_metadata', notes: 'First change' }, op],
    });
for (const [op, code, path] of [
    [{ op: 'put_node', node: { id: 'n', kind: 'unknown' } }, 'UNSUPPORTED_FEATURE', '/operations/1/node/kind'],
    [{ op: 'not_supported' }, 'UNSUPPORTED_FEATURE', '/operations/1/op'],
    // fMRIPrep was once a pipeline node that could expand into steps. Requests written for that are refused.
    [{ op: 'expand_pipeline', nodeId: 'n' }, 'UNSUPPORTED_FEATURE', '/operations/1/op'],
    [
        { op: 'put_node', node: { id: 'n', kind: 'pipeline', pipelineId: 'fmriprep' } },
        'UNSUPPORTED_FEATURE',
        '/operations/1/node/kind',
    ],
    [
        {
            op: 'replace_graph',
            graph: { nodes: [{ id: 'n', kind: 'pipeline_gap', pipelineId: 'fmriprep', stepId: 's' }], edges: [] },
        },
        'UNSUPPORTED_FEATURE',
        '/operations/1/graph/nodes/0/kind',
    ],
    [{ op: 'put_node', node: { id: 'constructor', kind: 'input' } }, 'INVALID_REQUEST', '/operations/1/node/id'],
    [{ op: 'set_parameters', nodeId: 'n', values: 3, unset: [] }, 'INVALID_REQUEST', '/operations/1'],
]) {
    assert.throws(
        () => apply(op),
        (e) => e.code === code && e.issues[0].operationIndex === 1 && e.issues[0].path.startsWith(path),
    );
}
console.log('PASS invalid and unsupported edit arguments report the operation index and JSON pointer.');

// The two operations that listed and described pipelines are no longer tools.
for (const name of ['nibuild_list_pipelines', 'nibuild_get_pipeline']) {
    assert.throws(
        () => validateToolArguments(name, {}),
        (e) => e.code === 'INVALID_REQUEST' && e.message === 'Unknown niBuild tool.',
    );
}
console.log('PASS the removed pipeline operations are unknown tools.');
