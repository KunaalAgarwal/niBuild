import { bidsSelectionPort, getToolIO } from '../utils/edgeMappingUtils.js';
import { getTemplateById } from '../data/standardTemplates.js';
import { filterPipelineByOptions, getPipelineDefinition, PIPELINE_DEFINITIONS } from '../data/pipelineDefinitions.js';
import { CATALOG_VERSION } from './version.js';

export function failure(code, message, status = 422, issues = []) {
    return Object.assign(new Error(message), { code, status, issues });
}
export const graphError = (message) => failure('INVALID_GRAPH', message);
export const emptyGraph = () => ({ nodes: [], edges: [], outputs: null });
export const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => obj[k] !== undefined).map((k) => [k, obj[k]]));
const settings = [
    'parameters',
    'scatterInputs',
    'scatterMethod',
    'dockerVersion',
    'whenExpression',
    'expressions',
    'operationOrder',
    'linkMergeOverrides',
    'stage',
];
export function uniqueId(prefix, taken) {
    let id = prefix,
        i = 1;
    while (taken.has(id)) id = prefix + '_' + i++;
    return id;
}
function ensureIds(items, kind) {
    const ids = new Set();
    for (const { id } of items) {
        if (ids.has(id)) throw graphError('Duplicate ' + kind + ' ID: ' + id);
        ids.add(id);
    }
}
export function normalizeGraph(input = emptyGraph()) {
    const graph = structuredClone(input);
    const edges =
        graph.edges ??
        graph.connections.map(({ source, target }, i) => ({
            id: 'edge_' + (i + 1),
            source: source.nodeId,
            target: target.nodeId,
            mappings: [{ sourceOutput: source.port, targetInput: target.port }],
        }));
    ensureIds(graph.nodes, 'node');
    ensureIds(edges, 'edge');
    if (graph.outputs !== null && graph.nodes.some((n) => n.kind === 'output'))
        throw graphError('A graph with an Output node stores its selections on that node.');
    for (const n of graph.nodes) if (n.kind === 'custom') n.graph = normalizeGraph(n.graph);
    return { nodes: graph.nodes, edges, outputs: graph.outputs };
}

