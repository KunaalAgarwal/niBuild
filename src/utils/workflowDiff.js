/**
 * Workflow serialization and diff utilities.
 * Moved from main.jsx and extended with structured diff computation.
 */
import { computeScatteredNodes, buildArrayTypedInputs } from './scatterPropagation.js';
import { topoSort } from './topoSort.js';
import { collapsePipelines, definedSteps, memberId, stepsOf } from './pipelineGraph.js';
import { getPipelineDefinition, getDefaultPipelineOptions } from '../data/pipelineDefinitions.js';

/** Get the Set of IDs for dummy nodes (supports both flat and data-nested shapes). */
export const getDummyIds = (nodes) => new Set(nodes.filter((n) => n.isDummy || n.data?.isDummy).map((n) => n.id));

/**
 * Compute boundary nodes (first/last non-dummy in topological order)
 * for a set of internal nodes and edges.
 */
export function computeBoundaryNodes(nodes, edges) {
    const nonDummyNodes = nodes.filter((n) => !n.isDummy && !n.data?.isDummy);
    if (nonDummyNodes.length === 0) return { firstNonDummy: null, lastNonDummy: null };

    const dummyIds = getDummyIds(nodes);
    const realEdges = edges.filter((e) => !dummyIds.has(e.source) && !dummyIds.has(e.target));

    let order;
    try {
        order = topoSort(nonDummyNodes, realEdges);
    } catch {
        return { firstNonDummy: null, lastNonDummy: null };
    }

    const nodeById = new Map(nonDummyNodes.map((n) => [n.id, n]));
    const firstNode = nodeById.get(order[0]);
    const lastNode = nodeById.get(order[order.length - 1]);

    return {
        firstNonDummy: firstNode?.label || firstNode?.data?.label || null,
        lastNonDummy: lastNode?.label || lastNode?.data?.label || null,
    };
}

/**
 * Serialize workspace nodes for saving as a custom workflow.
 * Strips non-serializable data (callbacks) and normalizes shape.
 */
function instanceMetadata(data) {
    const keys = ['authoringDefinition', 'authoringLabel', 'datasetId', 'stage', '_gap', 'gapStepId'];
    const fields = Object.fromEntries(keys.filter((key) => data[key] !== undefined).map((key) => [key, data[key]]));
    if (data.isCustomWorkflow) {
        fields.isCustomWorkflow = true;
        fields.customWorkflowId = data.customWorkflowId;
        fields.internalNodes = serializeNodes(data.internalNodes || []);
        fields.internalEdges = serializeEdges(data.internalEdges || []);
        fields.boundaryNodes = data.boundaryNodes;
        fields.hasValidationWarnings = data.hasValidationWarnings;
    }
    return fields;
}

export function serializeNodes(nodes) {
    return nodes.map((n) => ({
        id: n.id,
        label: n.data?.label || n.label || '',
        isDummy: n.data?.isDummy || n.isDummy || false,
        isBIDS: n.data?.isBIDS || n.isBIDS || false,
        bidsStructure: n.data?.bidsStructure || n.bidsStructure || null,
        bidsSelections: n.data?.bidsSelections || n.bidsSelections || null,
        isStandardTemplate: n.data?.isStandardTemplate || n.isStandardTemplate || false,
        templateId: n.data?.templateId || n.templateId || null,
        // Output node: its kind, and the outputs it selects for export as
        // { "<nodeId>/<outputName>": boolean } (null until first configured).
        isOutputNode: n.data?.isOutputNode || n.isOutputNode || false,
        selectedOutputs: n.data?.selectedOutputs ?? n.selectedOutputs ?? null,
        // A collapsed pipeline: its pipelineId and pipelineOptions look its
        // steps up in PIPELINE_DEFINITIONS. Once a step was edited it keeps
        // the steps themselves (pipelineGraph), and where they were placed
        // (pipelineLayout). See utils/pipelineGraph.js.
        isPipeline: n.data?.isPipeline || n.isPipeline || false,
        pipelineId: n.data?.pipelineId || n.pipelineId || null,
        pipelineOptions: n.data?.pipelineOptions || n.pipelineOptions || null,
        pipelineGraph: n.data?.pipelineGraph || n.pipelineGraph || null,
        pipelineLayout: n.data?.pipelineLayout || n.pipelineLayout || null,
        // A step of an expanded pipeline: the pipeline it collapses back into,
        // its stage, and whether niBuild lacks a CWL wrapper for it.
        pipelineMember: n.data?.pipelineMember || n.pipelineMember || null,
        stage: n.data?.stage || n.stage,
        _gap: n.data?._gap || n._gap || false,
        notes: n.data?.notes || n.notes || '',
        parameters: n.data?.parameters || n.parameters || {},
        dockerVersion: n.data?.dockerVersion || n.dockerVersion || 'latest',
        scatterInputs: n.data?.scatterInputs ?? n.scatterInputs,
        scatterMethod: n.data?.scatterMethod || n.scatterMethod,
        linkMergeOverrides: n.data?.linkMergeOverrides || n.linkMergeOverrides || {},
        whenExpression: n.data?.whenExpression || n.whenExpression || '',
        expressions: n.data?.expressions || n.expressions || {},
        operationOrder: n.data?.operationOrder || n.operationOrder || [],
        position: n.position || { x: 0, y: 0 },
        ...instanceMetadata(n.data || n),
    }));
}

