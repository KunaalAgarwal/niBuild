import { takesArray } from '../utils/parameterSchema.js';
import { topoSort } from '../utils/topoSort.js';
import { normalizeEdit } from '../utils/parameterDraft.js';
import { normalizeExecution } from '../utils/executionSettings.js';
import {
    failure,
    graphError,
    keepUsableResources,
    normalizeGraph,
    selectionMap,
    toCanvasNode,
    uniqueId,
} from './graph.js';
import { knownTool } from './catalog.js';
import { checkWire, endpointPort } from './ports.js';
import { executionIssues, graphResourceIssues, issuesMessage, nodeResourceIssues } from './executionIssues.js';

export function validateValue(node, key, value) {
    try {
        return normalizedValue(node, key, value);
    } catch (error) {
        throw failure('INVALID_GRAPH', error.message, 422, [
            { severity: 'error', code: 'INVALID_PARAMETER', nodeId: node.id, port: key, message: error.message },
        ]);
    }
}
function normalizedValue(node, key, value) {
    if (node.kind !== 'tool') throw graphError('This node does not support parameters.');
    const tool = knownTool(node.toolId);
    if (!tool?.schemaLoaded) throw graphError('Tool schema unavailable: ' + node.toolId);
    const def = tool.requiredInputs[key] ?? tool.optionalInputs[key];
    if (!Object.hasOwn(tool.requiredInputs, key) && !Object.hasOwn(tool.optionalInputs, key))
        throw graphError('Unknown tool input: ' + key);
    if (value === '' || value == null) return undefined;
    if (Array.isArray(value) && node.scatterInputs?.includes(key) && !takesArray(def.schema ?? def.type)) {
        return value.map((item) => normalizeEdit({ kind: 'value', key, value: item }, toCanvasNode(node).data));
    }
    try {
        return normalizeEdit({ kind: 'value', key, value }, toCanvasNode(node).data);
    } catch (error) {
        throw graphError(key + ': ' + error.message);
    }
}
function put(graph, arr, value) {
    const i = graph[arr].findIndex((v) => v.id === value.id);
    if (i < 0) graph[arr].push(value);
    else graph[arr][i] = value;
}
function removeNode(graph, id) {
    graph.nodes = graph.nodes.filter((n) => n.id !== id);
    graph.edges = graph.edges.filter((e) => e.source !== id && e.target !== id);
    if (graph.outputs) graph.outputs = graph.outputs.filter((e) => e.nodeId !== id);
    for (const n of graph.nodes)
        if (n.kind === 'output' && n.selectedOutputs)
            for (const k of Object.keys(n.selectedOutputs)) if (k.startsWith(id + '/')) delete n.selectedOutputs[k];
}
function editWire(graph, op) {
    const { source, target } = op;
    const same = (e) => e.source === source.nodeId && e.target === target.nodeId;
    const isMatch = (m) => m.sourceOutput === source.port && m.targetInput === target.port;
    const groups = graph.edges.filter(same);
    if (op.op === 'disconnect') {
        graph.edges = graph.edges.flatMap((e) => {
            if (!same(e) || !e.mappings.some(isMatch)) return [e];
            e.mappings = e.mappings.filter((m) => !isMatch(m));
            return e.mappings.length ? [e] : [];
        });
        return;
    }
    if (groups.some((e) => e.mappings.some(isMatch))) return;
    const map = { sourceOutput: source.port, targetInput: target.port };
    const edge = { source: source.nodeId, target: target.nodeId, mappings: [map] };
    const issue = checkWire(graph, edge, map);
    if (issue && issue.severity !== 'warning')
        throw failure('INVALID_GRAPH', issue.message, 422, [{ severity: 'error', ...issue }]);
    const targetNode = graph.nodes.find((n) => n.id === target.nodeId),
        sourceNode = graph.nodes.find((n) => n.id === source.nodeId);
    const port = endpointPort(graph, targetNode, 'inputs', target.port);
    if (
        sourceNode.kind !== 'input' &&
        !port.multiple &&
        graph.edges.some(
            (e) =>
                e.target === target.nodeId &&
                graph.nodes.find((n) => n.id === e.source)?.kind !== 'input' &&
                e.mappings.some((m) => m.targetInput === target.port),
        )
    )
        throw graphError('Input is occupied: ' + target.port);
    if (groups.length) groups[0].mappings.push(map);
    else
        graph.edges.push({
            ...edge,
            id: uniqueId('edge_' + (graph.edges.length + 1), new Set(graph.edges.map((e) => e.id))),
        });
    try {
        topoSort(graph.nodes, graph.edges);
    } catch (error) {
        throw graphError(error.message);
    }
}
// Step resources and execution settings that cannot be used stop the edit. A
// value is never left out quietly: each one is named, with what is expected.
function refuse(issues, code = 'INVALID_GRAPH') {
    if (issues.length > 0) throw failure(code, issuesMessage(issues), 422, issues);
}
/** Stops with located issues when a tool node of `graph` holds resources that cannot be used. */
export function checkGraphResources(graph, path) {
    refuse(graphResourceIssues(graph, path));
}
/**
 * Apply `operations` in order to a revision. Returns what the next revision
 * holds: { graph, name, notes, execution }, where `execution` is the workflow's
 * execution settings ({} when none are set).
 */
