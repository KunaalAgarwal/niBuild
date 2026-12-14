import { flushSync } from 'react-dom';
import { useReducer, useCallback, useRef } from 'react';
import { strandKey } from '../utils/radialMappings.js';
import { useDebouncedStorage } from './useDebouncedStorage.js';
import { convertLegacyPipelines } from '../utils/legacyPipelines.js';
import { executionChanges } from '../utils/executionSettings.js';

// Each workspace tracks one binding *per save kind*. This lets a single
// workspace be the "live" editor for both a workflow entry and a custom-node
// entry at the same time (a common pattern when extracting a reusable
// composite from a fuller pipeline). Each binding is independent: saving as
// a workflow updates only `boundWorkflowId`; saving as a custom node updates
// only `boundCustomNodeId`. The legacy `savedWorkflowId` field — which used
// to hold whichever kind the workspace happened to be bound to — is migrated
// on first load and no longer written by the reducer.
const DEFAULT_WORKSPACE = {
    id: crypto.randomUUID(),
    nodes: [],
    edges: [],
    name: '',
    boundWorkflowId: null,
    boundCustomNodeId: null,
    viewport: null,
    syncVersion: 0,
};

// Lazy load of the saved-entry kind map at init time. We read customWorkflows
// straight from localStorage here (rather than threading the
// `useCustomWorkflows` hook in) so that migrateWorkspace can resolve the kind
// of a legacy `savedWorkflowId` without a circular hook dependency.
function readCustomWorkflowKindMap() {
    try {
        const arr = JSON.parse(localStorage.getItem('customWorkflows'));
        if (!Array.isArray(arr)) return new Map();
        // useCustomWorkflows backfills kind to 'custom-node' for pre-kind
        // entries on first read; replicate that here so unknown-kind legacy
        // entries get treated the same way (matches how the rest of the app
        // sees them once useCustomWorkflows initializes).
        return new Map(arr.filter((w) => w && w.id).map((w) => [w.id, w.kind || 'custom-node']));
    } catch {
        return new Map();
    }
}

function migrateWorkspace(ws, kindById) {
    let boundWorkflowId = ws.boundWorkflowId || null;
    let boundCustomNodeId = ws.boundCustomNodeId || null;

    // Legacy migration: pre-split workspaces only had `savedWorkflowId`,
    // which could point at either kind of entry. Look the id up in the kind
    // map and assign to whichever new field matches. If the id doesn't
    // resolve (orphan binding), drop it silently.
    if (!boundWorkflowId && !boundCustomNodeId && ws.savedWorkflowId) {
        const kind = kindById.get(ws.savedWorkflowId);
        if (kind === 'workflow') boundWorkflowId = ws.savedWorkflowId;
        else if (kind === 'custom-node') boundCustomNodeId = ws.savedWorkflowId;
    }

    // Legacy: fMRIPrep was a pipeline node that could expand into its steps.
    const { nodes, edges } = convertLegacyPipelines({ nodes: ws.nodes || [], edges: ws.edges || [] });

    return {
        id: ws.id || crypto.randomUUID(),
        nodes,
        edges,
        // Legacy: pre-unification workspaces had a separate `workflowName` that
        // was the tab-displayed name and a `name` that drove export filenames.
        // The displayed name wins so users keep their tab labels on first load.
        name: ws.workflowName || ws.name || '',
        boundWorkflowId,
        boundCustomNodeId,
        viewport: ws.viewport || null,
        syncVersion: ws.syncVersion || 0,
        authoringKind: ws.authoringKind,
        authoringNotes: ws.authoringNotes,
        authoringVersions: ws.authoringVersions,
        // How the exported workflow is run (see utils/executionSettings.js).
        execution: ws.execution,
    };
}

// ── Name ownership ───────────────────────────────────────────────
// A workspace bound to a saved entry does not own its name — the entry does,
// so the tab, TopBar, sidebar row and Workflow Manager row always read the
// same string. `workspace.name` is independent only while unbound. When both
// kinds are bound the workflow entry wins (same precedence as the tab badge).
function isBound(ws) {
    return !!(ws.boundWorkflowId || ws.boundCustomNodeId);
}