function readParameters(value) {
    if (typeof value !== 'string') return value;
    try {
        return JSON.parse(value);
    } catch {
        return {};
    }
}
function readCanvasNode(node, context) {
    const d = node.data ?? node;
    const base = { id: node.id, ...pick(d, ['notes']), ...pick(node, ['position']) };
    if (d.isCustomWorkflow) {
        const ref = d.authoringDefinition ??
            context.definitions?.get(d.customWorkflowId) ?? {
                workflowId: d.customWorkflowId || node.id,
                revision: 1,
                catalogVersion: CATALOG_VERSION,
            };
        return {
            ...base,
            kind: 'custom',
            name: d.label,
            definition: ref,
            graph: fromCanvasGraph({ nodes: d.internalNodes || [], edges: d.internalEdges || [] }, context),
        };
    }
    if (d.isPipeline) return { ...base, kind: 'pipeline', pipelineId: d.pipelineId, options: d.pipelineOptions || {} };
    if (d._gap) {
        // A step of an expanded pipeline records which step and pipeline it is
        // (pipelineMember, see utils/pipelineGraph.js). Without that record the
        // label and stage have to identify it, though steps can share both.
        const stepId = d.gapStepId ?? d.pipelineMember?.stepId;
        const definitions = Object.values(PIPELINE_DEFINITIONS);
        const labelled = (s) => s._gap && s.label === d.label;
        const def =
            (stepId && definitions.find((p) => p.nodes.some((s) => s._gap && s.id === stepId))) ||
            definitions.find((p) => p.nodes.some(labelled));
        const step = def?.nodes.find((s) => labelled(s) && (!d.stage || s.stage === d.stage));
        const pipelineId = d.pipelineId ?? d.pipelineMember?.collapsed?.pipelineId ?? def?.id;
        if (!pipelineId || !(stepId ?? step)) throw graphError('Could not identify the pipeline gap ' + d.label);
        return {
            ...base,
            kind: 'pipeline_gap',
            pipelineId,
            stepId: stepId ?? step.id,
            ...pick(d, ['parameters', 'scatterInputs', 'scatterMethod', 'stage']),
        };
    }
    if (d.isBIDS) {
        const saved = d.bidsSelections;
        return {
            ...base,
            kind: 'bids',
            ...pick(d, ['label', 'datasetId', 'bidsStructure', 'datasetName', 'bidsVersion']),
            ...(saved
                ? { ...pick(saved, ['datasetName', 'bidsVersion']), selections: saved.selections }
                : { selections: null }),
        };
    }
    if (d.isStandardTemplate) return { ...base, kind: 'template', templateId: d.templateId, ...pick(d, ['label']) };
    if (d.isOutputNode || (d.isDummy && d.label === 'Output'))
        return { ...base, kind: 'output', ...pick(d, ['label', 'selectedOutputs']) };
    if (d.isDummy) return { ...base, kind: 'input', ...pick(d, ['label']) };
    return {
        ...base,
        kind: 'tool',
        toolId: d.label,
        ...pick(d, settings),
        ...(d.parameters !== undefined ? { parameters: readParameters(d.parameters) } : {}),
        ...(d.authoringLabel !== undefined ? { label: d.authoringLabel } : {}),
    };
}
export function fromCanvasGraph({ nodes, edges }, context = {}) {
    const byId = new Map(nodes.map((n) => [n.id, n.data ?? n]));
    function readMappings(edge) {
        const source = byId.get(edge.source);
        const selections = source?.bidsSelections?.selections;
        const target = byId.get(edge.target);
        return (edge.data?.mappings ?? edge.mappings ?? []).map((m) => {
            if (!selections || !Object.hasOwn(selections, m.sourceOutput)) return m;
            const escaped = bidsSelectionPort(m.sourceOutput);
            if (escaped === m.sourceOutput) return m;
            // A pre-escape canvas could give an image group the directory's name.
            // Preserve a Directory wire. Infer an image wire only for a file target.
            if (m.sourceOutput === 'bids_directory') {
                const type = target && getToolIO(target).inputs.find((p) => p.name === m.targetInput)?.type;
                return type?.startsWith('File') ? { ...m, sourceOutput: escaped } : m;
            }
            // An already-encoded port may equal the original label of another group.
            const current = Object.keys(selections).some((key) => bidsSelectionPort(key) === m.sourceOutput);
            return current ? m : { ...m, sourceOutput: escaped };
        });
    }
    return normalizeGraph({
        nodes: nodes.map((n) => readCanvasNode(n, context)),
        edges: edges.map((e) => ({
            ...pick(e, ['id', 'source', 'target']),
            ...pick(e.data || e, ['pipelineOrigin']),
            mappings: readMappings(e),
        })),
        outputs: null,
    });
}
export function toCanvasNode(node, index = 0) {
    const { id, kind, position } = node;
    let data;
    switch (kind) {
        case 'tool':
            data = {
                label: node.toolId,
                ...(node.label !== undefined ? { authoringLabel: node.label, displayLabel: node.label } : {}),
                ...pick(node, settings),
            };
            break;
        case 'input':
        case 'output':
            data = {
                label: node.label || (kind === 'input' ? 'Input' : 'Output'),
                isDummy: true,
                ...(kind === 'output' ? { isOutputNode: true, selectedOutputs: node.selectedOutputs ?? null } : {}),
            };
            break;
        case 'bids':
            data = {
                label: node.label || 'BIDS Input',
                isDummy: true,
                isBIDS: true,
                ...pick(node, ['datasetId', 'bidsStructure', 'datasetName', 'bidsVersion']),
                bidsSelections:
                    node.selections == null
                        ? null
                        : {
                              selections: node.selections,
                              datasetName: node.datasetName || '',
                              bidsVersion: node.bidsVersion || '',
                          },
            };
            break;
        case 'template':
            data = {
                label: node.label || getTemplateById(node.templateId)?.label || node.templateId,
                isDummy: true,
                isStandardTemplate: true,
                templateId: node.templateId,
            };
            break;
        case 'pipeline':
            data = {
                label: getPipelineDefinition(node.pipelineId)?.name || node.pipelineId,
                isPipeline: true,
                pipelineId: node.pipelineId,
                pipelineOptions: node.options || {},
            };
            break;
        case 'pipeline_gap': {
            const step = getPipelineDefinition(node.pipelineId)?.nodes.find((n) => n.id === node.stepId);
            data = {
                label: step?.label || node.stepId,
                _gap: true,
                pipelineId: node.pipelineId,
                gapStepId: node.stepId,
                ...pick(node, ['parameters', 'stage', 'scatterInputs', 'scatterMethod']),
            };
            break;
        }
        case 'custom': {
            const sub = toCanvasGraph(node.graph);
            data = {
                label: node.name,
                isCustomWorkflow: true,
                customWorkflowId: node.definition.workflowId,
                authoringDefinition: node.definition,
                internalNodes: sub.nodes.map((n) => ({ id: n.id, position: n.position, ...n.data })),
                internalEdges: sub.edges,
            };
            break;
        }
        default:
            throw graphError('Unknown node kind: ' + kind);
    }
    if (node.notes !== undefined) data.notes = node.notes;
    return {
        id,
        type: 'default',
        position: position ?? { x: 100 + (index % 5) * 260, y: 100 + Math.floor(index / 5) * 160 },
        data,
    };
}
export function toCanvasGraph(input) {
    const graph = normalizeGraph(input);
    const nodes = graph.nodes.map(toCanvasNode);
    const edges = graph.edges.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        data: { mappings: e.mappings, ...pick(e, ['pipelineOrigin']) },
    }));
    if (graph.outputs !== null) {
        const id = uniqueId('workflow_output', new Set(nodes.map((n) => n.id)));
        nodes.push(toCanvasNode({ id, kind: 'output', selectedOutputs: selectionMap(graph.outputs) }, nodes.length));
        const taken = new Set(edges.map((e) => e.id));
        for (const { nodeId, port } of graph.outputs) {
            const eid = uniqueId('output_' + nodeId, taken);
            taken.add(eid);
            edges.push({
                id: eid,
                source: nodeId,
                target: id,
                data: { mappings: [{ sourceOutput: port, targetInput: 'data' }] },
            });
        }
    }
    return { nodes, edges };
}
export const selectionMap = (outputs) =>
    outputs === null ? null : Object.fromEntries(outputs.map((e) => [e.nodeId + '/' + e.port, true]));
