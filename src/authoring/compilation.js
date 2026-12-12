import { buildCWLWorkflowObject, buildJobTemplate, mergeOutputSelections } from '../hooks/buildWorkflow.js';
import { getPipelineDefinition } from '../data/pipelineDefinitions.js';
import { getTemplateById } from '../data/standardTemplates.js';
import { takesArray } from '../utils/parameterSchema.js';
import { normalizeEdit } from '../utils/parameterDraft.js';
import { topoSort } from '../utils/topoSort.js';
import { computeScatteredNodes, buildArrayTypedInputs } from '../utils/scatterPropagation.js';
import { knownTool } from './catalog.js';
import { failure, pipelineChildren, toCanvasNode, uniqueId } from './graph.js';
import { bidsPort, checkWire, getNodePorts as instancePorts, scopedPort } from './ports.js';
import { validateValue } from './edits.js';

function flatten(graph, catalogVersion) {
    const nodes = [],
        edges = [],
        issues = [],
        pendingSelections = [];
    const issue = (code, message, extra = {}) => issues.push({ code, message, severity: 'error', ...extra });
    function visit(g, prefix) {
        const byId = new Map(g.nodes.map((n) => [n.id, n]));
        const resolve = (id, side, port) => {
            const n = byId.get(id);
            if (!n) return null;
            try {
                const p = scopedPort(g, n, side, port);
                return p && { path: prefix + p.path, port: p.port };
            } catch {
                return null;
            }
        };
        // Match the existing compiler's regular-step, pipeline, then custom-instance order.
        const groups = [
            g.nodes.filter((n) => n.kind !== 'pipeline' && n.kind !== 'custom'),
            g.nodes.filter((n) => n.kind === 'pipeline'),
            g.nodes.filter((n) => n.kind === 'custom'),
        ];
        for (const n of groups.flat()) {
            const path = prefix + n.id,
                where = { nodePath: path, nodeId: n.id };
            if (n.kind === 'custom') {
                if (catalogVersion && n.definition?.catalogVersion !== catalogVersion) {
                    issue('VERSION_UNAVAILABLE', 'This custom node references an unavailable catalog version.', where);
                }
                visit(n.graph, path + '/');
                continue;
            }
            if (n.kind === 'pipeline') {
                if (!getPipelineDefinition(n.pipelineId)) {
                    issue('UNKNOWN_PIPELINE', 'Unknown pipeline ' + n.pipelineId, where);
                    continue;
                }
                for (const [k, v] of Object.entries(n.options || {}))
                    try {
                        validateValue(n, k, v);
                    } catch (e) {
                        issue('INVALID_PARAMETER', e.message, { ...where, port: k });
                    }
                visit(pipelineChildren(n), path + '/');
                continue;
            }
            if (n.kind === 'pipeline_gap')
                issue('PIPELINE_GAP', 'No CWL wrapper for ' + n.stepId, { ...where, severity: 'warning' });
            let toolValues;
            if (n.kind === 'tool') {
                toolValues = {};
                if (n.parameters) toolValues.parameters = {};
                if (n.expressions) toolValues.expressions = {};
                const tool = knownTool(n.toolId);
                if (!tool) issue('UNKNOWN_TOOL', 'Unknown tool ' + n.toolId, where);
                else if (!tool.schemaLoaded) issue('ASSET_UNAVAILABLE', 'Tool schema unavailable: ' + n.toolId, where);
                else {
                    const defs = { ...tool.requiredInputs, ...tool.optionalInputs };
                    for (const [k, v] of Object.entries(n.parameters || {}))
                        try {
                            const normalized = validateValue(n, k, v);
                            if (normalized !== undefined) toolValues.parameters[k] = normalized;
                        } catch (e) {
                            issue('INVALID_PARAMETER', e.message, { ...where, port: k });
                        }
                    for (const k of [
                        ...(n.scatterInputs || []),
                        ...Object.keys(n.linkMergeOverrides || {}),
                        ...(n.operationOrder || []),
                    ])
                        if (!Object.hasOwn(defs, k)) issue('UNKNOWN_PORT', 'Unknown input ' + k, { ...where, port: k });
                    for (const [k, v] of Object.entries(n.expressions || {})) {
                        if (!Object.hasOwn(defs, k))
                            issue('UNKNOWN_PORT', 'Unknown expression input ' + k, { ...where, port: k });
                        else
                            try {
                                toolValues.expressions[k] = normalizeEdit(
                                    { kind: 'expr', key: k, value: v },
                                    toCanvasNode(n).data,
                                );
                            } catch (e) {
                                issue('INVALID_PARAMETER', e.message, { ...where, port: k });
                            }
                    }
                    if (n.whenExpression)
                        try {
                            toolValues.whenExpression = normalizeEdit(
                                { kind: 'when', value: n.whenExpression },
                                toCanvasNode(n).data,
                            );
                        } catch (e) {
                            issue('INVALID_PARAMETER', e.message, where);
                        }
                    if (tool.dockerImage && (!n.dockerVersion || n.dockerVersion === 'latest'))
                        issue('FLOATING_CONTAINER_TAG', 'Container tag latest can change.', {
                            ...where,
                            severity: 'warning',
                        });
                }
            }
            if (n.kind === 'template' && !getTemplateById(n.templateId))
                issue('UNKNOWN_TEMPLATE', 'Unknown reference template ' + n.templateId, where);
            const internalId = 'n' + (nodes.length + 1);
            nodes.push({ ...n, ...toolValues, id: internalId, authoringPath: path });
        }
        for (const e of g.edges) {
            if (!byId.has(e.source) || !byId.has(e.target)) {
                issue('UNKNOWN_NODE', 'Edge refers to a missing node.', { edgeId: e.id });
                continue;
            }
            if (!e.mappings.length) {
                const src = resolve(e.source, 'outputs', 'output'),
                    dst = resolve(e.target, 'inputs', 'input');
                if (src && dst)
                    edges.push({
                        sourcePath: src.path,
                        targetPath: dst.path,
                        id: e.id,
                        mappings: [],
                        origin: e.pipelineOrigin,
                    });
            }
            for (const m of e.mappings) {
                const src = resolve(e.source, 'outputs', m.sourceOutput),
                    dst = resolve(e.target, 'inputs', m.targetInput);
                if (!src || !dst) {
                    issue('UNKNOWN_PORT', 'Cannot resolve a composite endpoint.', {
                        edgeId: e.id,
                        nodePath: prefix + (!src ? e.source : e.target),
                        port: !src ? m.sourceOutput : m.targetInput,
                    });
                    continue;
                }
                edges.push({
                    sourcePath: src.path,
                    targetPath: dst.path,
                    id: e.id,
                    mappings: [{ ...m, sourceOutput: src.port, targetInput: dst.port }],
                    origin: e.pipelineOrigin,
                });
            }
        }
        if (!prefix) {
            // Every configured Output node counts, combined as the editor's builder combines them.
            const sinks = g.nodes.filter((n) => n.kind === 'output' && n.selectedOutputs != null);
            const selected = sinks.length
                ? Object.entries(mergeOutputSelections(sinks.map((n) => n.selectedOutputs)))
                      .filter(([, v]) => v)
                      .map(([k]) => {
                          const i = k.indexOf('/');
                          return { nodeId: k.slice(0, i), port: k.slice(i + 1) };
                      })
                : g.outputs;
            if (selected !== null) {
                for (const ep of selected) {
                    const p = resolve(ep.nodeId, 'outputs', ep.port);
                    if (p) pendingSelections.push(p);
                    else issue('UNKNOWN_PORT', 'Selected output cannot be resolved.', ep);
                }
            }
            return selected !== null;
        }
    }
    const hasSelections = visit(graph, '');
    const byPath = new Map(nodes.map((n) => [n.authoringPath, n]));
    const flatEdges = [];
    for (const e of edges) {
        const src = byPath.get(e.sourcePath),
            dst = byPath.get(e.targetPath);
        if (!src || !dst) continue;
        if (src.kind === 'pipeline_gap' || dst.kind === 'pipeline_gap') {
            const gap = src.kind === 'pipeline_gap' ? src : dst;
            const original = getPipelineDefinition(gap.pipelineId)?.edges.find((o) => o.id === e.origin?.edgeId);
            const def = getPipelineDefinition(gap.pipelineId);
            const matchesStep = (n, stepId) =>
                n.kind === 'pipeline_gap'
                    ? n.stepId === stepId
                    : def?.nodes.some(
                          (s) => s.id === stepId && s.label === n.toolId && (!n.stage || s.stage === n.stage),
                      );
            const gapMatches =
                original &&
                e.origin?.pipelineId === gap.pipelineId &&
                matchesStep(src, original.source) &&
                matchesStep(dst, original.target) &&
                (src === gap ? original.source : original.target) === gap.stepId &&
                original.data?.mappings?.some((m) =>
                    e.mappings.some((x) => m.sourceOutput === x.sourceOutput && m.targetInput === x.targetInput),
                );
            if (!gapMatches && !(original && !e.mappings.length))
                issue('UNRESOLVED_GAP_PORT', 'An authored edge depends on an unwrapped pipeline step.', {
                    nodePath: gap.authoringPath,
                    edgeId: e.id,
                });
            else
                issue('PIPELINE_GAP', 'A catalog edge touches a skipped pipeline step.', {
                    severity: 'warning',
                    nodePath: gap.authoringPath,
                    edgeId: e.id,
                });
            continue;
        }
        flatEdges.push({
            id: String(flatEdges.length + 1),
            originalId: e.id,
            source: src.id,
            target: dst.id,
            mappings: e.mappings,
        });
    }
    const flat = { nodes: nodes.filter((n) => n.kind !== 'pipeline_gap'), edges: flatEdges, outputs: null };
    const byFlat = new Map(flat.nodes.map((n) => [n.id, n])),
        cache = new Map();
    for (const e of flatEdges)
        for (const m of e.mappings) {
            const src = byFlat.get(e.source);
            if (src.kind === 'bids' && m.sourceOutput === 'data' && !Object.hasOwn(src.selections || {}, 'data')) {
                issue('UNRESOLVED_BIDS_SELECTION', 'Assign an image selection to the provisional data port.', {
                    nodePath: src.authoringPath,
                    port: 'data',
                    edgeId: e.originalId,
                });
            }
            const i = checkWire(flat, e, m, cache);
            if (i) {
                const n = byFlat.get(i.nodeId);
                issue(i.code, i.message, {
                    ...i,
                    nodeId: n?.authoringPath.split('/').at(-1),
                    nodePath: n?.authoringPath,
                    edgeId: e.originalId,
                });
            }
        }
    if (!flat.nodes.some((n) => n.kind === 'tool')) issue('EMPTY_WORKFLOW', 'The workflow has no executable steps.');
    try {
        topoSort(flat.nodes, flat.edges);
    } catch (e) {
        issue('CYCLE', e.message);
    }
    const canvas = flat.nodes.map((n, i) => {
        const c = toCanvasNode(n, i);
        c.data.authoringPath = n.authoringPath;
        if (n.kind === 'output') c.data.selectedOutputs = null;
        if (n.kind === 'bids') {
            c.data.bidsSelections ??= {
                selections: {},
                datasetName: n.datasetName ?? '',
                bidsVersion: n.bidsVersion ?? '',
            };
            for (const [label, s] of Object.entries(n.selections || {}))
                if (!s.suffix)
                    issue('BIDS_EMPTY_SUFFIX', 'Select an image suffix.', {
                        nodePath: n.authoringPath,
                        port: bidsPort(label),
                    });
        }
        return c;
    });
    if (hasSelections) {
        const selectedOutputs = {};
        for (const p of pendingSelections) {
            const n = byPath.get(p.path);
            if (!n || n.kind !== 'tool' || !Object.hasOwn(knownTool(n.toolId)?.outputs || {}, p.port))
                issue('UNKNOWN_PORT', 'Unknown selected output: ' + p.port, { nodePath: p.path, port: p.port });
            else selectedOutputs[n.id + '/' + p.port] = true;
        }
        canvas.push(toCanvasNode({ kind: 'output', id: 'selection', selectedOutputs }));
    }
    // The compiler preserves source order separately within tool, BIDS and template groups.
    const canvasEdges = flatEdges.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        data: { mappings: structuredClone(e.mappings) },
    }));
    return { flat, byFlat, byPath, canvasGraph: { nodes: canvas, edges: canvasEdges }, issues, pendingSelections };
}

