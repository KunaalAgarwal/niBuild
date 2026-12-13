/**
 * Conversion of work saved while fMRIPrep was a "pipeline" node.
 *
 * A pipeline node was one node that could expand into a node per step, and
 * collapse back. fMRIPrep is now an ordinary tool node that runs its container
 * once. Workspaces, saved workflows, custom nodes, imported crates and agent
 * API revisions written before that change are converted here, when they are
 * read:
 *  - a collapsed pipeline node becomes a node of its tool;
 *  - the step nodes of an expanded pipeline become one node of that tool,
 *    under the id the pipeline node had;
 *  - a step that had no tool is removed.
 *
 * A connection keeps the wires that name a port of the tool. A wire to the
 * port of a step is dropped. A connection that loses all its wires stays,
 * unwired, so it shows what to wire again.
 *
 * How a step is recognised:
 *  - on a canvas, by `pipelineMember` (what Expand recorded on each step),
 *    `stage` (every step had one) or `_gap` (a step with no tool);
 *  - in a revision, by the kind `pipeline_gap`, or a `stage` on a tool node.
 * The id of a step is "<id of the pipeline node>__<step>".
 *
 * `convertLegacyPipelines` takes canvas nodes and saved ("flat") nodes;
 * `convertLegacyPipelineGraph` takes the graph of an agent API revision.
 */
import { topoSort } from './topoSort.js';

/** The tool each former pipeline runs. */
const PIPELINE_TOOLS = { fmriprep: 'fmriprep' };

/** The only pipeline there was. The tool steps of an expanded one do not record it. */
const ONLY_PIPELINE = 'fmriprep';

/**
 * The ports of the tool that a pipeline node could be wired to. A wire that
 * names any other port belonged to one of the steps.
 */
const TOOL_PORTS = {
    fmriprep: {
        inputs: new Set([
            'bids_dir',
            'output_dir',
            'analysis_level',
            'participant_label',
            'output_spaces',
            'fs_license_file',
            'nprocs',
            'mem_mb',
            'skip_bids_validation',
        ]),
        outputs: new Set(['output_directory', 'log']),
    },
};

/**
 * The former options of a pipeline as parameters of its tool. An option is
 * carried only where the user moved it off its default; the options left out
 * have no flag to stand for them.
 */
const CARRIED_OPTIONS = {
    fmriprep: (options) => ({
        ...(Array.isArray(options.output_spaces) &&
        options.output_spaces.length > 0 &&
        options.output_spaces.join(' ') !== 'MNI152NLin2009cAsym'
            ? { output_spaces: options.output_spaces }
            : {}),
        ...(options.cifti_output ? { cifti_output: options.cifti_output } : {}),
        ...(options.freesurfer === false ? { fs_no_reconall: true } : {}),
        ...(['force', 'skip'].includes(options.skull_strip_mode) ? { skull_strip_t1w: options.skull_strip_mode } : {}),
        ...(options.slice_timing === false ? { ignore: ['slicetiming'] } : {}),
    }),
};

const toolOf = (pipelineId) => PIPELINE_TOOLS[pipelineId] || pipelineId;
const hasPort = (tool, side, name) => TOOL_PORTS[tool]?.[side].has(name) ?? false;
const carriedParameters = (pipelineId, options) => CARRIED_OPTIONS[pipelineId]?.(options || {}) || {};

/** The id of the pipeline node that a step with this id was expanded from; null when the id names none. */
function instanceOf(id) {
    const at = String(id).lastIndexOf('__');
    return at > 0 ? String(id).slice(0, at) : null;
}

/** The top-left corner of the area the given nodes cover; undefined when none has a position. */
function topLeft(nodes) {
    const placed = nodes.map((n) => n.position).filter(Boolean);
    if (placed.length === 0) return undefined;
    return { x: Math.min(...placed.map((p) => p.x ?? 0)), y: Math.min(...placed.map((p) => p.y ?? 0)) };
}

