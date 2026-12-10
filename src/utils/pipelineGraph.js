/**
 * Expanding a pipeline node into its steps, and collapsing the steps back.
 *
 * A pipeline (fMRIPrep) is one node while collapsed and one node per step
 * while expanded. Both forms hold the same workflow. The canvas buttons
 * (useCanvasDrop.js), CWL generation (buildWorkflow.js) and the comparison
 * with the saved version (workflowDiff.js) all change form through these
 * functions, so the three cannot disagree.
 *
 * Nodes here are saved ("flat") nodes, as `serializeNodes` writes them.
 *
 * Expanded: a step has the id `<pipeline node id>__<step id>` and carries
 * `pipelineMember = { instanceId, stepId, collapsed, after }`. `collapsed`
 * holds the pipeline node's own saved fields, so any surviving step can
 * rebuild it. `after` is the id of the node the pipeline node followed in the
 * node list (null when it was first), so it returns to the same place: nodes
 * that share a label are numbered in list order, on the canvas and in CWL.
 *
 * Collapsed: the node keeps `pipelineGraph` (its steps, once they differ from
 * the pipeline's definition) and `pipelineLayout` (where the steps were placed,
 * relative to the node).
 *
 * A connection between a pipeline and another node keeps its id in both forms.
 * On the collapsed node, a port of an inner step is written
 * `<step id>/<port>`. A port that names no step belongs to the first step for
 * inputs and to the last step for outputs.
 */
import {
    getPipelineDefinition,
    filterPipelineByOptions,
    getDefaultPipelineOptions,
} from '../data/pipelineDefinitions.js';

/** Id of a step node, or of a connection between two steps, of one expanded pipeline. */
export const memberId = (instanceId, id) => `${instanceId}__${id}`;

const NO_STEPS = { nodes: [], edges: [] };
const definedByOptions = new Map();

/**
 * The steps a pipeline's definition gives under the node's options, ignoring
 * any edits. Returns the same object for the same options.
 */
export function definedSteps(node) {
    const definition = getPipelineDefinition(node.pipelineId);
    if (!definition) return NO_STEPS;
    const options = { ...getDefaultPipelineOptions(definition), ...node.pipelineOptions };
    const key = JSON.stringify([
        node.pipelineId,
        Object.keys(options)
            .sort()
            .map((name) => [name, options[name]]),
    ]);
    if (!definedByOptions.has(key)) definedByOptions.set(key, filterPipelineByOptions(definition, options));
    return definedByOptions.get(key);
}

/** The steps and connections inside a collapsed pipeline: `{ nodes, edges }`, ids being step ids. */
export function stepsOf(node) {
    return node.pipelineGraph || definedSteps(node);
}

/** The steps a connection attaches to when its port names none. */
function boundarySteps(pipelineId, steps) {
    const { firstNonDummy, lastNonDummy } = getPipelineDefinition(pipelineId)?.boundaryNodes || {};
    const ids = new Set(steps.map((s) => s.id));
    return {
        first: ids.has(firstNonDummy) ? firstNonDummy : steps[0]?.id,
        last: ids.has(lastNonDummy) ? lastNonDummy : steps[steps.length - 1]?.id,
    };
}

/** Where each step sits relative to the pipeline node until the user places it. */
function definedOffsets(pipelineId, steps) {
    const defined = new Map((getPipelineDefinition(pipelineId)?.nodes || []).map((n) => [n.id, n.position]));
    const at = (step) => step.position || defined.get(step.id) || { x: 0, y: 0 };
    const left = Math.min(...steps.map((s) => at(s).x));
    const top = Math.min(...steps.map((s) => at(s).y));
    return new Map(steps.map((s) => [s.id, { x: at(s).x - left, y: at(s).y - top }]));
}