export function activePipeline(node) {
    const def = getPipelineDefinition(node.pipelineId);
    if (!def) throw graphError('Unknown pipeline: ' + node.pipelineId);
    const active = filterPipelineByOptions(def, node.options || {});
    const real = active.nodes.filter((n) => !n._gap);
    const choose = (key, index) => real.find((n) => n.id === def.boundaryNodes[key]) ?? real.at(index);
    return { ...active, first: choose('firstNonDummy', 0), last: choose('lastNonDummy', -1) };
}
export function pipelineChildren(node) {
    const active = activePipeline(node);
    const nodes = active.nodes.map((n) =>
        n._gap
            ? {
                  id: n.id,
                  kind: 'pipeline_gap',
                  pipelineId: node.pipelineId,
                  stepId: n.id,
                  ...pick(n, ['notes', 'parameters', 'scatterInputs', 'scatterMethod', 'position', 'stage']),
              }
            : { id: n.id, kind: 'tool', toolId: n.label, ...pick(n, [...settings, 'notes', 'position']) },
    );
    const edges = active.edges.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        mappings: e.data?.mappings ?? [],
        pipelineOrigin: { pipelineId: node.pipelineId, wrapperId: node.id, edgeId: e.id },
    }));
    return { nodes, edges, outputs: null };
}