/**
 * Convert a serialized (flat) node back into ReactFlow canvas format.
 * Single source of truth for deserialization — used by main.jsx and buildWorkflow.js.
 */
export function deserializeNode(n) {
    return {
        id: n.id,
        type: 'default',
        data: {
            label: n.label,
            isDummy: n.isDummy || false,
            isBIDS: n.isBIDS || false,
            bidsStructure: n.bidsStructure || null,
            bidsSelections: n.bidsSelections || null,
            isStandardTemplate: n.isStandardTemplate || false,
            templateId: n.templateId || null,
            isOutputNode: n.isOutputNode || false,
            selectedOutputs: n.selectedOutputs ?? null,
            isPipeline: n.isPipeline || false,
            pipelineId: n.pipelineId || null,
            pipelineOptions: n.pipelineOptions || null,
            pipelineGraph: n.pipelineGraph || null,
            pipelineLayout: n.pipelineLayout || null,
            pipelineMember: n.pipelineMember || null,
            stage: n.stage,
            _gap: n._gap || false,
            notes: n.notes || '',
            parameters: n.parameters || {},
            dockerVersion: n.dockerVersion || 'latest',
            scatterInputs: n.scatterInputs,
            scatterMethod: n.scatterMethod,
            linkMergeOverrides: n.linkMergeOverrides || {},
            whenExpression: n.whenExpression || '',
            expressions: n.expressions || {},
            operationOrder: n.operationOrder || [],
            ...instanceMetadata(n),
        },
        position: n.position || { x: 0, y: 0 },
    };
}

export function serializeEdges(edges) {
    return edges.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        data: {
            mappings: e.data?.mappings || [],
            ...(e.data?.pipelineOrigin ? { pipelineOrigin: e.data.pipelineOrigin } : {}),
        },
    }));
}

/** Split an Output node's selection key "<nodeId>/<outputName>"; null when it has no "/". */
function splitOutputKey(key) {
    const slash = key.indexOf('/');
    return slash === -1 ? null : { nodeId: key.slice(0, slash), outputName: key.slice(slash + 1) };
}

/**
 * An Output node's selection with its keys rewritten for nodes that were given
 * new ids (`idMap` is Map<oldId, newId>). Entries for nodes outside the map are
 * dropped; a selection that was never configured stays null.
 */
export function remapSelectedOutputs(selectedOutputs, idMap) {
    if (!selectedOutputs) return null;
    const remapped = {};
    for (const [key, isSelected] of Object.entries(selectedOutputs)) {
        const parts = splitOutputKey(key);
        const newId = parts && idMap.get(parts.nodeId);
        if (newId) remapped[`${newId}/${parts.outputName}`] = isSelected;
    }
    return remapped;
}

/* ── Change detection ─────────────────────────────────────────────
   A workspace is compared with the saved entry it is bound to. Nodes are
   matched by id and compared setting by setting; edges are matched by id
   and compared mapping by mapping. `hasUnsavedChanges` ("is anything
   different?") and `computeWorkflowDiff` ("what is different?") share
   the comparison below, so the Changes tab is enabled exactly when the
   diff has something to list.
   ─────────────────────────────────────────────────────────────────── */

const DEFAULT_SCATTER_METHOD = 'dotproduct';
const DEFAULT_MERGE_METHOD = 'merge_flattened';

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The entries of a key-value setting that `keep` accepts (none for anything that is not an object). */
function pickEntries(value, keep) {
    if (!isPlainObject(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([, v]) => keep(v)));
}

/**
 * A serialized node reduced to what change detection compares. Position is
 * layout, not content. Stored values that the workflow builder reads the same
 * way are made identical, so they never count as a change:
 *  - a parameter emptied in the panel is stored as null and read like one
 *    that was never set;
 *  - `scatterInputs` is undefined until the parameter panel first writes the
 *    node and [] from then on;
 *  - `scatterMethod` only applies with more than one scattered input, and
 *    defaults to dot product;
 *  - "merge flattened" is the merge method of an input with no stored one;
 *  - an Output node's selection is read as the outputs it marks selected on
 *    nodes that exist (see `selectedOutputKeys`).
 * `isOutputNode` marks the node's kind and is not compared: entries saved
 * before the selection was stored do not have it. A collapsed pipeline's
 * steps are compared one by one (see `compareSteps`), and where they were
 * placed is layout.
 *
 * `nodeIds` holds the ids of every node on the same side.
 */
