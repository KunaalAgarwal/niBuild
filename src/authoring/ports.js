import { getToolIO, checkTypeCompatibility } from '../utils/edgeMappingUtils.js';
import { computeScatteredNodes, buildArrayTypedInputs } from '../utils/scatterPropagation.js';
import { acceptsMultiple } from '../utils/radialMappings.js';
import { getTemplateById } from '../data/standardTemplates.js';
import { activePipeline, failure, pipelineChildren, toCanvasNode } from './graph.js';
import { knownTool } from './catalog.js';

export { bidsSelectionPort as bidsPort } from '../utils/edgeMappingUtils.js';
const plain = (kind, side) => (kind === 'input' && side === 'outputs') || (kind === 'output' && side === 'inputs');
export function scopedPort(graph, node, side, port) {
    if (node.kind === 'custom') {
        const split = port.indexOf('/');
        if (split < 0) return null;
        const sub = node.graph.nodes.find((n) => n.id === port.slice(0, split));
        const nested = sub && scopedPort(node.graph, sub, side, port.slice(split + 1));
        return nested && { ...nested, path: node.id + '/' + nested.path };
    }
    if (node.kind === 'pipeline') {
        const a = activePipeline(node),
            step = side === 'inputs' ? a.first : a.last;
        if (!step) return null;
        const real = { id: step.id, toolId: step.label, kind: 'tool' };
        const ports = getToolIO({ label: step.label })[side];
        const aliases = ports.find((p) => p.name === port)
            ? []
            : ports.filter((p) => p.type?.startsWith('File') || p.type?.startsWith('Directory'));
        const legacy = port === (side === 'inputs' ? 'input' : 'output');
        if (legacy && aliases.length === 1) port = aliases[0].name;
        const nested = scopedPort(graph, real, side, port);
        return nested && { ...nested, path: node.id + '/' + nested.path };
    }
    if (plain(node.kind, side) && port === (side === 'inputs' ? 'input' : 'output')) port = 'data';
    return { node, path: node.id, port };
}
function listPorts(graph, node, side) {
    if (node.kind === 'custom') {
        const all = [];
        for (const step of node.graph.nodes) {
            if (!['tool', 'custom', 'pipeline'].includes(step.kind)) continue;
            for (const port of listPorts(node.graph, step, side)) {
                const wired =
                    side === 'inputs' &&
                    node.graph.edges.some(
                        (e) =>
                            e.target === step.id &&
                            node.graph.nodes.find((n) => n.id === e.source)?.kind !== 'input' &&
                            e.mappings.some((m) => m.targetInput === port.port),
                    );
                all.push({
                    ...port,
                    port: step.id + '/' + port.port,
                    internallyWired: !!(wired || port.internallyWired),
                    ...(wired && !port.multiple ? { blockedReason: 'Input is wired inside the custom node.' } : {}),
                });
            }
        }
        return all;
    }
    if (node.kind === 'pipeline') {
        const active = activePipeline(node),
            step = side === 'inputs' ? active.first : active.last;
        return step ? listPorts(pipelineChildren(node), { ...step, kind: 'tool', toolId: step.label }, side) : [];
    }
    if (node.kind === 'pipeline_gap') return [];
    if (
        (['input', 'output'].includes(node.kind) && !plain(node.kind, side)) ||
        (node.kind === 'tool' && !knownTool(node.toolId)) ||
        (node.kind === 'template' && !getTemplateById(node.templateId))
    )
        return [];
    const d = toCanvasNode(node).data;
    const io = getToolIO(d)[side];
    const existing = graph.edges.filter((e) => e.target === node.id);
    return io.map((p) => ({
        port: p.name,
        type: p.type || 'any',
        label: p.label || p.name,
        ...(typeof p.required === 'boolean' ? { required: p.required } : {}),
        extensions: p.acceptedExtensions || p.extensions || [],
        internallyWired: false,
        multiple:
            side === 'inputs' &&
            acceptsMultiple(
                p,
                d,
                existing.flatMap((e) => e.mappings.filter((m) => m.targetInput === p.name)),
            ),
        scattered: !!node.scatterInputs?.length || (node.kind === 'bids' && p.name !== 'bids_directory'),
        ...(plain(node.kind, side) ? { aliases: [side === 'inputs' ? 'input' : 'output'] } : {}),
    }));
}
export function nodePorts(graph, node) {
    const canvas = graph.nodes.map(toCanvasNode),
        edges = graph.edges.map((e) => ({ ...e, data: { mappings: e.mappings } }));
    const { scatteredNodeIds } = computeScatteredNodes(canvas, edges, buildArrayTypedInputs(canvas));
    const io = {};
    for (const side of ['inputs', 'outputs']) {
        io[side] = listPorts(graph, node, side).map((p) => ({
            ...p,
            scattered: p.scattered || (node.kind === 'tool' && scatteredNodeIds.has(node.id)),
        }));
    }
    return io;
}
export function getNodePorts(snapshot, nodeId) {
    const node = snapshot.graph.nodes.find((n) => n.id === nodeId);
    if (!node) throw failure('NODE_NOT_FOUND', 'No such node: ' + nodeId, 404);
    return {
        workflowId: snapshot.workflow.workflowId,
        revision: snapshot.workflow.revision,
        nodeId,
        ...nodePorts(snapshot.graph, node),
    };
}
export function endpointPort(graph, node, side, name, cache) {
    if (!node) return undefined;
    let io = cache?.get(node.id);
    if (!io) {
        io = nodePorts(graph, node);
        cache?.set(node.id, io);
    }
    return io[side].find((p) => p.port === name || p.aliases?.includes(name));
}
export function checkWire(graph, edge, m, cache) {
    const src = graph.nodes.find((n) => n.id === edge.source),
        dst = graph.nodes.find((n) => n.id === edge.target);
    if (!src || !dst) return { code: 'UNKNOWN_NODE', message: 'A connection references a missing node.' };
    const out = endpointPort(graph, src, 'outputs', m.sourceOutput, cache),
        input = endpointPort(graph, dst, 'inputs', m.targetInput, cache);
    if (!out || !input)
        return {
            code: 'UNKNOWN_PORT',
            nodeId: !out ? src.id : dst.id,
            port: !out ? m.sourceOutput : m.targetInput,
            message: 'Unknown ' + (!out ? 'output ' + m.sourceOutput : 'input ' + m.targetInput) + '.',
        };
    if (input.blockedReason)
        return { code: 'INPUT_OCCUPIED', nodeId: dst.id, port: input.port, message: input.blockedReason };
    const compatible = checkTypeCompatibility(out.type, input.type, out.extensions, input.extensions, out.scattered);
    if (!compatible.compatible || compatible.isExtensionWarning)
        return {
            severity: compatible.compatible ? 'warning' : 'error',
            code: compatible.compatible ? 'EXTENSION_UNKNOWN' : 'TYPE_MISMATCH',
            port: input.port,
            nodeId: dst.id,
            message: compatible.reason,
        };
    return null;
}