function planBindings(plan) {
    const { flat, byFlat, canvasGraph } = plan;
    const toolNodes = flat.nodes.filter((n) => n.kind === 'tool');
    const totals = new Map(),
        counts = new Map(),
        taken = new Set();
    for (const n of toolNodes) totals.set(n.toolId, (totals.get(n.toolId) || 0) + 1);
    for (const n of toolNodes) {
        const k = (counts.get(n.toolId) || 0) + 1;
        counts.set(n.toolId, k);
        const id = totals.get(n.toolId) > 1 ? n.toolId + '_' + k : n.toolId;
        const t = knownTool(n.toolId),
            wired = new Set(
                flat.edges
                    .filter((e) => e.target === n.id && byFlat.get(e.source)?.kind !== 'input')
                    .flatMap((e) => e.mappings.map((m) => m.targetInput)),
            );
        for (const input of Object.keys({ ...t.requiredInputs, ...t.optionalInputs }))
            if (!wired.has(input)) taken.add(toolNodes.length === 1 ? input : id + '_' + input);
    }
    const inputBindings = [],
        canonical = new Map(),
        directoryTargets = [];
    const opaque = /^[A-Za-z_][A-Za-z0-9_]*$/;
    for (const e of canvasGraph.edges) {
        const n = byFlat.get(e.source),
            dst = byFlat.get(e.target);
        if (!['bids', 'template'].includes(n.kind) || dst.kind !== 'tool') continue;
        for (const m of e.data.mappings) {
            const port = m.sourceOutput,
                key = n.id + '/' + port,
                assetKey = n.kind === 'template' ? 'template:' + n.templateId : key;
            let inputName = canonical.get(assetKey);
            if (!inputName) {
                inputName =
                    opaque.test(port) && !taken.has(port)
                        ? port
                        : uniqueId(
                              (n.authoringPath + '_' + port).replace(/[^A-Za-z0-9_]/g, '_').replace(/^(?=[0-9])/, 'n_'),
                              taken,
                          );
                taken.add(inputName);
                canonical.set(assetKey, inputName);
            }
            if (!inputBindings.some((b) => b.nodePath === n.authoringPath && b.port === port))
                inputBindings.push({ nodePath: n.authoringPath, port, inputName });
            if (n.kind === 'bids' && port === 'bids_directory')
                directoryTargets.push({ edge: e, dst: m.targetInput, inputName });
            else m.sourceOutput = inputName;
        }
    }
    return { inputBindings, directoryTargets };
}
function patchDirectories(build, plan, dirs) {
    if (!dirs.length) return;
    const { wf, stepIds } = build,
        needsOriginal = dirs.some((d) => d.inputName === 'bids_directory');
    for (const { edge, dst, inputName } of dirs) {
        const binding = wf.steps[stepIds[edge.target]].in[dst];
        if (typeof binding === 'string') wf.steps[stepIds[edge.target]].in[dst] = inputName;
        else if (!Array.isArray(binding.source)) binding.source = inputName;
        else {
            const ordered = ['tool', 'bids', 'template'].flatMap((kind) =>
                plan.canvasGraph.edges
                    .filter((e) => e.target === edge.target && plan.byFlat.get(e.source)?.kind === kind)
                    .flatMap((e) => e.data.mappings.filter((m) => m.targetInput === dst).map((m) => ({ e, m }))),
            );
            binding.source = ordered.map(({ e, m }, i) =>
                e === edge && m.sourceOutput === 'bids_directory' ? inputName : binding.source[i],
            );
        }
        wf.inputs[inputName] = { type: 'Directory' };
    }
    if (
        !needsOriginal &&
        wf.inputs.bids_directory?.type === 'Directory' &&
        !Object.values(wf.steps).some((s) =>
            Object.values(s.in).some(
                (v) =>
                    v === 'bids_directory' || v?.source === 'bids_directory' || v?.source?.includes?.('bids_directory'),
            ),
        )
    )
        delete wf.inputs.bids_directory;
}
// GUI compatibility can suggest scatter or collection bindings. Verify the emitted step actually
// implements that suggestion before exporting, including graphs imported as editable drafts.
function checkCompiledWires(plan, build, issues) {
    const checked = new Set();
    for (const e of plan.flat.edges) {
        const src = plan.byFlat.get(e.source),
            dst = plan.byFlat.get(e.target);
        if (dst.kind !== 'tool' || !['tool', 'bids', 'template'].includes(src.kind)) continue;
        const step = build.wf.steps[build.stepIds[dst.id]];
        const tool = knownTool(dst.toolId);
        for (const { targetInput, sourceOutput } of e.mappings) {
            const input = tool.requiredInputs[targetInput] ?? tool.optionalInputs[targetInput];
            const binding = step.in[targetInput];
            if (!input || !binding || dst.expressions?.[targetInput]) continue;
            const source =
                src.kind === 'tool'
                    ? knownTool(src.toolId).outputs[sourceOutput]?.type
                    : src.kind === 'bids'
                      ? sourceOutput === 'bids_directory'
                          ? 'Directory'
                          : 'File[]'
                      : 'File';
            const targetArray = takesArray(input.schema ?? input.type);
            const scatter = [].concat(step.scatter ?? []).includes(targetInput);
            let code, message;
            if (
                (input.type === 'Directory' && source?.startsWith('File')) ||
                (input.type.startsWith('File') && source === 'Directory')
            ) {
                code = 'TYPE_MISMATCH';
                message = 'The CWL input requires ' + input.type + ', but this source supplies ' + source + '.';
            } else if (!targetArray && !scatter && Array.isArray(binding.source) && binding.source.length > 1) {
                code = 'MULTIPLE_SOURCES';
                message = 'A scalar input receives multiple sources. Choose one source or configure scatter.';
            } else if (!targetArray && !scatter && source?.includes('[]')) {
                code = 'SCATTER_REQUIRED';
                message =
                    'The source supplies an array. Configure scatter on ' + targetInput + ' or choose an array input.';
            }
            const key = dst.id + '/' + targetInput + '/' + code;
            if (code && !checked.has(key)) {
                checked.add(key);
                issues.push({
                    severity: 'error',
                    code,
                    message,
                    nodePath: dst.authoringPath,
                    nodeId: dst.authoringPath.split('/').at(-1),
                    edgeId: e.originalId,
                    port: targetInput,
                });
            }
        }
    }
}
function result(snapshot) {
    const { workflowId, revision, catalogVersion, builderVersion } = snapshot.workflow;
    const plan = flatten(snapshot.graph, catalogVersion),
        issues = plan.issues;
    const base = { workflowId, revision };
    const seen = new Set();
    const wrapperTags = new Map();
    function warn(code, message, n, port) {
        const key = JSON.stringify([code, n.authoringPath, port]);
        if (seen.has(key)) return;
        seen.add(key);
        issues.push({
            code,
            severity: 'warning',
            message,
            nodePath: n.authoringPath,
            nodeId: n.authoringPath.split('/').at(-1),
            port,
        });
    }
    for (const n of plan.flat.nodes.filter((n) => n.kind === 'tool')) {
        const tool = knownTool(n.toolId),
            incoming = plan.flat.edges.filter((e) => e.target === n.id);
        if (!tool) continue;
        if (tool.dockerImage && n.dockerVersion && n.dockerVersion !== 'latest') {
            const first = wrapperTags.get(tool.cwlPath);
            if (first && first !== n.dockerVersion)
                warn(
                    'CONTAINER_VERSION_CONFLICT',
                    'The shared wrapper uses tag ' + first + ' while this step requests ' + n.dockerVersion + '.',
                    n,
                );
            else wrapperTags.set(tool.cwlPath, n.dockerVersion);
        }
        for (const [k, p] of Object.entries(tool.requiredInputs)) {
            if (
                !p.hasDefault &&
                (p.type.startsWith('File') || p.type.startsWith('Directory')) &&
                n.parameters?.[k] == null &&
                !incoming.some((e) => e.mappings.some((m) => m.targetInput === k))
            )
                warn('IMPLICIT_RUNTIME_INPUT', 'Unwired required file input becomes a workflow input.', n, k);
        }
        const used = new Set([
            ...plan.pendingSelections.filter((p) => p.path === n.authoringPath).map((p) => p.port),
            ...plan.flat.edges.filter((e) => e.source === n.id).flatMap((e) => e.mappings.map((m) => m.sourceOutput)),
        ]);
        for (const port of used) {
            const condition = tool.outputs?.[port]?.requires;
            if (!condition) continue;
            const runtime =
                incoming.some((e) => e.mappings.some((m) => m.targetInput === condition)) ||
                !!n.expressions?.[condition];
            if (!runtime && (n.parameters?.[condition] ?? tool.optionalInputs?.[condition]?.defaultValue)) continue;
            warn(
                runtime ? 'OUTPUT_CONDITION_UNKNOWN' : 'OUTPUT_DISABLED',
                'Output ' + port + ' depends on ' + condition + '.',
                n,
                port,
            );
        }
    }
    let build,
        compilation,
        runtimeInputs = [];
    if (!issues.some((i) => i.severity === 'error')) {
        try {
            const { inputBindings, directoryTargets } = planBindings(plan);
            build = buildCWLWorkflowObject(plan.canvasGraph);
            patchDirectories(build, plan, directoryTargets);
            checkCompiledWires(plan, build, issues);
            const { wf, jobDefaults, cwlDefaultKeys } = build;
            runtimeInputs = Object.entries(wf.inputs)
                .filter(
                    ([key, d]) =>
                        d.default === undefined &&
                        jobDefaults[key] === undefined &&
                        !(Array.isArray(d.type) && d.type.includes('null')),
                )
                .map(([k]) => k)
                .sort();
            const stepIds = Object.fromEntries(
                Object.entries(build.stepIds).map(([id, step]) => [plan.byFlat.get(id).authoringPath, step]),
            );
            compilation = {
                ...base,
                builderVersion,
                catalogVersion,
                cwl: wf,
                jobTemplate: buildJobTemplate(wf, jobDefaults, cwlDefaultKeys),
                stepIds,
                inputBindings,
            };
        } catch (e) {
            issues.push({ severity: 'error', code: 'INVALID_GRAPH', message: e.message });
        }
    }
    issues.sort((a, b) => (a.nodePath || '').localeCompare(b.nodePath || '') || a.code.localeCompare(b.code));
    return {
        canvasGraph: plan.canvasGraph,
        build,
        compilation,
        validation: { ...base, valid: !issues.some((i) => i.severity === 'error'), issues, runtimeInputs },
    };
}
export const validateWorkflow = (snapshot) => result(snapshot).validation;
export function prepareCompilation(snapshot) {
    const r = result(snapshot);
    if (!r.validation.valid)
        throw failure('VALIDATION_FAILED', 'Workflow validation failed.', 422, r.validation.issues);
    return r;
}
export const compileWorkflow = (snapshot) => prepareCompilation(snapshot).compilation;

export function getNodePorts(snapshot, nodeId) {
    const ports = instancePorts(snapshot, nodeId);
    if (!snapshot.graph.nodes.some((n) => n.kind === 'custom' || n.kind === 'pipeline')) return ports;
    const root = snapshot.graph.nodes.find((n) => n.id === nodeId);
    const { canvasGraph, byPath } = flatten(snapshot.graph);
    const { scatteredNodeIds } = computeScatteredNodes(
        canvasGraph.nodes,
        canvasGraph.edges,
        buildArrayTypedInputs(canvasGraph.nodes),
    );
    for (const side of ['inputs', 'outputs'])
        for (const p of ports[side]) {
            const leaf = scopedPort(snapshot.graph, root, side, p.port);
            const node = leaf && byPath.get(leaf.path);
            if (node?.kind === 'tool') p.scattered = scatteredNodeIds.has(node.id);
        }
    return ports;
}