function toComparable(node, nodeIds) {
    const {
        position: _position,
        isOutputNode: _isOutputNode,
        pipelineGraph: _pipelineGraph,
        pipelineLayout: _pipelineLayout,
        ...settings
    } = node;
    const scatterInputs = Array.isArray(settings.scatterInputs) ? settings.scatterInputs : [];
    return {
        ...settings,
        parameters: pickEntries(settings.parameters, (v) => v !== undefined && v !== null && v !== ''),
        scatterInputs,
        scatterMethod: scatterInputs.length > 1 ? settings.scatterMethod || DEFAULT_SCATTER_METHOD : null,
        linkMergeOverrides: pickEntries(settings.linkMergeOverrides, (v) => v && v !== DEFAULT_MERGE_METHOD),
        selectedOutputs: selectedOutputKeys(settings.selectedOutputs, nodeIds),
    };
}

/**
 * What the workflow builder reads from an Output node's selection: null while
 * it was never configured (the builder then exports the outputs of the final
 * steps), otherwise the selected outputs of nodes that exist, as sorted
 * "<nodeId>/<outputName>" keys.
 */
function selectedOutputKeys(selectedOutputs, nodeIds) {
    if (!isPlainObject(selectedOutputs)) return null;
    return Object.keys(selectedOutputs)
        .filter((key) => selectedOutputs[key] && nodeIds.has(splitOutputKey(key)?.nodeId))
        .sort();
}

/** Saved (flat) nodes in comparable form, keyed by id. */
function comparableNodes(serialized) {
    const nodeIds = new Set(serialized.map((n) => n.id));
    // An Output node can select the outputs of a pipeline's steps. The steps
    // keep the ids they have on the canvas while the pipeline is collapsed.
    for (const node of serialized) {
        if (node.isPipeline) for (const step of stepsOf(node).nodes) nodeIds.add(memberId(node.id, step.id));
    }
    return new Map(serialized.map((n) => [n.id, toComparable(n, nodeIds)]));
}

/** JSON.stringify replacer that emits every object's keys in sorted order. */
function withSortedKeys(_key, value) {
    if (!isPlainObject(value)) return value;
    const sorted = {};
    for (const key of Object.keys(value).sort()) sorted[key] = value[key];
    return sorted;
}

/** Deep equality that ignores the order of object keys. null and undefined are the same "not set". */
function sameValue(a, b) {
    if (a === b) return true;
    if (a == null || b == null) return a == null && b == null;
    if (typeof a !== 'object' || typeof b !== 'object') return false;
    const jsonA = JSON.stringify(a);
    const jsonB = JSON.stringify(b);
    if (jsonA === jsonB) return true;
    // Reordering keys never changes the length of the text, so a different
    // length is a real difference and the slower sorted comparison is skipped.
    if (jsonA.length !== jsonB.length) return false;
    return JSON.stringify(a, withSortedKeys) === JSON.stringify(b, withSortedKeys);
}

/** Names of the settings whose values differ between two comparable nodes. */
function differingSettings(saved, current) {
    const names = new Set([...Object.keys(saved), ...Object.keys(current)]);
    return [...names].filter((name) => !sameValue(saved[name], current[name]));
}

const mappingKey = (m) => JSON.stringify([m.sourceOutput, m.targetInput]);

/** The mappings in `list` that `other` does not have. Order is not significant. */
function mappingsNotIn(other, list) {
    const present = new Set(other.map(mappingKey));
    return list.filter((m) => !present.has(mappingKey(m)));
}

const hasEntries = ({ added, removed, modified }) => added.length + removed.length + modified.length > 0;

/**
 * Sort every node and edge of two graphs of saved nodes into added / removed /
 * modified. A modified node carries the names of its differing settings; a
 * modified edge carries the mappings it gained and lost. An edge whose
 * endpoints differ is a different connection: the old one removed, the new
 * one added.
 */
function compareGraphs(saved, current) {
    const savedNodes = comparableNodes(saved.nodes);
    const currentNodes = comparableNodes(current.nodes);
    const nodes = { added: [], removed: [], modified: [] };

    for (const [id, current] of currentNodes) {
        const saved = savedNodes.get(id);
        if (!saved) {
            nodes.added.push(current);
            continue;
        }
        const settings = differingSettings(saved, current);
        if (settings.length > 0) nodes.modified.push({ saved, current, settings });
    }
    for (const [id, saved] of savedNodes) {
        if (!currentNodes.has(id)) nodes.removed.push(saved);
    }

    const savedEdges = saved.edges;
    const currentEdges = current.edges;
    const savedEdgeById = new Map(savedEdges.map((e) => [e.id, e]));
    const currentEdgeIds = new Set(currentEdges.map((e) => e.id));
    const edges = { added: [], removed: [], modified: [] };

    for (const current of currentEdges) {
        const saved = savedEdgeById.get(current.id);
        if (!saved) {
            edges.added.push(current);
        } else if (saved.source !== current.source || saved.target !== current.target) {
            edges.removed.push(saved);
            edges.added.push(current);
        } else {
            const addedMappings = mappingsNotIn(saved.data.mappings, current.data.mappings);
            const removedMappings = mappingsNotIn(current.data.mappings, saved.data.mappings);
            if (addedMappings.length > 0 || removedMappings.length > 0) {
                edges.modified.push({ saved, current, addedMappings, removedMappings });
            }
        }
    }
    for (const saved of savedEdges) {
        if (!currentEdgeIds.has(saved.id)) edges.removed.push(saved);
    }

    return { nodes, edges, savedNodes, currentNodes, savedEdges, currentEdges };
}