/**
 * A collapsed pipeline node as its steps.
 *
 * Returns `nodes` (the steps), `innerEdges` (the connections between them) and
 * `edges`: the given edges, with every connection of the pipeline node
 * attached to the step its port names. A connection that reaches two steps
 * becomes two; the second is `<id>::1`. Returns null when the pipeline has no
 * step to show.
 *
 * `skipGaps` leaves out the steps niBuild has no CWL wrapper for, with their
 * connections, as CWL generation does. `after` is recorded on the steps (see
 * the top of this file).
 */
export function expandPipeline(node, edges, { skipGaps = false, after } = {}) {
    const all = stepsOf(node);
    const steps = skipGaps ? all.nodes.filter((s) => !s._gap) : all.nodes;
    if (steps.length === 0) return null;

    const known = new Set(all.nodes.map((s) => s.id));
    const shown = new Set(steps.map((s) => s.id));
    const { first, last } = boundarySteps(node.pipelineId, steps);
    const {
        id: _id,
        position,
        pipelineGraph: _pipelineGraph,
        pipelineLayout,
        pipelineMember: _pipelineMember,
        ...collapsed
    } = node;
    const origin = position || { x: 0, y: 0 };
    const offsets = definedOffsets(node.pipelineId, steps);

    const nodes = steps.map(({ conditional: _conditional, ...step }) => {
        const offset = pipelineLayout?.[step.id] || offsets.get(step.id);
        return {
            ...step,
            id: memberId(node.id, step.id),
            position: { x: origin.x + offset.x, y: origin.y + offset.y },
            pipelineMember: { instanceId: node.id, stepId: step.id, collapsed, ...(after !== undefined && { after }) },
        };
    });

    const innerEdges = all.edges
        .filter((e) => shown.has(e.source) && shown.has(e.target))
        .map((e) => ({
            id: memberId(node.id, e.id),
            source: memberId(node.id, e.source),
            target: memberId(node.id, e.target),
            data: e.data ? structuredClone(e.data) : {},
        }));

    // The step a port belongs to, and the port's name on that step. null when
    // the port names a step that is left out.
    const resolve = (name, fallback) => {
        const slash = typeof name === 'string' ? name.indexOf('/') : -1;
        const step = slash > 0 ? name.slice(0, slash) : null;
        if (!step || !known.has(step)) return { step: fallback, port: name };
        return shown.has(step) ? { step, port: name.slice(slash + 1) } : null;
    };

    const attached = edges.flatMap((edge) => {
        const fromHere = edge.source === node.id;
        const toHere = edge.target === node.id;
        if (!fromHere && !toHere) return [edge];

        const mappings = edge.data?.mappings || [];
        if (mappings.length === 0) {
            return [
                {
                    ...edge,
                    source: fromHere ? memberId(node.id, last) : edge.source,
                    target: toHere ? memberId(node.id, first) : edge.target,
                },
            ];
        }

        const pieces = new Map(); // "<source> <target>" → one edge's worth of mappings
        let renamed = false;
        for (const mapping of mappings) {
            const from = fromHere ? resolve(mapping.sourceOutput, last) : null;
            const to = toHere ? resolve(mapping.targetInput, first) : null;
            if ((fromHere && !from) || (toHere && !to)) {
                renamed = true;
                continue;
            }
            const source = from ? memberId(node.id, from.step) : edge.source;
            const target = to ? memberId(node.id, to.step) : edge.target;
            const sourceOutput = from ? from.port : mapping.sourceOutput;
            const targetInput = to ? to.port : mapping.targetInput;
            const same = sourceOutput === mapping.sourceOutput && targetInput === mapping.targetInput;
            if (!same) renamed = true;
            const key = JSON.stringify([source, target]);
            if (!pieces.has(key)) pieces.set(key, { source, target, mappings: [] });
            pieces.get(key).mappings.push(same ? mapping : { ...mapping, sourceOutput, targetInput });
        }
        const whole = pieces.size === 1 && !renamed;
        return [...pieces.values()].map((piece, index) => ({
            ...edge,
            id: index === 0 ? edge.id : `${edge.id}::${index}`,
            source: piece.source,
            target: piece.target,
            data: whole ? edge.data : { ...edge.data, mappings: piece.mappings },
        }));
    });

    return { nodes, innerEdges, edges: attached };
}

