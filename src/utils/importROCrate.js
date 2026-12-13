import JSZip from 'jszip';
import YAML from 'js-yaml';
import { deserializeNode } from './workflowDiff.js';
import { executionToSave } from './executionSettings.js';
import { convertLegacyPipelines } from './legacyPipelines.js';
import { TOOL_ANNOTATIONS } from './toolAnnotations.js';

const COLUMN_GAP = 300;
const ROW_GAP = 200;

function buildCwlPathToLabel() {
    const map = new Map();
    for (const [label, ann] of Object.entries(TOOL_ANNOTATIONS)) {
        if (ann.cwlPath) map.set(ann.cwlPath, label);
    }
    return map;
}

function normalizeCwlPath(runPath) {
    return runPath.replace(/^\.\.\//, '');
}

function assignLayeredPositions(nodeIds, edges) {
    const inDegree = new Map(nodeIds.map((id) => [id, 0]));
    const outgoing = new Map(nodeIds.map((id) => [id, []]));
    for (const e of edges) {
        if (inDegree.has(e.target)) inDegree.set(e.target, inDegree.get(e.target) + 1);
        outgoing.get(e.source)?.push(e.target);
    }
    const queue = [];
    const depth = new Map();
    for (const id of nodeIds) {
        if (inDegree.get(id) === 0) {
            queue.push(id);
            depth.set(id, 0);
        }
    }
    let head = 0;
    while (head < queue.length) {
        const id = queue[head++];
        for (const t of outgoing.get(id) || []) {
            depth.set(t, Math.max(depth.get(t) || 0, depth.get(id) + 1));
            inDegree.set(t, inDegree.get(t) - 1);
            if (inDegree.get(t) === 0) queue.push(t);
        }
    }
    for (const id of nodeIds) {
        if (!depth.has(id)) depth.set(id, 0);
    }
    const layers = new Map();
    for (const [id, d] of depth) {
        if (!layers.has(d)) layers.set(d, []);
        layers.get(d).push(id);
    }
    const positions = new Map();
    for (const [d, ids] of layers) {
        ids.forEach((id, i) => {
            positions.set(id, { x: d * COLUMN_GAP, y: i * ROW_GAP });
        });
    }
    return positions;
}

function extractSource(binding) {
    if (typeof binding === 'string') return binding;
    if (binding && typeof binding === 'object' && binding.source) {
        return Array.isArray(binding.source) ? binding.source[0] : binding.source;
    }
    return null;
}

function extractDefault(binding) {
    if (binding && typeof binding === 'object' && 'default' in binding) return binding.default;
    return undefined;
}

function reconstructFromCWL(cwlText, jobText, workflowName) {
    const cwl = YAML.load(cwlText);
    if (!cwl || !cwl.steps) throw new Error('CWL file has no steps');

    const job = jobText ? YAML.load(jobText) || {} : {};
    const cwlPathToLabel = buildCwlPathToLabel();

    const stepIds = Object.keys(cwl.steps);
    const stepIdToNodeId = new Map();
    const nodes = [];
    const edgePairs = [];

    const wfInputs = cwl.inputs || {};

    for (const stepId of stepIds) {
        const step = cwl.steps[stepId];
        const cwlPath = normalizeCwlPath(step.run);
        const toolLabel = cwlPathToLabel.get(cwlPath);
        if (!toolLabel) continue;

        const nodeId = crypto.randomUUID();
        stepIdToNodeId.set(stepId, nodeId);

        const parameters = {};
        const inputs = step.in || {};
        for (const [inputName, binding] of Object.entries(inputs)) {
            const source = extractSource(binding);
            if (source && source.includes('/')) {
                const [srcStep, srcOutput] = source.split('/');
                edgePairs.push({ srcStep, srcOutput, tgtNodeId: nodeId, tgtInput: inputName });
                continue;
            }
            if (source && !source.includes('/')) {
                const jobValue = job[source];
                if (jobValue !== undefined) {
                    parameters[inputName] = jobValue;
                    continue;
                }
                const wfInput = wfInputs[source];
                if (wfInput && 'default' in wfInput) {
                    parameters[inputName] = wfInput.default;
                    continue;
                }
            }
            const def = extractDefault(binding);
            if (def !== undefined) {
                parameters[inputName] = def;
            }
        }

        let dockerVersion = 'latest';
        const hints = step.hints || {};
        const dockerReq = hints.DockerRequirement || hints['DockerRequirement'];
        if (dockerReq?.dockerPull) {
            const parts = dockerReq.dockerPull.split(':');
            if (parts.length > 1) dockerVersion = parts[parts.length - 1];
        }

        let scatterInputs;
        let scatterMethod;
        if (step.scatter) {
            scatterInputs = Array.isArray(step.scatter) ? step.scatter : [step.scatter];
            if (step.scatterMethod) scatterMethod = step.scatterMethod;
        }

        nodes.push({
            id: nodeId,
            type: 'default',
            position: { x: 0, y: 0 },
            data: {
                label: toolLabel,
                isDummy: false,
                parameters,
                dockerVersion,
                scatterInputs,
                scatterMethod,
                linkMergeOverrides: {},
                whenExpression: step.when || '',
                expressions: {},
                notes: '',
            },
        });
    }

    const edgeMap = new Map();
    for (const { srcStep, srcOutput, tgtNodeId, tgtInput } of edgePairs) {
        const srcNodeId = stepIdToNodeId.get(srcStep);
        if (!srcNodeId) continue;
        const key = `${srcNodeId}→${tgtNodeId}`;
        if (!edgeMap.has(key)) edgeMap.set(key, { source: srcNodeId, target: tgtNodeId, mappings: [] });
        edgeMap.get(key).mappings.push({ sourceOutput: srcOutput, targetInput: tgtInput });
    }
    const edges = [...edgeMap.values()].map((e) => ({
        id: crypto.randomUUID(),
        source: e.source,
        target: e.target,
        data: { mappings: e.mappings },
    }));

    const positions = assignLayeredPositions(
        nodes.map((n) => n.id),
        edges,
    );
    for (const node of nodes) {
        node.position = positions.get(node.id) || { x: 0, y: 0 };
    }

    return { name: workflowName, nodes, edges };
}

/* ── Public API ──────────────────────────────────────────────── */

export async function importROCrate(file) {
    let zip;
    try {
        zip = await JSZip.loadAsync(file);
    } catch {
        throw new Error('Could not read the ZIP file. Is it a valid .crate.zip?');
    }

    const has = (path) => !!zip.file(path);
    const text = async (path) => {
        const f = zip.file(path);
        return f ? f.async('string') : null;
    };

    if (!has('ro-crate-metadata.json')) throw new Error('Not an RO-Crate: missing ro-crate-metadata.json');

    let metadata;
    try {
        metadata = JSON.parse(await text('ro-crate-metadata.json'));
    } catch {
        throw new Error('ro-crate-metadata.json is not valid JSON');
    }

    const graph = metadata['@graph'] || [];
    const root = graph.find((e) => e['@id'] === './' || e['@type'] === 'Dataset');
    if (!root || !root.description || !root.description.includes('niBuild')) {
        throw new Error('Not a niBuild RO-Crate. Only niBuild-generated bundles are supported.');
    }

    const workflowName = root.name || 'Imported Workflow';

    if (has('nibuild_workspace.json')) {
        let snapshot;
        try {
            snapshot = JSON.parse(await text('nibuild_workspace.json'));
        } catch {
            throw new Error('nibuild_workspace.json is not valid JSON');
        }
        // A crate exported while fMRIPrep was a pipeline node holds it as one, or as its steps.
        const saved = convertLegacyPipelines({ nodes: snapshot.nodes || [], edges: snapshot.edges || [] });
        const nodes = saved.nodes.map(deserializeNode);
        const edges = saved.edges.map((e) => ({
            id: e.id,
            source: e.source,
            target: e.target,
            data: e.data || { mappings: [] },
        }));
        // The execution settings the crate was exported with (absent in older crates).
        return { name: snapshot.name || workflowName, nodes, edges, execution: executionToSave(snapshot.execution) };
    }

    const mainEntity = graph.find(
        (e) => Array.isArray(e['@type']) && e['@type'].includes('ComputationalWorkflow') && e['@type'].includes('File'),
    );
    const cwlPath = mainEntity?.['@id'];
    if (!cwlPath) throw new Error('Could not locate the main CWL workflow in the metadata');

    const cwlText = await text(cwlPath);
    if (!cwlText) throw new Error(`Main workflow file "${cwlPath}" not found in the archive`);

    const jobPath = cwlPath.replace(/\.cwl$/, '_job.yml');
    const jobText = await text(jobPath);

    return reconstructFromCWL(cwlText, jobText, workflowName);
}