/** The differences between two step graphs (see `stepsOf`), as `compareGraphs` returns them; null when none. */
function compareStepGraphs(savedSteps, currentSteps) {
    if (savedSteps === currentSteps) return null;
    const flat = ({ nodes, edges }) => ({ nodes: serializeNodes(nodes), edges: serializeEdges(edges) });
    const compared = compareGraphs(flat(savedSteps), flat(currentSteps));
    return hasEntries(compared.nodes) || hasEntries(compared.edges) ? compared : null;
}

/** True when two step graphs hold the same steps, settings and connections. */
export function sameSteps(a, b) {
    return compareStepGraphs(a, b) === null;
}

/**
 * The differences between the steps of one pipeline as saved and as it is
 * now; null when there are none. The steps an option switches on or off are
 * left out with their connections, on both sides: the option's own row tells
 * that change, and what it does to the steps that stay is part of it.
 */
function compareSteps(savedPipeline, currentPipeline) {
    const before = definedSteps(savedPipeline);
    const after = definedSteps(currentPipeline);
    if (before === after) return compareStepGraphs(stepsOf(savedPipeline), stepsOf(currentPipeline));

    const was = new Set(before.nodes.map((s) => s.id));
    const is = new Set(after.nodes.map((s) => s.id));
    const stays = (id) => was.has(id) === is.has(id);
    const staying = ({ nodes, edges }) => ({
        nodes: nodes.filter((n) => stays(n.id)),
        edges: edges.filter((e) => stays(e.source) && stays(e.target)),
    });
    return compareStepGraphs(staying(stepsOf(savedPipeline)), staying(stepsOf(currentPipeline)));
}

/**
 * Compare a workspace with a saved entry. A pipeline counts the same whether
 * it is expanded or collapsed: both sides are compared collapsed, and a
 * pipeline on both sides then has its steps compared (`steps` on its
 * modified entry). `saved` and `current` are the two sides as compared.
 */
function compareContent(savedWorkflow, workspace) {
    const collapsed = ({ nodes, edges }) => collapsePipelines(serializeNodes(nodes || []), serializeEdges(edges || []));
    const saved = collapsed(savedWorkflow);
    const current = collapsed(workspace);
    const compared = compareGraphs(saved, current);

    const savedPipelines = new Map(saved.nodes.filter((n) => n.isPipeline).map((n) => [n.id, n]));
    for (const pipeline of current.nodes) {
        const steps = savedPipelines.has(pipeline.id) && compareSteps(savedPipelines.get(pipeline.id), pipeline);
        if (!steps) continue;
        let entry = compared.nodes.modified.find((m) => m.current.id === pipeline.id);
        if (!entry) {
            entry = {
                saved: compared.savedNodes.get(pipeline.id),
                current: compared.currentNodes.get(pipeline.id),
                settings: [],
            };
            compared.nodes.modified.push(entry);
        }
        entry.steps = steps;
    }
    return { ...compared, saved, current };
}

/**
 * True when the workspace differs from the saved entry it is bound to.
 * Node positions are not compared, nor are names: a bound workspace takes its
 * name from the saved entry (see the name-ownership note in useWorkspaces.js),
 * so a name is never an unsaved change.
 */
export function hasUnsavedChanges(workspace, savedWorkflow) {
    if (!workspace || !savedWorkflow) return false;
    const { nodes, edges } = compareContent(savedWorkflow, workspace);
    return hasEntries(nodes) || hasEntries(edges);
}

/* ── Diff rows ────────────────────────────────────────────────── */

const SETTING_NAMES = {
    pipelineOptions: 'Options',
    parameters: 'Parameters',
    dockerVersion: 'Docker Version',
    whenExpression: 'Conditional',
    expressions: 'Expressions',
    scatterInputs: 'Scatter',
    scatterMethod: 'Scatter Method',
    linkMergeOverrides: 'Multiple Input',
    operationOrder: 'Operation Order',
    bidsStructure: 'Dataset',
    bidsSubjects: 'Subjects',
    bidsSelections: 'Outputs',
    selectedOutputs: 'Outputs',
    notes: 'Notes',
};

/**
 * Settings itemised for a modified node as "old → new", by node type. I/O,
 * template and BIDS nodes have notes only (a BIDS node's data is listed by
 * `bidsDataRows`, an Output node's selection by `outputSelectionRow`). A
 * pipeline lists its options first. A rename is reported through the entry's
 * `label` / `savedLabel` instead of a row.
 */
const IO_NODE_SETTINGS = ['notes'];
const OPERATIONAL_NODE_SETTINGS = [
    'parameters',
    'dockerVersion',
    'whenExpression',
    'expressions',
    'scatterInputs',
    'scatterMethod',
    'linkMergeOverrides',
    'operationOrder',
    'notes',
];

