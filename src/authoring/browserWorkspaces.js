import { applyEdits, fromCanvasGraph, normalizeGraph, toCanvasGraph } from './domain.js';
import { BUILDER_VERSION, CATALOG_VERSION } from './version.js';
import { authoringError, canonicalJSON, createRevisionStore } from './revisionStore.js';
import { serializeEdges, serializeNodes } from '../utils/workflowDiff.js';

function initialSnapshot({ workflowId, name, notes = '', kind = 'workflow', catalogVersion, graph }) {
    if (catalogVersion !== CATALOG_VERSION)
        throw authoringError('VERSION_UNAVAILABLE', 'This catalog version is unavailable in this browser.', 409);
    const workflow = { workflowId, name, notes, kind, catalogVersion, builderVersion: BUILDER_VERSION, revision: 1 };
    return { schemaVersion: 1, workflow, graph: normalizeGraph(graph) };
}

export function currentVersions(workflow) {
    return workflow.catalogVersion === CATALOG_VERSION && workflow.builderVersion === BUILDER_VERSION;
}

function checkVersion(snapshot) {
    if (!currentVersions(snapshot.workflow))
        throw authoringError(
            'VERSION_UNAVAILABLE',
            'This workflow uses a different catalog or builder. Create an editable copy to use this version of niBuild.',
            409,
        );
}

function readCanvas(workspace) {
    return {
        name: workspace.name || 'Untitled workflow',
        notes: workspace.authoringNotes || '',
        graph: fromCanvasGraph(workspace),
    };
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
 * A revision does not record the steps of a pipeline that the user edited
 * (pipelineGraph), where those steps were placed (pipelineLayout), or which
 * pipeline an expanded step collapses back into (pipelineMember); see
 * utils/pipelineGraph.js. `canvas` is toCanvasGraph(snapshotGraph), so it has
 * none of them. `previous` is the canvas it replaces: canvas nodes, or saved
 * nodes for a library entry.
 *  - A canvas node the revision records exactly as it stands is kept as is.
 *  - A pipeline that is the same pipeline under the same options keeps its
 *    edited steps and their layout. Other options give other steps.
 *  - A step that is still the same tool keeps its pipeline.
 */
export function keepCanvasOnlyFields(canvas, snapshotGraph, previous) {
    if (!previous?.nodes?.length) return canvas;
    const before = new Map(previous.nodes.map((n) => [n.id, n]));
    const recorded = new Map(snapshotGraph.nodes.map((n) => [n.id, n]));
    const nodes = canvas.nodes.map((node) => {
        const old = before.get(node.id);
        if (!old) return node;
        const record = recorded.get(node.id);
        if (old.data && record && readNode(old) === canonicalJSON(record)) return old;
        const was = old.data ?? old;
        const data = { ...node.data };
        if (
            data.isPipeline &&
            was.isPipeline &&
            was.pipelineId === data.pipelineId &&
            canonicalJSON(was.pipelineOptions || {}) === canonicalJSON(data.pipelineOptions || {})
        ) {
            if (was.pipelineGraph) data.pipelineGraph = was.pipelineGraph;
            if (was.pipelineLayout) data.pipelineLayout = was.pipelineLayout;
        }
        if (was.pipelineMember && !data.isPipeline && !data.isDummy && data.label === was.label) {
            data.pipelineMember = was.pipelineMember;
            // A step without a CWL wrapper is identified by pipelineMember alone, as
            // the editor wrote it. The revision's own identifiers would make the
            // step differ from its pipeline's definition when it collapses.
            if (data._gap) {
                delete data.gapStepId;
                data.pipelineId = was.pipelineId ?? null;
            }
        }
        return { ...node, data };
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
    // from it brings back the pipeline data of a step that the edit removed.
    const canvasOf = (slot) => slot?.durable?.canvas ?? slot?.workspace;

    function project(slot, snapshot, create = false, previous = canvasOf(slot)) {
        const canvas = keepCanvasOnlyFields(toCanvasGraph(snapshot.graph), snapshot.graph, previous);
        const { name, notes, revision } = snapshot.workflow;
        const view = slot.libraryOnly
            ? { nodes: serializeNodes(canvas.nodes), edges: serializeEdges(canvas.edges) }
            : canvas;
        slot.signature = canonicalJSON({ graph: fromCanvasGraph(view), name, notes });
        slot.durable = { signature: slot.signature, canvas: view };
        slot.base = Promise.resolve(revision);
        install(snapshot.workflow, canvas, create, slot.libraryOnly);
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
                    const same = canonicalJSON({ name, notes, graph: snapshot.graph }) === signature;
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
                ];
                const { snapshot } = await store.commit(
                    ws.id,
                    { baseRevision, requestId: crypto.randomUUID(), operations },
                    (current, edits) => {
                        checkVersion(current);
                        return applyEdits(current, edits);
                    },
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
                    if (error.code === 'REVISION_CONFLICT' || error.code === 'VERSION_UNAVAILABLE') {
                        try {
                            const head = await store.get(ws.id);
                            if (slot.closed || epoch !== slot.epoch) return;
                            project(slot, head);
                            slot.error = null;
                            warn(
                                error.code === 'VERSION_UNAVAILABLE'
                                    ? error.message
                                    : 'This canvas changed in another editor. Your stale edit was rejected. Review the latest revision and retry.',
                            );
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
        return store.get(workflowId, revision);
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
                (current, ops) => {
                    checkVersion(current);
                    return applyEdits(current, ops);
                },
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