const SPLIT_PIECE = /^(.*)::\d+$/;
const mappingKey = (m) => JSON.stringify([m.sourceOutput, m.targetInput]);

/**
 * Every expanded pipeline as its collapsed node: the reverse of
 * `expandPipeline`. `only` limits it to one pipeline (its node id).
 *
 * The collapsed node always comes back with `pipelineGraph`, whether or not a
 * step was edited; the caller drops it when it matches the definition (see
 * `sameSteps` in workflowDiff.js). Nodes and edges that are not part of an
 * expanded pipeline are returned as the same objects.
 */
export function collapsePipelines(nodes, edges, { only = null } = {}) {
    const groups = new Map(); // pipeline node id → its step nodes, in canvas order
    for (const node of nodes) {
        const member = node.pipelineMember;
        if (!member?.collapsed || (only && member.instanceId !== only)) continue;
        if (!groups.has(member.instanceId)) groups.set(member.instanceId, []);
        groups.get(member.instanceId).push(node);
    }
    // Two nodes cannot share an id: leave a pipeline alone if its id is taken.
    for (const node of nodes) groups.delete(node.id);
    if (groups.size === 0) return { nodes, edges };

    const stepOf = new Map(); // step node id → its pipelineMember
    const collapsed = new Map(); // pipeline node id → the collapsed node
    const boundary = new Map(); // pipeline node id → { first, last }
    for (const [instanceId, group] of groups) {
        const fields = group[0].pipelineMember.collapsed;
        const left = Math.min(...group.map((n) => n.position?.x ?? 0));
        const top = Math.min(...group.map((n) => n.position?.y ?? 0));
        const steps = group.map(({ pipelineMember, position: _position, id: _id, ...step }) => ({
            ...step,
            id: pipelineMember.stepId,
        }));
        const offsets = definedOffsets(fields.pipelineId, steps);
        const layout = {};
        let placed = false;
        for (const node of group) {
            const { stepId } = node.pipelineMember;
            const offset = { x: (node.position?.x ?? 0) - left, y: (node.position?.y ?? 0) - top };
            const defined = offsets.get(stepId);
            if (Math.abs(offset.x - defined.x) > 0.5 || Math.abs(offset.y - defined.y) > 0.5) placed = true;
            layout[stepId] = offset;
            stepOf.set(node.id, node.pipelineMember);
        }
        boundary.set(instanceId, boundarySteps(fields.pipelineId, steps));
        collapsed.set(instanceId, {
            ...fields,
            id: instanceId,
            position: { x: left, y: top },
            pipelineGraph: { nodes: steps, edges: [] },
            pipelineLayout: placed ? layout : null,
            pipelineMember: null,
        });
    }

    const portName = (member, name, side) =>
        boundary.get(member.instanceId)[side] === member.stepId ? name : `${member.stepId}/${name}`;

    const outside = [];
    for (const edge of edges) {
        const from = stepOf.get(edge.source);
        const to = stepOf.get(edge.target);
        if (!from && !to) {
            outside.push(edge);
        } else if (from && to && from.instanceId === to.instanceId) {
            const prefix = memberId(from.instanceId, '');
            collapsed.get(from.instanceId).pipelineGraph.edges.push({
                id: edge.id.startsWith(prefix) ? edge.id.slice(prefix.length) : edge.id,
                source: from.stepId,
                target: to.stepId,
                data: { mappings: edge.data?.mappings || [] },
            });
        } else {
            const mappings = (edge.data?.mappings || []).map((m) => {
                const sourceOutput = from ? portName(from, m.sourceOutput, 'last') : m.sourceOutput;
                const targetInput = to ? portName(to, m.targetInput, 'first') : m.targetInput;
                return sourceOutput === m.sourceOutput && targetInput === m.targetInput
                    ? m
                    : { ...m, sourceOutput, targetInput };
            });
            outside.push({
                ...edge,
                source: from ? from.instanceId : edge.source,
                target: to ? to.instanceId : edge.target,
                data: { ...edge.data, mappings },
            });
        }
    }

    // A connection that expandPipeline split in two is one connection again.
    const byId = new Map(outside.map((e) => [e.id, e]));
    const wholeOf = (edge) => {
        if (!collapsed.has(edge.source) && !collapsed.has(edge.target)) return edge;
        const whole = byId.get(SPLIT_PIECE.exec(edge.id)?.[1]);
        return whole && whole.source === edge.source && whole.target === edge.target ? wholeOf(whole) : edge;
    };
    const rejoined = new Map(); // whole edge → mappings of its pieces
    for (const edge of outside) {
        const whole = wholeOf(edge);
        if (whole === edge) continue;
        if (!rejoined.has(whole)) rejoined.set(whole, []);
        rejoined.get(whole).push(...(edge.data?.mappings || []));
    }
    const nextEdges = outside
        .filter((edge) => wholeOf(edge) === edge)
        .map((edge) => {
            if (!rejoined.has(edge)) return edge;
            const mappings = [...(edge.data?.mappings || [])];
            const present = new Set(mappings.map(mappingKey));
            for (const m of rejoined.get(edge)) {
                if (present.has(mappingKey(m))) continue;
                present.add(mappingKey(m));
                mappings.push(m);
            }
            return { ...edge, data: { ...edge.data, mappings } };
        });

    // A pipeline node takes the place of its first step, then returns behind
    // the node it followed before it was expanded, if that node is still there.
    const placedPipelines = new Set();
    let nextNodes = [];
    for (const node of nodes) {
        const member = stepOf.get(node.id);
        if (!member) {
            nextNodes.push(node);
        } else if (!placedPipelines.has(member.instanceId)) {
            placedPipelines.add(member.instanceId);
            nextNodes.push(collapsed.get(member.instanceId));
        }
    }
    for (const [instanceId, group] of groups) {
        const { after } = group[0].pipelineMember;
        if (after === undefined) continue;
        const others = nextNodes.filter((n) => n.id !== instanceId);
        const at = after === null ? 0 : others.findIndex((n) => n.id === after) + 1;
        if (after !== null && at === 0) continue;
        nextNodes = [...others.slice(0, at), collapsed.get(instanceId), ...others.slice(at)];
    }
    return { nodes: nextNodes, edges: nextEdges };
}

/**
 * A node outside the pipeline that is wired between two of its steps, or null.
 * With the pipeline collapsed, that node would both feed the pipeline node and
 * be fed by it. Accepts canvas nodes and saved nodes.
 */
export function nodeBetweenSteps(nodes, edges, instanceId) {
    const inside = new Set(
        nodes.filter((n) => (n.data || n).pipelineMember?.instanceId === instanceId).map((n) => n.id),
    );
    // Nodes outside the pipeline reached from its steps, following edges from `near` to `far`.
    const reached = (near, far) => {
        const next = new Map();
        for (const edge of edges) {
            if (!next.has(edge[near])) next.set(edge[near], []);
            next.get(edge[near]).push(edge[far]);
        }
        const seen = new Set();
        const queue = [...inside];
        for (let i = 0; i < queue.length; i++) {
            for (const id of next.get(queue[i]) || []) {
                if (inside.has(id) || seen.has(id)) continue;
                seen.add(id);
                queue.push(id);
            }
        }
        return seen;
    };
    const downstream = reached('source', 'target');
    for (const id of reached('target', 'source')) {
        if (downstream.has(id)) return id;
    }
    return null;
}