const PIPELINE_NODE_SETTINGS = ['pipelineOptions', ...OPERATIONAL_NODE_SETTINGS];

function itemisedSettings(node) {
    if (node.isPipeline) return PIPELINE_NODE_SETTINGS;
    return node.isDummy || node.isBIDS ? IO_NODE_SETTINGS : OPERATIONAL_NODE_SETTINGS;
}

/** Key-value settings, itemised one key per row. */
const KEYED_SETTINGS = new Set(['pipelineOptions', 'parameters', 'expressions', 'linkMergeOverrides']);

/** Order of a modified node's rows, including the rows derived from the graph. */
const ROW_ORDER = [
    'pipelineOptions',
    'parameters',
    'dockerVersion',
    'whenExpression',
    'expressions',
    'scatterInputs',
    'scatterMethod',
    'scatterPropagation',
    'gatherStatus',
    'linkMergeOverrides',
    'operationOrder',
    'bidsStructure',
    'bidsSubjects',
    'bidsSelections',
    'selectedOutputs',
    'notes',
];

/** Per-key differences of a key-value setting: [{ key, saved, current }], null meaning "not set". */
function diffEntries(saved, current) {
    const before = isPlainObject(saved) ? saved : {};
    const after = isPlainObject(current) ? current : {};
    const rows = [];
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
        if (!sameValue(before[key], after[key])) {
            rows.push({ key, saved: before[key] ?? null, current: after[key] ?? null });
        }
    }
    return rows;
}

/** Name and size of a loaded BIDS dataset, or null when none is loaded. */
function datasetSummary(bidsStructure) {
    if (!bidsStructure) return null;
    return {
        name: bidsStructure.datasetName || '',
        subjectCount: Object.keys(bidsStructure.subjects || {}).length,
    };
}

/**
 * What a BIDS node currently selects: its output groups (one per output
 * port) and how many of the dataset's subjects feed them.
 */
function selectionSummary(node) {
    const groups = node.bidsSelections?.selections || {};
    const names = Object.keys(groups);
    const total = node.bidsStructure?.subjects ? Object.keys(node.bidsStructure.subjects).length : null;
    // Every output group stores the same subject choice: 'all' or a list of ids.
    const chosen = names.length > 0 ? groups[names[0]].subjects : null;
    return {
        subjects: {
            all: chosen === 'all',
            count: Array.isArray(chosen) ? chosen.length : null,
            total,
        },
        outputs: names.map((name) => ({
            name,
            datatype: groups[name].datatype || '',
            suffix: groups[name].suffix || '',
            task: groups[name].task || null,
            run: groups[name].run || null,
            events: !!groups[name].include_events,
            sidecarParams: groups[name].extract_sidecar_params || [],
        })),
    };
}

/**
 * Rows for a BIDS node's data. It is listed as it is now rather than as
 * before / after, so `saved` is always null: the dataset when a new one was
 * loaded, then the subjects and the output groups the node selects.
 */
function bidsDataRows(current, changed) {
    const rows = [];
    const row = (property, values) => rows.push({ property, displayName: SETTING_NAMES[property], ...values });

    if (changed.has('bidsStructure')) {
        row('bidsStructure', { saved: null, current: datasetSummary(current.bidsStructure) });
    }
    // The subject count is read against the dataset, so a new dataset
    // re-lists the selection as well.
    if (changed.has('bidsStructure') || changed.has('bidsSelections')) {
        const { subjects, outputs } = selectionSummary(current);
        if (outputs.length === 0) {
            row('bidsSelections', { saved: null, current: null });
        } else {
            row('bidsSubjects', { saved: null, current: subjects });
            row('bidsSelections', {
                subChanges: outputs.map((output) => ({ key: output.name, saved: null, current: output })),
            });
        }
    }
    return rows;
}

/**
 * Row for an Output node's selection. Like a BIDS node's data it is listed as
 * it is now, so `saved` is always null: one line per node, in canvas order,
 * naming the outputs selected from it. `selectedKeys` is the comparable form
 * from `selectedOutputKeys`.
 */
function outputSelectionRow(selectedKeys, nodeIdsInOrder, nameOf) {
    const row = { property: 'selectedOutputs', displayName: SETTING_NAMES.selectedOutputs };
    // Not configured: the builder exports the outputs of the final steps.
    if (selectedKeys === null) return { ...row, saved: null, current: 'default' };

    const outputsByNode = new Map();
    for (const key of selectedKeys) {
        const { nodeId, outputName } = splitOutputKey(key);
        if (!outputsByNode.has(nodeId)) outputsByNode.set(nodeId, []);
        outputsByNode.get(nodeId).push(outputName);
    }
    if (outputsByNode.size === 0) return { ...row, saved: null, current: null };
    return {
        ...row,
        subChanges: nodeIdsInOrder
            .filter((id) => outputsByNode.has(id))
            .map((id) => ({ key: nameOf(id), saved: null, current: outputsByNode.get(id) })),
    };
}

