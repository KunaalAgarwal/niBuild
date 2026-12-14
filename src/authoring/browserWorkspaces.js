import { applyEdits, checkGraphResources, fromCanvasGraph, normalizeGraph, toCanvasGraph } from './domain.js';
import { BUILDER_VERSION, CATALOG_VERSION } from './version.js';
import { authoringError, canonicalJSON, createRevisionStore } from './revisionStore.js';
import { serializeEdges, serializeNodes } from '../utils/workflowDiff.js';
import { executionToSave, normalizeExecution } from '../utils/executionSettings.js';

// A revision holds the workflow's execution settings beside its graph: the
// ones that can be used, {} when none are set.
function initialSnapshot({ workflowId, name, notes = '', kind = 'workflow', catalogVersion, graph, execution }) {
    const workflow = { workflowId, name, notes, kind, catalogVersion, builderVersion: BUILDER_VERSION, revision: 1 };
    return { schemaVersion: 1, workflow, graph: normalizeGraph(graph), execution: normalizeExecution(execution) };
}

export function currentVersions(workflow) {
    return workflow.catalogVersion === CATALOG_VERSION && workflow.builderVersion === BUILDER_VERSION;
}

function readCanvas(workspace) {
    return {
        name: workspace.name || 'Untitled workflow',
        notes: workspace.authoringNotes || '',
        graph: fromCanvasGraph(workspace),
        // What the Execution tab holds that can be used. A value still being typed is not recorded.
        execution: normalizeExecution(workspace.execution),
    };
}

// Revisions stored before execution settings were recorded have no `execution`
// and no node of theirs has `resources`. Such a revision says nothing about
// either, so what the editor holds stays: the step resources are written onto
// the nodes that the revision and the canvas share (same id and tool, also
// inside a custom node), and the workspace keeps its settings. The next
// revision then records both.
function withEditorResources(graph, previous) {
    if (!previous?.nodes?.length) return graph;
    let held;
    try {
        held = fromCanvasGraph({ nodes: previous.nodes, edges: [] }).nodes;
    } catch {
        return graph;
    }
    const carry = (nodes, editorNodes) => {
        const byId = new Map(editorNodes.map((n) => [n.id, n]));
        return nodes.map((node) => {
            const own = byId.get(node.id);
            if (own?.kind !== node.kind) return node;
            if (node.kind === 'custom')
                return { ...node, graph: { ...node.graph, nodes: carry(node.graph.nodes, own.graph.nodes) } };
            const same = node.kind === 'tool' && own.toolId === node.toolId;
            return same && own.resources ? { ...node, resources: own.resources } : node;
        });
    };
    return { ...graph, nodes: carry(graph.nodes, held) };
}
const withoutResources = (graph) => ({
    ...graph,
    nodes: graph.nodes.map(({ resources: _resources, ...node }) =>
        node.kind === 'custom' ? { ...node, graph: withoutResources(node.graph) } : node,
    ),
});

// Whether the canvas of `workspace` reads as `graph` does.
function showsGraph(workspace, graph) {
    if (!workspace?.nodes) return false;
    try {
        return canonicalJSON(fromCanvasGraph(workspace)) === canonicalJSON(graph);
    } catch {
        return false;
    }
}

// How a revision would record one canvas node, or null when it cannot be read.
function readNode(node) {
    try {
        return canonicalJSON(fromCanvasGraph({ nodes: [node], edges: [] }).nodes[0]);
    } catch {
        return null;
    }
}

/**
 * The canvas of a revision, with what only the editor holds.
 *
 * `canvas` is toCanvasGraph(snapshotGraph). `previous` is the canvas it
 * replaces: canvas nodes, or saved nodes for a library entry. A canvas node
 * that the revision records exactly as it stands is kept as it is, with the
 * fields a revision does not record.
 *
 * A revision stored while fMRIPrep could expand into its steps holds those
 * steps, and they read as one node (utils/legacyPipelines.js). The revision
 * has no node of that id: the parameters, notes and step resources of the
 * pipeline node were only recorded on the canvas, so they are taken from there.
 */
