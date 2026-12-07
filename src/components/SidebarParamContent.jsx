import { useCallback, useEffect, useMemo, useRef } from 'react';
import ToolParamPanel from './ToolParamPanel.jsx';
import CustomWorkflowParamPanel from './CustomWorkflowParamPanel.jsx';
import { useSidebar } from '../context/SidebarContext.jsx';
import { useAuxTabsContext } from '../context/AuxTabContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useToolParamContext, useToolParamWrite, useCustomWorkflowWiredInputs } from '../hooks/useNodeParamContext.js';

/**
 * Renders the right panel for the node IDELayout passes as `nodeId` when the
 * sidebar's "Params" tab is active: the active workspace's selected node, or
 * the node the open tab stays on after the selection has moved off it (see
 * `paramsNodeId` in IDELayout). Dispatches on node type:
 *   - 'tool'           → ToolParamPanel
 *   - 'customWorkflow' → CustomWorkflowParamPanel
 *
 * Tool nodes have no Save step: every edit in the panel is written to the node
 * straight away (useToolParamWrite), and the panel shows whatever the node
 * holds, so it stays in step with an editor tab open on the same node.
 *
 * Custom workflow nodes still use the Save flow that mirrors AuxTabRenderer's:
 * invoke the registered `param-modal` save handler from AuxTabContext, then log
 * the result. The sidebar does NOT close on save — the user stays on Params,
 * and the panel stays open on the same node.
 *
 * A change of node re-keys the panel by changing `node.id`, which remounts its
 * local state.
 *
 * Expand-to-tab: each panel renders an `expand` button in its header. Clicking
 * it opens an aux tab on the same node and flips the sidebar back to the Tools
 * tab. For a tool node the tab needs nothing handed over, since it reads the
 * same node; for a custom workflow node the unsaved draft is snapshotted via
 * the panel's `getDraftState` imperative handle and carried as `initialState`.
 * The aux tab's `workspaceId` ties it to the originating workspace so
 * cascade-close / focus-return plumbing in AuxTabContext flows naturally.
 *
 * BIDS is intentionally not dispatched here (out of scope). IDELayout never
 * passes a BIDS node: if the user single-clicks one, the Params tab is greyed
 * out (`paramsDisabled === true`, because the node type isn't 'tool' or
 * 'customWorkflow') or, when the tab is already open, stays on the node it was
 * showing — so SidebarParamContent never renders for a BIDS selection.
 */
function SidebarParamContent({ workspace, nodeId = null, onDirtyChange = null }) {
    const { setActiveTab } = useSidebar();
    const { invokeSaveHandler, openAuxTab, setActiveTabKey } = useAuxTabsContext();
    const { showInfo, showWarning } = useToast();

    // Ref-mirror onDirtyChange so the reset effect doesn't need it as a dep.
    const onDirtyChangeRef = useRef(onDirtyChange);
    onDirtyChangeRef.current = onDirtyChange;

    const node = useMemo(
        () => (nodeId ? (workspace?.nodes || []).find((n) => n.id === nodeId) : null),
        [workspace, nodeId],
    );

    // Node-kind dispatching mirrors NodeComponent.jsx:32-63 — all canvas nodes
    // are ReactFlow type 'default'; semantic kind lives in node.data flags.
    const isDummy = !!node?.data?.isDummy;
    const isCustomWorkflow = !!node?.data?.isCustomWorkflow;
    const isTool = !!node && !isDummy && !isCustomWorkflow;

    // Hooks must be called unconditionally; pass null/null when not applicable so
    // the hook short-circuits to its empty-shape default.
    const toolCtx = useToolParamContext(isTool ? workspace : null, isTool ? nodeId : null);
    const customWired = useCustomWorkflowWiredInputs(isCustomWorkflow ? node : null);

    // Created unconditionally so the rules-of-hooks contract is honored
    // regardless of which panel branch renders below. The custom workflow panel
    // exposes `getDraftState` via `useImperativeHandle`; we use that to snapshot
    // the unsaved draft and hand it to the aux tab as `initialState`.
    const customPanelRef = useRef(null);

    const workspaceId = workspace?.id || null;
    const nodeLabel = node?.data?.displayLabel || node?.data?.label || nodeId;
    const writeToolParams = useToolParamWrite(isTool ? nodeId : null, nodeLabel);

    // Reset the parent's dirty flag whenever the selected node changes or this
    // host unmounts. The inner panel re-keys on nodeId so its local state
    // resets to clean; the parent's stored dirty flag has to be reset to match.
    // (Only the custom workflow panel raises the flag; tool edits are never unsaved.)
    useEffect(() => {
        return () => onDirtyChangeRef.current?.(false);
    }, [nodeId]);

    const handleExpandTool = useCallback(() => {
        if (!workspaceId || !nodeId) return;
        const id = openAuxTab({ type: 'tool-param-modal', workspaceId, nodeId });
        if (id) setActiveTabKey(`aux-${id}`);
        // Flip sidebar back to Tools, leaving the tab as the one place the
        // parameters are on screen until the Params tab is chosen again.
        setActiveTab('menu');
    }, [workspaceId, nodeId, openAuxTab, setActiveTabKey, setActiveTab]);

    const handleExpandCustom = useCallback(() => {
        if (!workspaceId || !nodeId) return;
        const draft = customPanelRef.current?.getDraftState?.();
        const id = openAuxTab({
            type: 'param-modal',
            workspaceId,
            nodeId,
            initialState: draft || null,
        });
        if (id) setActiveTabKey(`aux-${id}`);
        setActiveTab('menu');
    }, [workspaceId, nodeId, openAuxTab, setActiveTabKey, setActiveTab]);

    if (!node) return null; // defense — IDELayout's paramsDisabled should keep us un-rendered

    const workflowName = workspace?.name || 'Workspace';

    if (isTool) {
        const enrichedNodeData = {
            ...(node.data || {}),
            isGatherNode: toolCtx.isGatherNode,
            isScatterInherited: toolCtx.isScatterInherited,
        };
        return (
            <ToolParamPanel
                // Re-key on nodeId so switching to a different selected node remounts
                // the panel on that node instead of reusing the prior node's form.
                key={nodeId}
                nodeData={enrichedNodeData}
                nodeId={nodeId}
                workflowName={workflowName}
                upstreamScatterInputs={toolCtx.upstreamScatterInputs}
                wiredInputs={toolCtx.wiredInputs}
                onChange={writeToolParams}
                onExpand={handleExpandTool}
            />
        );
    }

    if (isCustomWorkflow) {
        return (
            <CustomWorkflowParamPanel
                key={nodeId}
                ref={customPanelRef}
                workflowName={node.data?.label || ''}
                internalNodes={node.data?.internalNodes || []}
                internalEdges={node.data?.internalEdges || []}
                wiredInputs={customWired}
                onSave={(updatedInternalNodes) => {
                    const ok = invokeSaveHandler('param-modal', nodeId, updatedInternalNodes);
                    if (ok) {
                        showInfo(`Workflow parameters saved for "${nodeLabel}"`);
                    } else {
                        console.warn('[SidebarParamContent] No param-modal save handler registered for', nodeId);
                        showWarning(`Couldn't save workflow parameters — "${nodeLabel}" is no longer on the canvas`);
                    }
                }}
                onCancel={() => {
                    /* No close gesture in sidebar context; tab strip provides the affordance. */
                }}
                onExpand={handleExpandCustom}
                onDirtyChange={onDirtyChange}
                mode="tab"
            />
        );
    }

    return null;
}

export default SidebarParamContent;