// Id of the saved entry that names this workspace, or null if it owns its own
// name. `nameById` is Map<entryId, name> of live entries; a binding whose
// entry is missing or nameless is skipped so a stale id never hijacks a name.
export function primaryBoundId(ws, nameById) {
    if (ws.boundWorkflowId && nameById.get(ws.boundWorkflowId)) return ws.boundWorkflowId;
    if (ws.boundCustomNodeId && nameById.get(ws.boundCustomNodeId)) return ws.boundCustomNodeId;
    return null;
}

// The name a workspace must carry, or null when it keeps its own.
export function boundEntryName(ws, nameById) {
    const id = primaryBoundId(ws, nameById);
    return id ? nameById.get(id) : null;
}

// Returns `desiredName` if no other workspace shares the same name, otherwise
// appends " (2)", " (3)", … until unique. Empty stays empty (unnamed tabs show
// the index-based fallback "Workspace N" and are exempt from uniqueness).
// `excludeIndex` skips the workspace being renamed so a no-op rename doesn't
// collide with itself; pass -1 when adding a new workspace.
function disambiguateName(workspaces, desiredName, excludeIndex = -1) {
    if (!desiredName) return desiredName;
    const isTaken = (candidate) => workspaces.some((ws, i) => i !== excludeIndex && ws.name === candidate);
    if (!isTaken(desiredName)) return desiredName;
    let n = 2;
    while (isTaken(`${desiredName} (${n})`)) n++;
    return `${desiredName} (${n})`;
}

// Walks workspaces in order and disambiguates any duplicates against earlier
// entries. Called once at init to repair sessions persisted before uniqueness
// enforcement existed. Bound workspaces are left alone — their name belongs
// to the saved entry and is never suffixed.
function dedupeWorkspaceNames(workspaces) {
    const result = [];
    for (const ws of workspaces) {
        if (!ws.name || isBound(ws)) {
            result.push(ws);
            continue;
        }
        const unique = disambiguateName(result, ws.name, -1);
        result.push(unique === ws.name ? ws : { ...ws, name: unique });
    }
    return result;
}

function initState() {
    let workspaces = [DEFAULT_WORKSPACE];
    let currentIndex = 0;
    const kindById = readCustomWorkflowKindMap();
    try {
        const saved = JSON.parse(localStorage.getItem('workspaces'));
        if (Array.isArray(saved) && saved.length > 0) {
            workspaces = dedupeWorkspaceNames(saved.map((ws) => migrateWorkspace(ws, kindById)));
        }
    } catch {
        /* corrupted localStorage — use default */
    }
    try {
        const savedIdx = parseInt(localStorage.getItem('currentWorkspace'), 10);
        if (!isNaN(savedIdx) && savedIdx >= 0 && savedIdx < workspaces.length) {
            currentIndex = savedIdx;
        }
    } catch {
        /* fall through */
    }
    return { workspaces, currentIndex, history: {} };
}

// Per-kind binding field name. Kept as a small helper so action handlers and
// callers reading the binding stay symmetric.
function bindingFieldForKind(kind) {
    return kind === 'workflow' ? 'boundWorkflowId' : 'boundCustomNodeId';
}

// ── Undo / redo history ──────────────────────────────────────────
// Canvas edits and explicit parameter saves are undoable. A draft stays outside
// history until Save to workflow. Other changes are tracked against the saved
// entry in the Changes tab. Reverting that entry clears the undo history.
//
// History is per-workspace and session-only: it lives in reducer state but is
// intentionally absent from the persisted `workspaces` array (useDebouncedStorage
// only writes state.workspaces). HISTORY_LIMIT caps each workspace's past/future
// stacks so a long editing session can't grow memory without bound.
const HISTORY_LIMIT = 50;

// Snapshot a workspace's pre-change { nodes, edges } onto its undo stack and
// clear the redo stack — a fresh canvas action invalidates any redo branch.
// Keyed by workspace id so each tab keeps an independent history.
function pushHistory(history, ws) {
    const prev = history[ws.id] || { past: [], future: [] };
    const past = [...prev.past, { nodes: ws.nodes, edges: ws.edges }].slice(-HISTORY_LIMIT);
    return { ...history, [ws.id]: { past, future: [] } };
}