/**
 * Rows for the itemised settings of one modified node, keyed by property.
 * Values are raw; null means "not set".
 *  - simple setting:    { property, displayName, saved, current }
 *  - key-value setting: { property, displayName, subChanges: [{ key, saved, current }] }
 */
function settingRows({ saved, current, settings }) {
    const changed = new Set(settings);
    const rows = new Map();
    if (current.isBIDS) {
        for (const row of bidsDataRows(current, changed)) rows.set(row.property, row);
    }
    for (const property of itemisedSettings(current)) {
        if (!changed.has(property)) continue;
        const displayName = SETTING_NAMES[property];
        if (KEYED_SETTINGS.has(property)) {
            const subChanges = diffEntries(saved[property], current[property]);
            if (subChanges.length > 0) rows.set(property, { property, displayName, subChanges });
        } else {
            rows.set(property, {
                property,
                displayName,
                saved: saved[property] ?? null,
                current: current[property] ?? null,
            });
        }
    }
    return rows;
}

/**
 * Settings rows for an added node. Everything is new, so `saved` is always
 * null. Only non-empty / non-default values are listed: an added node with
 * nothing configured shows its name in the Added section and nothing else.
 */
function addedNodeRows(node) {
    const rows = new Map();
    if (node.isBIDS) {
        const allSettings = new Set(Object.keys(node));
        for (const row of bidsDataRows(node, allSettings)) rows.set(row.property, row);
    }
    for (const property of itemisedSettings(node)) {
        const value = node[property];
        const displayName = SETTING_NAMES[property];
        if (property === 'pipelineOptions') {
            // A new pipeline lists the options that are not at their default.
            const defaults = getDefaultPipelineOptions(getPipelineDefinition(node.pipelineId) || {});
            const subChanges = diffEntries(defaults, value).map((sub) => ({ ...sub, saved: null }));
            if (subChanges.length > 0) rows.set(property, { property, displayName, subChanges });
        } else if (KEYED_SETTINGS.has(property)) {
            const subChanges = diffEntries({}, value);
            if (subChanges.length > 0) rows.set(property, { property, displayName, subChanges });
        } else if (value !== null && value !== undefined && value !== '' && value !== 'latest') {
            rows.set(property, { property, displayName, saved: null, current: value });
        }
    }
    return rows;
}

/* ── Multi-input helpers ─────────────────────────────────────── */

/**
 * Build a map of which target node inputs have multiple sources wired to them.
 * Returns Map<targetNodeId, Set<inputName>> for inputs with >1 source.
 */
function buildMultiSourceMap(edges) {
    // Count sources per (targetNode, inputName)
    const counts = new Map(); // nodeId → Map<inputName, count>
    for (const edge of edges) {
        const mappings = edge.data?.mappings || [];
        for (const m of mappings) {
            if (!counts.has(edge.target)) counts.set(edge.target, new Map());
            const nodeMap = counts.get(edge.target);
            nodeMap.set(m.targetInput, (nodeMap.get(m.targetInput) || 0) + 1);
        }
    }
    // Filter to only multi-source inputs
    const result = new Map();
    for (const [nodeId, inputMap] of counts) {
        const multiInputs = new Set();
        for (const [inputName, count] of inputMap) {
            if (count > 1) multiInputs.add(inputName);
        }
        if (multiInputs.size > 0) result.set(nodeId, multiInputs);
    }
    return result;
}

/* ── Scatter propagation helpers ──────────────────────────────── */

/** Check if a flat node is itself a scatter source (not just downstream-propagated). */
function isScatterSource(flatNode) {
    if (!flatNode) return false;
    if (flatNode.scatterInputs?.length > 0) return true;
    if (flatNode.isBIDS && flatNode.bidsSelections) return true;
    return false;
}

/**
 * Wrap flat-shape nodes into the { id, data: {...} } shape that
 * computeScatteredNodes expects, then run propagation.
 */
function computePropagation(flatNodes, flatEdges) {
    // Wrap flat nodes → { id, data: { ... } }
    const wrappedNodes = flatNodes.map((n) => ({
        id: n.id,
        data: {
            label: n.label,
            isDummy: n.isDummy,
            isBIDS: n.isBIDS,
            scatterInputs: n.scatterInputs,
            bidsSelections: n.bidsSelections,
            isCustomWorkflow: n.isCustomWorkflow,
            internalNodes: n.internalNodes,
        },
    }));

    // Filter out non-BIDS dummy nodes and their edges (same as workflowCanvas.jsx)
    const dummyIds = new Set(wrappedNodes.filter((n) => n.data.isDummy && !n.data.isBIDS).map((n) => n.id));
    const realNodes = wrappedNodes.filter((n) => !n.data.isDummy || n.data.isBIDS);
    const realEdges = flatEdges.filter((e) => !dummyIds.has(e.source) && !dummyIds.has(e.target));

    const arrayTypedInputs = buildArrayTypedInputs(flatNodes);
    return computeScatteredNodes(realNodes, realEdges, arrayTypedInputs);
}

/* ── Structured diff ──────────────────────────────────────────── */