export function applyEdits(snapshot, operations) {
    let graph = normalizeGraph(snapshot.graph);
    let { name, notes = '' } = snapshot.workflow;
    let execution = normalizeExecution(snapshot.execution);
    const ops = structuredClone(operations);
    for (const [index, op] of ops.entries())
        try {
            const node = op.nodeId && graph.nodes.find((n) => n.id === op.nodeId);
            if (op.nodeId && !node) throw failure('NODE_NOT_FOUND', 'No such node: ' + op.nodeId, 404);
            const path = '/operations/' + index;
            switch (op.op) {
                case 'replace_graph':
                    checkGraphResources(op.graph, path + '/graph');
                    graph = normalizeGraph(op.graph);
                    break;
                case 'set_metadata':
                    name = op.name ?? name;
                    notes = op.notes ?? notes;
                    break;
                case 'set_execution':
                    // The whole object: what it leaves out is no longer set.
                    refuse(executionIssues(op.execution, path + '/execution'), 'INVALID_EXECUTION');
                    execution = normalizeExecution(op.execution);
                    break;
                case 'put_node': {
                    const n = op.node;
                    if (n.kind === 'tool' && !knownTool(n.toolId)) throw graphError('Unknown tool: ' + n.toolId);
                    refuse(nodeResourceIssues(n, path + '/node'));
                    if (n.kind === 'tool') keepUsableResources(n);
                    const literals = n.kind === 'tool' ? n.parameters : undefined;
                    for (const [k, v] of Object.entries(literals || {})) {
                        const value = validateValue(n, k, v);
                        if (value === undefined) delete literals[k];
                        else literals[k] = value;
                    }
                    if (n.kind === 'custom') n.graph = normalizeGraph(n.graph);
                    if (n.kind === 'output' && graph.outputs !== null) {
                        if (n.selectedOutputs === undefined) n.selectedOutputs = selectionMap(graph.outputs);
                        graph.outputs = null;
                    }
                    put(graph, 'nodes', n);
                    break;
                }
                case 'remove_node':
                    removeNode(graph, node.id);
                    break;
                case 'set_parameters': {
                    if (node.kind !== 'tool') throw graphError('This node has no parameters.');
                    const next = { ...node.parameters };
                    for (const key of op.unset) {
                        if (Object.hasOwn(op.values, key))
                            throw graphError('Parameter occurs in values and unset: ' + key);
                        validateValue(node, key, undefined);
                        delete next[key];
                    }
                    for (const [key, value] of Object.entries(op.values)) {
                        const v = validateValue(node, key, value);
                        if (v === undefined) delete next[key];
                        else next[key] = v;
                    }
                    node.parameters = next;
                    break;
                }
                case 'connect':
                case 'disconnect':
                    editWire(graph, op);
                    break;
                case 'put_edge': {
                    const exists = (id) => graph.nodes.some((n) => n.id === id);
                    if (!exists(op.edge.source) || !exists(op.edge.target))
                        throw graphError('An endpoint node does not exist.');
                    const otherEdges = graph.edges.filter((e) => e.id !== op.edge.id);
                    const probe = { ...graph, edges: structuredClone(otherEdges) };
                    for (const m of op.edge.mappings)
                        editWire(probe, {
                            op: 'connect',
                            source: { nodeId: op.edge.source, port: m.sourceOutput },
                            target: { nodeId: op.edge.target, port: m.targetInput },
                        });
                    put(graph, 'edges', op.edge);
                    try {
                        topoSort(graph.nodes, graph.edges);
                    } catch (e) {
                        throw graphError(e.message);
                    }
                    break;
                }
                case 'remove_edge':
                    graph.edges = graph.edges.filter((e) => e.id !== op.edgeId);
                    break;
                case 'select_outputs': {
                    for (const { nodeId, port } of op.outputs || []) {
                        const producer = graph.nodes.find((n) => n.id === nodeId);
                        if (
                            !producer ||
                            !['tool', 'custom'].includes(producer.kind) ||
                            !endpointPort(graph, producer, 'outputs', port)
                        ) {
                            const message = 'Unknown workflow output: ' + nodeId + '/' + port;
                            throw failure('INVALID_GRAPH', message, 422, [
                                {
                                    severity: 'error',
                                    code: producer ? 'UNKNOWN_PORT' : 'UNKNOWN_NODE',
                                    nodeId,
                                    port,
                                    message,
                                },
                            ]);
                        }
                    }
                    const sinks = graph.nodes.filter((n) => n.kind === 'output'),
                        sink = sinks.find((n) => n.selectedOutputs != null) ?? sinks[0];
                    if (sink) {
                        // Compilation combines every configured Output node. Clear the
                        // others so the workflow exports exactly the requested outputs.
                        for (const other of sinks)
                            if (other !== sink && other.selectedOutputs != null)
                                other.selectedOutputs = op.outputs === null ? null : {};
                        sink.selectedOutputs = selectionMap(op.outputs);
                    } else graph.outputs = op.outputs;
                    break;
                }
                default:
                    throw graphError('Unknown edit: ' + op.op);
            }
        } catch (err) {
            if (!err.code) throw err;
            if (!err.issues?.length) err.issues = [{ code: err.code, severity: 'error', message: err.message }];
            err.issues = err.issues.map((i) => ({
                ...(op.nodeId || op.node?.id ? { nodeId: op.nodeId || op.node.id } : {}),
                ...(op.edgeId || op.edge?.id ? { edgeId: op.edgeId || op.edge.id } : {}),
                ...i,
                operationIndex: index,
            }));
            throw err;
        }
    return { graph, name, notes, execution };
}