/**
 * A selection of outputs, `{ "<nodeId>/<output>": boolean }`, without the
 * outputs that are gone. Null, which reads as "not chosen yet", once none of
 * the outputs it selected is left.
 */
function keptSelection(selected, keeps) {
    if (!selected || typeof selected !== 'object' || Array.isArray(selected)) return selected;
    const entries = Object.entries(selected);
    const stays = ([key]) => {
        const slash = key.indexOf('/');
        return slash === -1 || keeps(key.slice(0, slash), 'outputs', key.slice(slash + 1));
    };
    const kept = entries.filter(stays);
    if (kept.length === entries.length) return selected;
    const lostOne = entries.some((entry) => entry[1] && !stays(entry));
    return lostOne && !kept.some(([, on]) => on) ? null : Object.fromEntries(kept);
}

/** The workflow outputs of a revision, `[{ nodeId, port }]` or null, by the rule of `keptSelection`. */
function keptOutputs(outputs, keeps) {
    if (!Array.isArray(outputs)) return outputs ?? null;
    const kept = outputs.filter((entry) => keeps(entry.nodeId, 'outputs', entry.port));
    if (kept.length === outputs.length) return outputs;
    return kept.length > 0 ? kept : null;
}

/**
 * Convert one graph. `shape` reads and writes its nodes and edges (see CANVAS
 * and REVISION below). Returns the nodes and edges, whether anything changed,
 * and `keeps(nodeId, side, port)`: whether a port that the graph named before
 * the conversion still exists.
 */
function convertGraph(nodes, edges, shape) {
    let changed = false;

    // The graph inside a custom node converts the same way.
    const innerKeeps = new Map();
    nodes = nodes.map((node) => {
        const inner = shape.inner(node);
        const converted = inner && convertGraph(inner.nodes, inner.edges, shape);
        if (!converted?.changed) return node;
        changed = true;
        innerKeeps.set(node.id, converted.keeps);
        return shape.withInner(node, converted);
    });

    const kinds = new Map(); // node → what it was
    const groups = new Map(); // pipeline node id → the steps expanded from it
    for (const node of nodes) {
        const kind = shape.read(node);
        if (!kind) continue;
        kinds.set(node, kind);
        if (!kind.step || !kind.instanceId) continue;
        if (!groups.has(kind.instanceId)) groups.set(kind.instanceId, []);
        groups.get(kind.instanceId).push(node);
    }
    // Two nodes cannot share an id: where the id is taken, the steps stay as ordinary steps.
    for (const node of nodes) groups.delete(node.id);

    const standIn = new Map(); // id of a node that is gone → id of the node in its place, or null
    const tools = new Map(); // id of a converted node → its tool
    const nextNodes = [];
    for (const node of nodes) {
        const kind = kinds.get(node);
        if (!kind) {
            nextNodes.push(node);
            continue;
        }
        changed = true;
        const group = kind.step && groups.get(kind.instanceId);
        if (!kind.step) {
            nextNodes.push(shape.asTool(node));
            tools.set(node.id, toolOf(kind.pipelineId));
        } else if (group) {
            standIn.set(node.id, kind.instanceId);
            if (group[0] !== node) continue;
            const pipelineId = group.map((n) => kinds.get(n).pipelineId).find(Boolean) || ONLY_PIPELINE;
            nextNodes.push(shape.folded(kind.instanceId, group, pipelineId));
            tools.set(kind.instanceId, toolOf(pipelineId));
        } else if (kind.gap) {
            standIn.set(node.id, null);
        } else {
            nextNodes.push(shape.plainStep(node));
        }
    }

    const keeps = (id, side, port) => {
        if (standIn.has(id)) return false;
        if (tools.has(id)) return hasPort(tools.get(id), side, port);
        const slash = String(port).indexOf('/');
        if (!innerKeeps.has(id) || slash === -1) return true;
        return innerKeeps.get(id)(port.slice(0, slash), side, port.slice(slash + 1));
    };

    const emptied = new Set(); // connections that lost all their wires here
    const pairs = new Set(); // source and target of the connections kept so far
    let nextEdges = [];
    for (const edge of edges) {
        const source = standIn.has(edge.source) ? standIn.get(edge.source) : edge.source;
        const target = standIn.has(edge.target) ? standIn.get(edge.target) : edge.target;
        // It reached a step that is gone, or ran between two steps of one pipeline.
        if (source === null || target === null || (source === target && standIn.has(edge.source))) {
            changed = true;
            continue;
        }
        const before = shape.mappings(edge);
        const mappings = before.filter(
            (m) => keeps(edge.source, 'outputs', m.sourceOutput) && keeps(edge.target, 'inputs', m.targetInput),
        );
        const pair = JSON.stringify([source, target]);
        const moved = source !== edge.source || target !== edge.target;
        if (mappings.length === before.length && !moved && !shape.marked(edge)) {
            pairs.add(pair);
            nextEdges.push(edge);
            continue;
        }
        changed = true;
        // One unwired connection between two nodes is enough to show what to wire again.
        if (mappings.length === 0 && pairs.has(pair)) continue;
        const next = shape.withEnds(edge, source, target, mappings);
        if (mappings.length === 0) emptied.add(next);
        pairs.add(pair);
        nextEdges.push(next);
    }
    // A node wired between two steps would now both feed the tool and be fed
    // by it. A workflow cannot hold a loop, so the unwired connections go.
    if (emptied.size > 0) {
        try {
            topoSort(nextNodes, nextEdges);
        } catch {
            nextEdges = nextEdges.filter((edge) => !emptied.has(edge));
        }
    }

    if (!changed) return { nodes, edges, changed, keeps };
    return { nodes: nextNodes.map((node) => shape.withSelection(node, keeps)), edges: nextEdges, changed, keeps };
}