// The canvas draws a wire for each port pair, including pairs on the same saved edge.
function sameWires(a, b) {
    const left = a.data?.mappings || [];
    const right = b.data?.mappings || [];
    if (left === right) return true;
    const keys = (list) => new Set(list.map((m) => strandKey(m.sourceOutput, m.targetInput)));
    const before = keys(left);
    const after = keys(right);
    return before.size === after.size && [...before].every((key) => after.has(key));
}

// True when a sync carries a canvas action: a node or edge was added or
// removed, a node moved, or an edge was re-routed. Every other sync (a setting,
// a selection click, an automatic adjustment, the canvas re-sync that follows
// an UNDO/REDO) leaves the history alone: no undo step, and the redo stack
// stays.
function structureChanged(prevNodes, prevEdges, nextNodes, nextEdges) {
    if (prevNodes.length !== nextNodes.length || prevEdges.length !== nextEdges.length) return true;
    const prevNodeById = new Map(prevNodes.map((n) => [n.id, n]));
    for (const node of nextNodes) {
        const prev = prevNodeById.get(node.id);
        if (!prev || prev.position?.x !== node.position?.x || prev.position?.y !== node.position?.y) return true;
    }
    const prevEdgeById = new Map(prevEdges.map((e) => [e.id, e]));
    for (const edge of nextEdges) {
        const prev = prevEdgeById.get(edge.id);
        if (!prev || prev.source !== edge.source || prev.target !== edge.target || !sameWires(prev, edge)) return true;
    }
    return false;
}

// The graph an UNDO or REDO lands on. The snapshot decides which nodes and
// edges exist and where the nodes sit. Whatever exists on both sides keeps its
// live data, so settings edited since the snapshot was taken are not rolled
// back; a node or edge the snapshot brings back returns as it was when removed.
function restoreStructure(ws, snapshot) {
    const liveNodeById = new Map(ws.nodes.map((n) => [n.id, n]));
    const nodes = snapshot.nodes.map((snapNode) => {
        const live = liveNodeById.get(snapNode.id);
        return live ? { ...live, position: snapNode.position } : snapNode;
    });
    const liveEdgeById = new Map(ws.edges.map((e) => [e.id, e]));
    const edges = snapshot.edges.map((snapEdge) => {
        const live = liveEdgeById.get(snapEdge.id);
        // With other endpoints it is a different connection, so the snapshot's copy returns.
        if (!live || live.source !== snapEdge.source || live.target !== snapEdge.target) return snapEdge;
        if (sameWires(live, snapEdge)) return live;
        return { ...live, data: { ...live.data, mappings: snapEdge.data?.mappings || [] } };
    });
    return { nodes, edges };
}