export function keepCanvasOnlyFields(canvas, snapshotGraph, previous) {
    if (!previous?.nodes?.length) return canvas;
    const before = new Map(previous.nodes.map((n) => [n.id, n]));
    const recorded = new Map(snapshotGraph.nodes.map((n) => [n.id, n]));
    const nodes = canvas.nodes.map((node) => {
        const old = before.get(node.id);
        const record = recorded.get(node.id);
        if (old?.data && record && readNode(old) === canonicalJSON(record)) return old;
        const kept = !record && old && (old.data ?? old);
        if (kept?.label !== node.data.label) return node;
        const { parameters = node.data.parameters, notes = node.data.notes, resources } = kept;
        return { ...node, data: { ...node.data, parameters, notes, ...(resources !== undefined && { resources }) } };
    });
    return { ...canvas, nodes };
}

// Each projected GUI state has a specific revision, including while its asynchronous
// commit is pending. A later GUI edit builds on that promise, never on a newly read
// head that the editor has not displayed.
export function createBrowserWorkspaces({ install, warn, store = createRevisionStore() }) {
    const slots = new Map();
    let channel;

    function enqueue(slot, fn) {
        const result = slot.pending.then(fn);
        slot.pending = result.catch(() => {});
        return result;
    }

    // The canvas that holds the slot's latest durable revision, or else the one on
    // screen. An edit that was rejected is not in the first, so replacing the canvas
    // from it brings back what that edit removed.
    const canvasOf = (slot) => slot?.durable?.canvas ?? slot?.workspace;

    // Writes a revision to the editor. `install` gets, last, what the revision
    // records besides the graph: { execution } with the settings to show
    // (undefined when none are set), or {} for a revision that predates them.
    //
    // A revision that changed the settings, the name or the notes leaves the graph
    // as the canvas on screen holds it. `install` then gets the nodes and edges of
    // that canvas, the same arrays, so that the editor has nothing to draw again
    // and keeps its undo steps.
    function project(slot, snapshot, create = false, previous = canvasOf(slot)) {
        const recorded = Object.hasOwn(snapshot, 'execution');
        const graph = recorded ? snapshot.graph : withEditorResources(snapshot.graph, previous);
        const built = keepCanvasOnlyFields(toCanvasGraph(graph), graph, previous);
        const { name, notes, revision } = snapshot.workflow;
        const onScreen = !create && !slot.libraryOnly && showsGraph(slot.workspace, fromCanvasGraph(built));
        const canvas = onScreen ? { nodes: slot.workspace.nodes, edges: slot.workspace.edges } : built;
        const view = slot.libraryOnly
            ? { nodes: serializeNodes(canvas.nodes), edges: serializeEdges(canvas.edges) }
            : canvas;
        // The signature is that of the revision. Where the editor kept settings or
        // resources of its own, the canvas reads differently and they are committed.
        const shown = fromCanvasGraph(view);
        slot.signature = canonicalJSON({
            graph: recorded ? shown : withoutResources(shown),
            name,
            notes,
            execution: normalizeExecution(snapshot.execution),
        });
        slot.durable = { signature: slot.signature, canvas: view };
        slot.base = Promise.resolve(revision);
        const settings = recorded ? { execution: executionToSave(snapshot.execution) } : {};
        install(snapshot.workflow, canvas, create, slot.libraryOnly, settings);
    }

    function newSlot() {
        return {
            pending: Promise.resolve(),
            epoch: 0,
            base: null,
            signature: null,
            workspace: null,
            durable: null,
            closed: false,
        };
    }

    // `workspace` was read as `signature` and a revision now holds that content.
    // Prefer the canvas on screen when it still reads the same: it is the newer object.
    function settle(slot, signature, workspace) {
        slot.durable = { signature, canvas: slot.signature === signature ? slot.workspace : workspace };
    }

    function publish(snapshot) {
        const { workflowId, revision } = snapshot.workflow;
        channel?.postMessage({ workflowId, revision });
    }

    // Call from a layout effect. Viewport, selection, callbacks and other UI-only
    // changes do not generate revisions.
    function observe(openWorkspaces, savedEntries = []) {
        const openIds = new Set(openWorkspaces.map((ws) => ws.id));
        const workspaces = [
            ...openWorkspaces,
            ...savedEntries
                .filter((entry) => !openIds.has(entry.id))
                .map((entry) => ({
                    ...entry,
                    authoringKind: entry.kind || 'custom-node',
                    authoringNotes: entry.notes,
                    libraryOnly: true,
                })),
        ];
        for (const [id, slot] of slots) {
            if (workspaces.some((ws) => ws.id === id)) continue;
            slot.closed = true;
            slots.delete(id);
        }
        for (const ws of workspaces) {
            let slot = slots.get(ws.id);
            const previous = slot?.workspace;
            if (previous === ws) continue;
            if (!slot) {
                slot = newSlot();
                slots.set(ws.id, slot);
            }
            if (previous && Boolean(slot.libraryOnly) !== Boolean(ws.libraryOnly)) {
                // A closed live canvas becomes a manager entry (or the reverse).
                // Rehydrate from its durable head before accepting new changes.
                slot.signature = null;
                slot.base = null;
                slot.durable = null;
            }
            slot.libraryOnly = Boolean(ws.libraryOnly);
            slot.workspace = ws;
            if (
                previous &&
                previous.nodes === ws.nodes &&
                previous.edges === ws.edges &&
                previous.name === ws.name &&
                previous.authoringNotes === ws.authoringNotes &&
                previous.execution === ws.execution &&
                Boolean(previous.libraryOnly) === Boolean(ws.libraryOnly)
            )
                continue;
            let content;
            try {
                content = readCanvas(ws);
            } catch (error) {
                slot.error = error;
                warn(error.message);
                continue;
            }
            const signature = canonicalJSON(content);
            if (signature === slot.signature) {
                // Same content, newer canvas: the editor changed something a revision does not record.
                if (slot.durable?.signature === signature) slot.durable.canvas = ws;
                continue;
            }
            const epoch = ++slot.epoch;
            const base = slot.base;
            slot.signature = signature;
            const commit = enqueue(slot, async () => {
                if (!base) {
                    const seed = initialSnapshot({
                        ...content,
                        workflowId: ws.id,
                        kind: ws.authoringKind,
                        catalogVersion: CATALOG_VERSION,
                    });
                    const snapshot = await store.create(seed, { existing: true });
                    // Reopen durable data after a reload, even if the legacy localStorage
                    // debounce never ran. An edit made during hydration retains its old base.
                    const { name, notes } = snapshot.workflow;
                    const execution = normalizeExecution(snapshot.execution);
                    const same = canonicalJSON({ name, notes, graph: snapshot.graph, execution }) === signature;
                    if (!same || !currentVersions(snapshot.workflow)) {
                        if (slot.epoch === epoch && !slot.closed) project(slot, snapshot);
                        else
                            throw authoringError(
                                'REVISION_CONFLICT',
                                'The saved workflow changed while opening it.',
                                409,
                            );
                    } else settle(slot, signature, ws);
                    return snapshot.workflow.revision;
                }
                const baseRevision = await base;
                const operations = [
                    { op: 'replace_graph', graph: content.graph },
                    { op: 'set_metadata', name: content.name, notes: content.notes },
                    { op: 'set_execution', execution: content.execution },
                ];
                const { snapshot } = await store.commit(
                    ws.id,
                    { baseRevision, requestId: crypto.randomUUID(), operations },
                    (current, edits) => applyEdits(current, edits),
                );
                settle(slot, signature, ws);
                publish(snapshot);
                return snapshot.workflow.revision;
            });
            slot.base = commit;
            commit.then(
                () => {
                    if (slot.epoch === epoch) slot.error = null;
                },
                async (error) => {
                    if (slot.closed || epoch !== slot.epoch) return;
                    slot.error = error;
                    if (error.code === 'REVISION_CONFLICT') {
                        try {
                            const head = await store.get(ws.id);
                            if (slot.closed || epoch !== slot.epoch) return;
                            project(slot, head);
                            slot.error = null;
                        } catch (reloadError) {
                            warn(reloadError.message);
                        }
                    } else {
                        // Local editing still works when the browser cannot persist. A later
                        // canvas change retries initialization against the durable head.
                        slot.base = null;
                        warn('Could not persist this workspace revision. ' + error.message);
                    }
                },
            );
        }
    }

    function listen() {
        if (typeof BroadcastChannel === 'undefined') return () => {};
        const subscription = new BroadcastChannel('niBuild-authoring-revisions');
        channel = subscription;
        subscription.onmessage = ({ data }) => {
            const slot = slots.get(data?.workflowId);
            if (!slot) return;
            const epoch = slot.epoch;
            enqueue(slot, async () => {
                const revision = await slot.base;
                if (slot.closed || epoch !== slot.epoch || revision >= data.revision) return;
                const head = await store.get(data.workflowId);
                if (!slot.closed && epoch === slot.epoch) project(slot, head);
            }).catch((error) => warn(error.message));
        };
        return () => {
            subscription.close();
            channel = null;
        };
    }

    async function getWorkflow({ workflowId, revision }) {
        const slot = slots.get(workflowId);
        if (slot) {
            await slot.pending;
            if (slot.error && revision === undefined) throw slot.error;
        }
        // A revision stored while fMRIPrep was a pipeline node is served as it would be written now,
        // and one stored before execution settings were recorded as having none.
        const snapshot = await store.get(workflowId, revision);
        return {
            ...snapshot,
            graph: normalizeGraph(snapshot.graph),
            execution: normalizeExecution(snapshot.execution),
        };
    }

    async function applyWorkflowEdits({ workflowId, ...payload }, { signal } = {}) {
        const slot = slots.get(workflowId);
        const apply = async () => {
            signal?.throwIfAborted();
            if (slot?.closed) throw authoringError('WORKSPACE_UNAVAILABLE', 'The workspace was closed.', 410);
            if (slot?.error) throw slot.error;
            const epoch = slot?.epoch;
            const { snapshot, replayed } = await store.commit(
                workflowId,
                payload,
                (current, ops) => applyEdits(current, ops),
                { signal },
            );
            if (!replayed && snapshot.workflow.revision !== payload.baseRevision) {
                if (slot && !slot.closed && slot.epoch === epoch) project(slot, snapshot);
                publish(snapshot);
            }
            return snapshot.workflow;
        };
        return slot ? enqueue(slot, apply) : apply();
    }

    // `canvasFrom` names an open workflow that holds the same graph, as when one is
    // copied: the new canvas takes from it what a revision does not record.
    async function createWorkflow(args, { signal, owner, onCreated, canvasFrom } = {}) {
        checkGraphResources(args.graph, '/graph');
        const snapshot = initialSnapshot(args);
        const existing = slots.get(args.workflowId);
        if (existing) {
            await existing.pending;
            if (existing.error)
                throw authoringError('WORKFLOW_EXISTS', 'A different workflow already uses this ID.', 409);
        }
        const { snapshot: saved, created } = await store.createWithStatus(snapshot, { signal, owner });
        if (!slots.has(args.workflowId)) {
            const head = await store.get(args.workflowId);
            const slot = newSlot();
            slots.set(args.workflowId, slot);
            project(slot, head, true, canvasOf(slots.get(canvasFrom)));
        }
        if (created && !signal?.aborted) onCreated?.(saved.workflow);
        return saved.workflow;
    }

    async function listWorkflows({ kind } = {}) {
        await Promise.all(Array.from(slots.values(), (s) => s.pending));
        const items = await store.list();
        return { items: items.filter((s) => slots.has(s.workflowId) && (!kind || s.kind === kind)) };
    }

    function whenPersisted(workflowId) {
        const slot = slots.get(workflowId);
        if (!slot?.base)
            throw slot?.error ?? authoringError('WORKSPACE_UNAVAILABLE', 'The workspace is unavailable.', 409);
        return slot.base;
    }

    return {
        observe,
        listen,
        getWorkflow,
        applyEdits: applyWorkflowEdits,
        createWorkflow,
        listWorkflows,
        whenPersisted,
    };
}