/**
 * The entries of one comparison (see `compareGraphs`) as the Changes tab lists
 * them: `{ nodes, edges }`, each sorted into added / removed / modified.
 * `nameOf` names a node by its id.
 */
function describeComparison(compared, nameOf) {
    const { savedNodes, currentNodes, savedEdges, currentEdges } = compared;

    // ── Rows per modified node ────────────────────────────────
    // A pipeline that differs only in its steps has no entry of its own: its
    // steps are listed instead (see `computeWorkflowDiff`).
    const rowsByNode = new Map(
        compared.nodes.modified
            .filter((entry) => entry.settings.length > 0)
            .map((entry) => [entry.current.id, settingRows(entry)]),
    );
    const rowsFor = (id) => {
        if (!rowsByNode.has(id)) rowsByNode.set(id, new Map());
        return rowsByNode.get(id);
    };
    // Rows derived from the graph only apply to nodes present on both sides.
    const onBothSides = (id) => savedNodes.has(id) && currentNodes.has(id);

    // ── Output node selection (named through the canvas, so added here) ──
    // What an Output node can select from, in canvas order: every node, and
    // the steps of every pipeline (see `comparableNodes`).
    const selectableIds = compared.current
        ? compared.current.nodes.flatMap((n) =>
              n.isPipeline ? [n.id, ...stepsOf(n).nodes.map((step) => memberId(n.id, step.id))] : [n.id],
          )
        : [...currentNodes.keys()];
    for (const { current, settings } of compared.nodes.modified) {
        if (!settings.includes('selectedOutputs')) continue;
        rowsFor(current.id).set('selectedOutputs', outputSelectionRow(current.selectedOutputs, selectableIds, nameOf));
    }

    // ── Scatter propagation and gathering (derived from the graph) ──
    const savedSpread = computePropagation([...savedNodes.values()], savedEdges);
    const currentSpread = computePropagation([...currentNodes.values()], currentEdges);

    for (const id of currentSpread.scatteredNodeIds) {
        if (!onBothSides(id) || savedSpread.scatteredNodeIds.has(id)) continue;
        if (isScatterSource(currentNodes.get(id))) continue;
        rowsFor(id).set('scatterPropagation', {
            property: 'scatterPropagation',
            displayName: 'Scatter',
            saved: null,
            current: 'from upstream',
        });
    }
    for (const id of savedSpread.scatteredNodeIds) {
        if (!onBothSides(id) || currentSpread.scatteredNodeIds.has(id)) continue;
        if (isScatterSource(savedNodes.get(id))) continue;
        rowsFor(id).set('scatterPropagation', {
            property: 'scatterPropagation',
            displayName: 'Scatter',
            saved: 'from upstream',
            current: null,
        });
    }
    for (const id of currentSpread.gatherNodeIds) {
        if (!onBothSides(id) || savedSpread.gatherNodeIds.has(id)) continue;
        rowsFor(id).set('gatherStatus', {
            property: 'gatherStatus',
            displayName: 'Gather',
            saved: null,
            current: 'scattered inputs',
        });
    }
    for (const id of savedSpread.gatherNodeIds) {
        if (!onBothSides(id) || currentSpread.gatherNodeIds.has(id)) continue;
        rowsFor(id).set('gatherStatus', {
            property: 'gatherStatus',
            displayName: 'Gather',
            saved: 'scattered inputs',
            current: null,
        });
    }

    // ── Multiple-input merging ────────────────────────────────
    // An input merges once several sources are wired to it, so the edges
    // decide whether a merge method is in effect and the node's stored method
    // decides which. Both feed one "Multiple Input" row per node.
    const savedMulti = buildMultiSourceMap(savedEdges);
    const currentMulti = buildMultiSourceMap(currentEdges);

    for (const id of new Set([...savedMulti.keys(), ...currentMulti.keys()])) {
        if (!onBothSides(id)) continue;
        const saved = savedNodes.get(id);
        const current = currentNodes.get(id);
        if (current.isDummy) continue;

        const wasMerged = savedMulti.get(id) || new Set();
        const isMerged = currentMulti.get(id) || new Set();
        const subChanges = [];
        for (const input of new Set([...wasMerged, ...isMerged])) {
            const before = wasMerged.has(input) ? saved.linkMergeOverrides[input] || DEFAULT_MERGE_METHOD : null;
            const after = isMerged.has(input) ? current.linkMergeOverrides[input] || DEFAULT_MERGE_METHOD : null;
            if (before !== after) subChanges.push({ key: input, saved: before, current: after });
        }

        // Keep a stored method that changed on an input merged on neither side.
        for (const stored of rowsByNode.get(id)?.get('linkMergeOverrides')?.subChanges || []) {
            if (!wasMerged.has(stored.key) && !isMerged.has(stored.key)) subChanges.push(stored);
        }

        if (subChanges.length > 0) {
            rowsFor(id).set('linkMergeOverrides', {
                property: 'linkMergeOverrides',
                displayName: SETTING_NAMES.linkMergeOverrides,
                subChanges,
            });
        }
    }

    // ── Result ────────────────────────────────────────────────
    const modifiedNodes = [];
    for (const [id, current] of currentNodes) {
        const rows = rowsByNode.get(id);
        if (!rows) continue;
        modifiedNodes.push({
            id,
            name: nameOf(id),
            label: current.label,
            savedLabel: savedNodes.get(id).label,
            changes: ROW_ORDER.filter((property) => rows.has(property)).map((property) => rows.get(property)),
        });
    }

    const describeEdge = (edge) => ({
        id: edge.id,
        sourceName: nameOf(edge.source),
        targetName: nameOf(edge.target),
    });
    const withMappings = (edge) => ({ ...describeEdge(edge), mappings: edge.data.mappings });

    return {
        nodes: {
            added: compared.nodes.added.map((node) => {
                const rows = addedNodeRows(node);
                return {
                    id: node.id,
                    name: nameOf(node.id),
                    changes: ROW_ORDER.filter((p) => rows.has(p)).map((p) => rows.get(p)),
                };
            }),
            removed: compared.nodes.removed.map((node) => ({ id: node.id, name: nameOf(node.id) })),
            modified: modifiedNodes,
        },
        edges: {
            added: compared.edges.added.map(withMappings),
            removed: compared.edges.removed.map(withMappings),
            modified: compared.edges.modified.map(({ current, addedMappings, removedMappings }) => ({
                ...describeEdge(current),
                addedMappings,
                removedMappings,
            })),
        },
    };
}

