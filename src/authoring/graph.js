import { bidsSelectionPort, getToolIO } from '../utils/edgeMappingUtils.js';
import { getTemplateById } from '../data/standardTemplates.js';
import { convertLegacyPipelineGraph } from '../utils/legacyPipelines.js';
import { normalizeResources } from '../utils/executionSettings.js';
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
    'resources',
];
/**
 * A tool node's `resources` as a graph holds them: the cores and memory that
 * can be used, as numbers, and no `resources` at all when there are none. The
 * canvas can hold a value that is still being typed, which is left out here.
 * A request is checked before it gets this far (executionIssues.js).
 */
export function keepUsableResources(node) {
    const resources = normalizeResources(node.resources);
    if (Object.keys(resources).length > 0) node.resources = resources;
    else delete node.resources;
}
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
    const authored =
        graph.edges ??
        graph.connections.map(({ source, target }, i) => ({
            id: 'edge_' + (i + 1),
            source: source.nodeId,
            target: target.nodeId,
            mappings: [{ sourceOutput: source.port, targetInput: target.port }],
        }));
    // A revision stored while fMRIPrep was a pipeline node is read as it would be written now.
    const { nodes, edges, outputs } = convertLegacyPipelineGraph({
        nodes: graph.nodes,
        edges: authored,
        outputs: graph.outputs,
    });
    ensureIds(nodes, 'node');
    ensureIds(edges, 'edge');
    if (outputs !== null && nodes.some((n) => n.kind === 'output'))
        throw graphError('A graph with an Output node stores its selections on that node.');
    for (const n of nodes) {
        if (n.kind === 'custom') n.graph = normalizeGraph(n.graph);
        else if (n.kind === 'tool') keepUsableResources(n);
    }
    return { nodes, edges, outputs };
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
        data: { mappings: e.mappings },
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