// Exported for utils/authoring_tests/test_execution.mjs, which runs it without React.
export function workspaceReducer(state, action) {
    switch (action.type) {
        case 'INSTALL_AUTHORING_SNAPSHOT': {
            const { workflow, canvas, create, settings = {} } = action;
            const index = state.workspaces.findIndex((w) => w.id === workflow.workflowId);
            if (index < 0 && !create) return state;
            const previous = state.workspaces[index];
            // The revision's execution settings replace the workspace's, which is how a
            // change made by an agent reaches the Execution tab and the Changes tab. The
            // workspace keeps its own object when it already holds these settings (with
            // whatever is still being typed in the tab), and when the revision predates
            // them (`settings` then has no `execution`).
            const keepsExecution =
                !('execution' in settings) || executionChanges(previous?.execution, settings.execution).length === 0;
            // A revision that left the graph alone (it changed the settings, the name or
            // the notes) comes with the nodes and edges that are on screen, the same
            // arrays. There is then nothing to draw again, and the undo steps still apply.
            const sameCanvas = Boolean(previous) && canvas.nodes === previous.nodes && canvas.edges === previous.edges;
            const ws = {
                ...previous,
                ...canvas,
                execution: keepsExecution ? previous?.execution : settings.execution,
                id: workflow.workflowId,
                name: workflow.name,
                authoringKind: workflow.kind,
                authoringNotes: workflow.notes,
                authoringVersions: { catalogVersion: workflow.catalogVersion, builderVersion: workflow.builderVersion },
                ...(create && { [bindingFieldForKind(workflow.kind)]: workflow.workflowId }),
                syncVersion: (previous?.syncVersion || 0) + (sameCanvas ? 0 : 1),
            };
            if (index < 0) return { ...state, workspaces: [...state.workspaces, ws] };
            const workspaces = [...state.workspaces];
            workspaces[index] = ws;
            if (sameCanvas) return { ...state, workspaces };
            // Old undo/redo snapshots may predate edits from another writer.
            const history = { ...state.history };
            delete history[ws.id];
            return { ...state, workspaces, history };
        }
        case 'ADD_WORKSPACE': {
            const newWs = {
                id: action.id || crypto.randomUUID(),
                nodes: [],
                edges: [],
                name: '',
                boundWorkflowId: null,
                boundCustomNodeId: null,
                viewport: null,
                syncVersion: 0,
            };
            const updated = [...state.workspaces, newWs];
            return { workspaces: updated, currentIndex: updated.length - 1, history: state.history };
        }
        case 'ADD_WORKSPACE_WITH_DATA': {
            const { data, id } = action;
            const requested = data.name || '';
            // A workspace opened from a saved entry carries that entry's exact
            // name; only unbound workspaces are disambiguated.
            const name = requested && !isBound(data) ? disambiguateName(state.workspaces, requested, -1) : requested;
            // The id is generated in the dispatcher (so the caller can return it
            // synchronously) and threaded through the action.
            const newWs = {
                id: id || crypto.randomUUID(),
                nodes: data.nodes || [],
                edges: data.edges || [],
                name,
                boundWorkflowId: data.boundWorkflowId || null,
                boundCustomNodeId: data.boundCustomNodeId || null,
                authoringVersions: data.authoringVersions,
                execution: data.execution,
                viewport: null,
                syncVersion: 0,
            };
            const updated = [...state.workspaces, newWs];
            return { workspaces: updated, currentIndex: updated.length - 1, history: state.history };
        }
        case 'CLEAR_CURRENT': {
            const ws = state.workspaces[state.currentIndex];
            const updated = [...state.workspaces];
            updated[state.currentIndex] = {
                ...ws,
                id: ws?.id || crypto.randomUUID(),
                nodes: [],
                edges: [],
                name: ws?.name || '',
                boundWorkflowId: ws?.boundWorkflowId || null,
                boundCustomNodeId: ws?.boundCustomNodeId || null,
                viewport: null,
                syncVersion: ws?.syncVersion || 0,
            };
            // Clearing a non-empty workspace is undoable.
            const history =
                ws && (ws.nodes.length > 0 || ws.edges.length > 0) ? pushHistory(state.history, ws) : state.history;
            return { ...state, workspaces: updated, history };
        }
        case 'UPDATE_CURRENT_ITEMS': {
            const { newItems, workspaceId, syncVersion } = action;
            const index = workspaceId ? state.workspaces.findIndex((w) => w.id === workspaceId) : state.currentIndex;
            const ws = state.workspaces[index];
            if (!ws || (syncVersion !== undefined && (ws.syncVersion || 0) !== syncVersion)) return state;
            const updated = [...state.workspaces];
            updated[index] = {
                ...ws,
                ...newItems,
                id: ws?.id || crypto.randomUUID(),
                name: ws?.name || '',
                boundWorkflowId: ws?.boundWorkflowId || null,
                boundCustomNodeId: ws?.boundCustomNodeId || null,
                viewport: newItems.viewport !== undefined ? newItems.viewport : ws?.viewport || null,
                syncVersion: ws?.syncVersion || 0,
            };
            // Only a canvas action is an undo step (see structureChanged).
            const history =
                ws && structureChanged(ws.nodes, ws.edges, newItems.nodes, newItems.edges)
                    ? pushHistory(state.history, ws)
                    : state.history;
            return { ...state, workspaces: updated, history };
        }
        case 'REMOVE_CURRENT': {
            if (state.workspaces.length === 0) return state;
            const idx = state.currentIndex;
            const removed = state.workspaces[idx];
            const updated = state.workspaces.filter((_, i) => i !== idx);
            const history = { ...state.history };
            if (removed) delete history[removed.id];
            return {
                workspaces: updated,
                currentIndex: idx >= updated.length ? updated.length - 1 : idx,
                history,
            };
        }
        case 'REMOVE_AT': {
            if (state.workspaces.length === 0) return state;
            const rmIdx = action.index;
            const removed = state.workspaces[rmIdx];
            const remaining = state.workspaces.filter((_, i) => i !== rmIdx);
            let newIndex = state.currentIndex;
            if (rmIdx < state.currentIndex) newIndex--;
            else if (rmIdx === state.currentIndex) newIndex = Math.min(newIndex, remaining.length - 1);
            const history = { ...state.history };
            if (removed) delete history[removed.id];
            return { workspaces: remaining, currentIndex: newIndex, history };
        }
        case 'RENAME_AT': {
            const uniqueName = disambiguateName(state.workspaces, action.name, action.index);
            const updated = [...state.workspaces];
            updated[action.index] = {
                ...updated[action.index],
                name: uniqueName,
            };
            return { ...state, workspaces: updated };
        }
        case 'UPDATE_BINDING': {
            // Set or clear (id === null) the per-kind binding on the current
            // workspace. The two kinds are independent — saving as a workflow
            // does not touch boundCustomNodeId, and vice versa.
            const { kind, id } = action;
            const field = bindingFieldForKind(kind);
            const updated = [...state.workspaces];
            updated[state.currentIndex] = { ...updated[state.currentIndex], [field]: id };
            return { ...state, workspaces: updated };
        }
        case 'REMOVE_WORKFLOW_NODES': {
            const { workflowId } = action;
            let anyChanged = false;
            const updated = state.workspaces.map((ws) => {
                const removedIds = new Set();
                const filteredNodes = ws.nodes.filter((n) => {
                    if (
                        n.data?.isCustomWorkflow &&
                        !n.data.authoringDefinition &&
                        n.data?.customWorkflowId === workflowId
                    ) {
                        removedIds.add(n.id);
                        return false;
                    }
                    return true;
                });
                // Also drop the binding if the workspace pointed at the deleted entry.
                let nextBoundWorkflowId = ws.boundWorkflowId;
                let nextBoundCustomNodeId = ws.boundCustomNodeId;
                if (nextBoundWorkflowId === workflowId) nextBoundWorkflowId = null;
                if (nextBoundCustomNodeId === workflowId) nextBoundCustomNodeId = null;
                const bindingsChanged =
                    nextBoundWorkflowId !== ws.boundWorkflowId || nextBoundCustomNodeId !== ws.boundCustomNodeId;
                if (removedIds.size === 0 && !bindingsChanged) return ws;
                anyChanged = true;
                const filteredEdges = ws.edges.filter((e) => !removedIds.has(e.source) && !removedIds.has(e.target));
                return {
                    ...ws,
                    nodes: filteredNodes,
                    edges: filteredEdges,
                    boundWorkflowId: nextBoundWorkflowId,
                    boundCustomNodeId: nextBoundCustomNodeId,
                };
            });
            return anyChanged ? { ...state, workspaces: updated } : state;
        }
        case 'SAVE_VIEWPORT': {
            const { index, viewport } = action;
            if (index < 0 || index >= state.workspaces.length) return state;
            const updated = [...state.workspaces];
            updated[index] = { ...updated[index], viewport };
            return { ...state, workspaces: updated };
        }
        case 'SET_CURRENT_INDEX': {
            const idx = action.index;
            if (idx < 0 || idx >= state.workspaces.length) return state;
            return { ...state, currentIndex: idx };
        }
        case 'CLEAR_STALE_BINDINGS': {
            // Defensive safety net: drop any per-kind binding whose target id
            // is not in `liveIds`. The in-app deletion path (REMOVE_WORKFLOW_NODES)
            // already clears bindings synchronously, so this only fires for cross-tab
            // races, dev-tools manipulation, or future code paths that mutate
            // customWorkflows without routing through handleDeleteWorkflow.
            const { liveIds } = action;
            let anyChanged = false;
            const updated = state.workspaces.map((ws) => {
                const wfStale = ws.boundWorkflowId && !liveIds.has(ws.boundWorkflowId);
                const cnStale = ws.boundCustomNodeId && !liveIds.has(ws.boundCustomNodeId);
                if (!wfStale && !cnStale) return ws;
                anyChanged = true;
                return {
                    ...ws,
                    boundWorkflowId: wfStale ? null : ws.boundWorkflowId,
                    boundCustomNodeId: cnStale ? null : ws.boundCustomNodeId,
                };
            });
            return anyChanged ? { ...state, workspaces: updated } : state;
        }
        case 'SYNC_BOUND_NAMES': {
            // Enforce name ownership: every workspace bound to a saved entry
            // carries that entry's exact name (no disambiguation). Index-free
            // and idempotent, so it is safe against state having moved since
            // the dispatching render.
            const { nameById } = action;
            let anyChanged = false;
            const updated = state.workspaces.map((ws) => {
                const name = boundEntryName(ws, nameById);
                if (!name || name === ws.name) return ws;
                anyChanged = true;
                return { ...ws, name };
            });
            return anyChanged ? { ...state, workspaces: updated } : state;
        }
        case 'UPDATE_EXECUTION': {
            // Execution settings are workflow content, tracked against the
            // saved entry in the Changes tab. They are not a canvas action, so
            // they stay out of the undo history.
            const { workspaceId, execution } = action;
            const index = state.workspaces.findIndex((w) => w.id === workspaceId);
            if (index < 0) return state;
            const updated = [...state.workspaces];
            updated[index] = { ...updated[index], execution };
            return { ...state, workspaces: updated };
        }
        case 'REVERT_CURRENT_ITEMS': {
            const { nodes, edges, execution } = action;
            const ws = state.workspaces[state.currentIndex];
            const updated = [...state.workspaces];
            updated[state.currentIndex] = {
                ...ws,
                nodes,
                edges,
                execution,
                syncVersion: (ws.syncVersion || 0) + 1,
            };
            // A revert is not an undo step, and nothing recorded before it may
            // be replayed on top of the reverted graph: drop the history.
            const history = { ...state.history };
            delete history[ws.id];
            return { ...state, workspaces: updated, history };
        }
        case 'UNDO': {
            const ws = state.workspaces[state.currentIndex];
            if (!ws) return state;
            const wsHist = state.history[ws.id];
            if (!wsHist || wsHist.past.length === 0) return state;
            const snapshot = wsHist.past[wsHist.past.length - 1];
            const past = wsHist.past.slice(0, -1);
            const future = [{ nodes: ws.nodes, edges: ws.edges }, ...wsHist.future].slice(0, HISTORY_LIMIT);
            const updated = [...state.workspaces];
            updated[state.currentIndex] = {
                ...ws,
                ...restoreStructure(ws, snapshot),
                // Bump syncVersion so the canvas re-initialises from this
                // workspace — the same channel REVERT_CURRENT_ITEMS uses.
                syncVersion: (ws.syncVersion || 0) + 1,
            };
            return { ...state, workspaces: updated, history: { ...state.history, [ws.id]: { past, future } } };
        }
        case 'REDO': {
            const ws = state.workspaces[state.currentIndex];
            if (!ws) return state;
            const wsHist = state.history[ws.id];
            if (!wsHist || wsHist.future.length === 0) return state;
            const snapshot = wsHist.future[0];
            const future = wsHist.future.slice(1);
            const past = [...wsHist.past, { nodes: ws.nodes, edges: ws.edges }].slice(-HISTORY_LIMIT);
            const updated = [...state.workspaces];
            updated[state.currentIndex] = {
                ...ws,
                ...restoreStructure(ws, snapshot),
                syncVersion: (ws.syncVersion || 0) + 1,
            };
            return { ...state, workspaces: updated, history: { ...state.history, [ws.id]: { past, future } } };
        }
        default:
            return state;
    }
}