/* ── Canvas nodes ({ id, position, data }) and saved nodes (the same fields, flat) ── */

const dataOf = (node) => node.data ?? node;
const withData = (node, data) => (node.data ? { ...node, data } : data);

function parametersOf(value) {
    if (typeof value !== 'string') return value || {};
    try {
        return JSON.parse(value) || {};
    } catch {
        return {};
    }
}

/** The fields of a pipeline node as the fields of its tool's node. */
function toolFields(fields) {
    const {
        isPipeline: _isPipeline,
        pipelineId,
        pipelineOptions,
        pipelineGraph: _pipelineGraph,
        pipelineLayout: _pipelineLayout,
        pipelineMember: _pipelineMember,
        onExpand: _onExpand,
        onOpenOptions: _onOpenOptions,
        stage: _stage,
        _gap,
        ...rest
    } = fields;
    return {
        ...rest,
        label: toolOf(pipelineId),
        parameters: { ...carriedParameters(pipelineId, pipelineOptions), ...parametersOf(rest.parameters) },
    };
}

const CANVAS = {
    read(node) {
        const d = dataOf(node);
        if (d.isPipeline) return { pipelineId: d.pipelineId };
        if (!d.pipelineMember && !d.stage && !d._gap) return null;
        return {
            step: true,
            gap: Boolean(d._gap),
            instanceId: d.pipelineMember?.instanceId ?? instanceOf(node.id),
            pipelineId: d.pipelineMember?.collapsed?.pipelineId ?? d.pipelineId,
        };
    },
    asTool: (node) => withData(node, toolFields(dataOf(node))),
    folded(id, steps, pipelineId) {
        // Expand recorded the pipeline node on each of its steps.
        const record = steps.map((n) => dataOf(n).pipelineMember?.collapsed).find((c) => c?.pipelineId);
        const fields = toolFields({ ...record, pipelineId });
        const position = topLeft(steps) || { x: 0, y: 0 };
        return steps[0].data
            ? { id, type: steps[0].type || 'default', position, data: fields }
            : { ...fields, id, position };
    },
    plainStep(node) {
        const { pipelineMember: _pipelineMember, stage: _stage, ...rest } = dataOf(node);
        return withData(node, rest);
    },
    inner(node) {
        const d = dataOf(node);
        return d.isCustomWorkflow && Array.isArray(d.internalNodes)
            ? { nodes: d.internalNodes, edges: d.internalEdges || [] }
            : null;
    },
    withInner: (node, { nodes, edges }) =>
        withData(node, { ...dataOf(node), internalNodes: nodes, internalEdges: edges }),
    mappings: (edge) => edge.data?.mappings || [],
    marked: (edge) => Boolean(edge.data?.pipelineOrigin),
    withEnds(edge, source, target, mappings) {
        const { pipelineOrigin: _pipelineOrigin, ...data } = edge.data || {};
        return { ...edge, source, target, data: { ...data, mappings } };
    },
    withSelection(node, keeps) {
        const d = dataOf(node);
        const selectedOutputs = keptSelection(d.selectedOutputs, keeps);
        return selectedOutputs === d.selectedOutputs ? node : withData(node, { ...d, selectedOutputs });
    },
};