/** The labels a pipeline's definition gives to more than one step. */
function repeatedStepLabels(pipelineId) {
    const seen = new Set();
    const repeated = new Set();
    for (const { label } of getPipelineDefinition(pipelineId)?.nodes || []) {
        if (seen.has(label)) repeated.add(label);
        seen.add(label);
    }
    return repeated;
}

/**
 * Structured diff between a saved workflow and the current workspace.
 *
 * @param {Object} savedWorkflow - The saved entry { name, nodes, edges, ... }
 * @param {Object} currentWorkspace - The current workspace { name, nodes, edges, ... }
 * @returns {{
 *   nodes: {
 *     added: Array<{ id, name }>,
 *     removed: Array<{ id, name }>,
 *     modified: Array<{ id, name, label, savedLabel, changes: Array<Object> }>,
 *   },
 *   edges: {
 *     added: Array<{ id, sourceName, targetName, mappings }>,
 *     removed: Array<{ id, sourceName, targetName, mappings }>,
 *     modified: Array<{ id, sourceName, targetName, addedMappings, removedMappings }>,
 *   },
 *   hasDifferences: boolean,
 * }} `changes` holds the rows described at `settingRows`. A modified node
 * whose only difference is its label has no rows. Changes to the steps of a
 * pipeline are entries of the same lists, named "<pipeline> › <step>",
 * whether the pipeline is expanded or collapsed.
 */
export function computeWorkflowDiff(savedWorkflow, currentWorkspace) {
    const compared = compareContent(savedWorkflow, currentWorkspace);

    // The canvas numbers nodes that share a label ("bet (2)"); list them under
    // the same names. A removed node only has its saved label.
    const canvasNames = new Map();
    for (const node of currentWorkspace.nodes || []) {
        const name = node.data?.displayLabel || node.data?.label || node.label;
        if (name) canvasNames.set(node.id, name);
    }
    const labelOf = (id) => compared.currentNodes.get(id)?.label || compared.savedNodes.get(id)?.label;

    // A step is named after its pipeline. While the pipeline is collapsed its
    // steps have no canvas name, and a tool the pipeline runs more than once
    // is told apart by its step id.
    const stepNames = new Map();
    for (const side of [compared.saved, compared.current]) {
        for (const pipeline of side.nodes.filter((n) => n.isPipeline)) {
            const pipelineName = canvasNames.get(pipeline.id) || pipeline.label;
            const repeated = repeatedStepLabels(pipeline.pipelineId);
            for (const step of stepsOf(pipeline).nodes) {
                const id = memberId(pipeline.id, step.id);
                const ownName =
                    canvasNames.get(id) || (repeated.has(step.label) ? `${step.label} (${step.id})` : step.label);
                stepNames.set(id, `${pipelineName} › ${ownName}`);
            }
        }
    }
    const nameOf = (id) => stepNames.get(id) || canvasNames.get(id) || labelOf(id) || id;

    const result = describeComparison(compared, nameOf);

    // Changes to a pipeline's steps follow the workflow's own, in the same lists.
    for (const { current: pipeline, steps } of compared.nodes.modified) {
        if (!steps) continue;
        const inPipeline = (id) => memberId(pipeline.id, id);
        const inner = describeComparison(steps, (stepId) => nameOf(inPipeline(stepId)));
        for (const section of ['nodes', 'edges']) {
            for (const kind of ['added', 'removed', 'modified']) {
                const entries = inner[section][kind].map((entry) => ({ ...entry, id: inPipeline(entry.id) }));
                result[section][kind].push(...entries);
            }
        }
    }

    result.hasDifferences = hasEntries(result.nodes) || hasEntries(result.edges);
    return result;
}