export function useWorkspaces() {
    const [state, dispatch] = useReducer(workspaceReducer, undefined, initState);

    const latest = useRef(state);
    latest.current = state;
    // Debounced localStorage writes (300ms delay prevents main thread blocking)
    useDebouncedStorage('workspaces', state.workspaces, 300);
    useDebouncedStorage('currentWorkspace', state.currentIndex, 300);

    const addNewWorkspace = useCallback(() => {
        // Generate the id here so the caller can chain follow-up actions
        // (e.g. switching the active tab to the new workspace) synchronously.
        const newId = crypto.randomUUID();
        dispatch({ type: 'ADD_WORKSPACE', id: newId });
        return newId;
    }, []);
    const addNewWorkspaceWithData = useCallback((data) => {
        // Same pattern: id generated outside the reducer so the caller can
        // open the right aux tab / activate the right key immediately.
        const newId = data.id || crypto.randomUUID();
        dispatch({ type: 'ADD_WORKSPACE_WITH_DATA', data, id: newId });
        return newId;
    }, []);
    const clearCurrentWorkspace = useCallback(() => dispatch({ type: 'CLEAR_CURRENT' }), []);
    const updateCurrentWorkspaceItems = useCallback(
        (newItems, workspaceId, syncVersion) =>
            dispatch({ type: 'UPDATE_CURRENT_ITEMS', newItems, workspaceId, syncVersion }),
        [],
    );
    const installAuthoringSnapshot = useCallback((workflow, canvas, create, settings) => {
        flushSync(() => dispatch({ type: 'INSTALL_AUTHORING_SNAPSHOT', workflow, canvas, create, settings }));
    }, []);
    const removeCurrentWorkspace = useCallback(() => dispatch({ type: 'REMOVE_CURRENT' }), []);
    const removeWorkspace = useCallback((index) => dispatch({ type: 'REMOVE_AT', index }), []);
    const renameWorkspace = useCallback((index, name) => dispatch({ type: 'RENAME_AT', index, name }), []);
    // Per-kind binding setter. `kind` is 'workflow' | 'custom-node'; `id` is
    // the saved-entry id to bind to, or null to clear the binding for that kind.
    const updateBinding = useCallback((kind, id) => dispatch({ type: 'UPDATE_BINDING', kind, id }), []);
    const removeWorkflowNodesFromAll = useCallback(
        (workflowId) => dispatch({ type: 'REMOVE_WORKFLOW_NODES', workflowId }),
        [],
    );
    const clearStaleBindings = useCallback((liveIds) => dispatch({ type: 'CLEAR_STALE_BINDINGS', liveIds }), []);
    // `nameById` is Map<entryId, name> of the live saved entries.
    const syncBoundNames = useCallback((nameById) => dispatch({ type: 'SYNC_BOUND_NAMES', nameById }), []);
    const saveViewportForWorkspace = useCallback(
        (index, viewport) => dispatch({ type: 'SAVE_VIEWPORT', index, viewport }),
        [],
    );
    const revertCurrentWorkspaceItems = useCallback(
        (nodes, edges, execution) => dispatch({ type: 'REVERT_CURRENT_ITEMS', nodes, edges, execution }),
        [],
    );
    const updateWorkspaceExecution = useCallback(
        (workspaceId, execution) => dispatch({ type: 'UPDATE_EXECUTION', workspaceId, execution }),
        [],
    );
    const setCurrentWorkspace = useCallback((index) => dispatch({ type: 'SET_CURRENT_INDEX', index }), []);
    const undo = useCallback(() => dispatch({ type: 'UNDO' }), []);
    const redo = useCallback(() => dispatch({ type: 'REDO' }), []);

    // Undo/redo availability for the *current* workspace — drives the canvas
    // buttons' disabled state and lets the shortcut handler no-op cleanly.
    const currentWs = state.workspaces[state.currentIndex];
    const currentHistory = currentWs ? state.history[currentWs.id] : null;
    const canUndo = !!currentHistory && currentHistory.past.length > 0;
    const canRedo = !!currentHistory && currentHistory.future.length > 0;

    return {
        installAuthoringSnapshot,
        workspaces: state.workspaces,
        currentWorkspace: state.currentIndex,
        setCurrentWorkspace,
        addNewWorkspace,
        addNewWorkspaceWithData,
        clearCurrentWorkspace,
        updateCurrentWorkspaceItems,
        removeCurrentWorkspace,
        removeWorkspace,
        renameWorkspace,
        updateBinding,
        removeWorkflowNodesFromAll,
        clearStaleBindings,
        syncBoundNames,
        revertCurrentWorkspaceItems,
        updateWorkspaceExecution,
        saveViewportForWorkspace,
        undo,
        redo,
        canUndo,
        canRedo,
    };
}