/**
 * Canvas nodes or saved nodes, and their edges, without pipeline nodes.
 * Returns the given arrays when there is nothing to convert.
 */
export function convertLegacyPipelines({ nodes, edges }) {
    const converted = convertGraph(nodes || [], edges || [], CANVAS);
    return converted.changed ? { nodes: converted.nodes, edges: converted.edges } : { nodes, edges };
}

/* ── The graph of an agent API revision: nodes with a `kind`, edges with `mappings` ── */

const REVISION = {
    read(node) {
        if (node.kind === 'pipeline') return { pipelineId: node.pipelineId };
        const gap = node.kind === 'pipeline_gap';
        if (!gap && !(node.kind === 'tool' && node.stage !== undefined)) return null;
        return { step: true, gap, instanceId: instanceOf(node.id), pipelineId: gap ? node.pipelineId : undefined };
    },
    asTool(node) {
        const { kind: _kind, pipelineId, options, ...rest } = node;
        const parameters = carriedParameters(pipelineId, options);
        return {
            ...rest,
            kind: 'tool',
            toolId: toolOf(pipelineId),
            ...(Object.keys(parameters).length > 0 ? { parameters } : {}),
        };
    },
    // A revision did not record the pipeline node of an expanded pipeline: only its id and place remain.
    folded(id, steps, pipelineId) {
        const position = topLeft(steps);
        return { id, kind: 'tool', toolId: toolOf(pipelineId), ...(position ? { position } : {}) };
    },
    plainStep({ stage: _stage, ...rest }) {
        return rest;
    },
    inner: (node) =>
        node.kind === 'custom' && Array.isArray(node.graph?.nodes) && Array.isArray(node.graph.edges)
            ? node.graph
            : null,
    withInner: (node, { nodes, edges, keeps }) => ({
        ...node,
        graph: { ...node.graph, nodes, edges, outputs: keptOutputs(node.graph.outputs, keeps) },
    }),
    mappings: (edge) => edge.mappings || [],
    marked: (edge) => Boolean(edge.pipelineOrigin),
    withEnds: ({ pipelineOrigin: _pipelineOrigin, ...edge }, source, target, mappings) => ({
        ...edge,
        source,
        target,
        mappings,
    }),
    withSelection(node, keeps) {
        if (node.kind !== 'output') return node;
        const selectedOutputs = keptSelection(node.selectedOutputs, keeps);
        return selectedOutputs === node.selectedOutputs ? node : { ...node, selectedOutputs };
    },
};

/**
 * The same for the graph of an agent API revision: `nodes` carry a `kind`,
 * `edges` their `mappings`, and `outputs` the workflow outputs or null.
 * Returns the given arrays when there is nothing to convert.
 */
export function convertLegacyPipelineGraph({ nodes, edges, outputs }) {
    const converted = convertGraph(nodes, edges, REVISION);
    if (!converted.changed) return { nodes, edges, outputs };
    return { nodes: converted.nodes, edges: converted.edges, outputs: keptOutputs(outputs, converted.keeps) };
}
