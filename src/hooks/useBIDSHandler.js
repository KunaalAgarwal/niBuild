import { useRef } from 'react';
import { parseBIDSDirectory } from '../utils/bidsParser.js';

/**
 * Custom hook encapsulating all BIDS node state and handlers.
 * Manages the BIDS directory picker and node updates for both regular BIDS nodes
 * and internal BIDS nodes within custom workflows.
 *
 * The BIDS editor is a full editor tab — callers pass `openAuxTab` (from
 * AuxTabContext) + `workspaceId` so the hook can open the node's 'bids-modal'
 * aux tab.
 */
export function useBIDSHandler({ setNodes, markForSync, showError, showWarning, showInfo, openAuxTab, workspaceId }) {
    const bidsFileInputRef = useRef(null);
    const bidsPickerTargetRef = useRef(null);

    // Open (or focus) the editor tab of a regular BIDS node. workflowCanvas
    // registers that node's save handler (see registerSaveHandler('bids-modal', nodeId, ...)).
    const openBIDSTab = (nodeId) => {
        if (!workspaceId || !nodeId) return;
        openAuxTab({ type: 'bids-modal', workspaceId, nodeId });
    };

    const handleBIDSNodeUpdate = (nodeId, updates) => {
        // Handle signal actions from NodeComponent
        if (updates._openModal) {
            openBIDSTab(nodeId);
            return;
        }
        if (updates._pickDirectory) {
            bidsPickerTargetRef.current = nodeId;
            bidsFileInputRef.current?.click();
            return;
        }
        // Normal data update
        setNodes((prevNodes) =>
            prevNodes.map((node) => (node.id === nodeId ? { ...node, data: { ...node.data, ...updates } } : node)),
        );
        markForSync();
    };

    // Update an internal BIDS node within a custom workflow node
    const updateInternalBIDSNode = (cwNodeId, updates) => {
        setNodes((prevNodes) =>
            prevNodes.map((node) => {
                if (node.id !== cwNodeId) return node;
                const updatedInternalNodes = (node.data.internalNodes || []).map((n) =>
                    n.isBIDS ? { ...n, ...updates } : n,
                );
                return {
                    ...node,
                    data: { ...node.data, internalNodes: updatedInternalNodes },
                };
            }),
        );
        markForSync();
    };

    // Handle BIDS actions for internal BIDS nodes within custom workflows.
    // Only the directory picker applies: an internal BIDS node has no editor
    // tab, so `_openModal` from a custom workflow node is ignored.
    const handleInternalBIDSUpdate = (cwNodeId, updates) => {
        if (updates._pickDirectory) {
            bidsPickerTargetRef.current = { cwNodeId };
            bidsFileInputRef.current?.click();
        }
    };

    const triggerBIDSDirectoryPicker = (nodeId) => {
        bidsPickerTargetRef.current = nodeId;
        bidsFileInputRef.current?.click();
    };

    const handleBIDSDirectorySelected = async (event) => {
        const files = event.target.files;
        if (!files || files.length === 0) return;

        const target = bidsPickerTargetRef.current;
        if (!target) return;

        const result = await parseBIDSDirectory(files);

        if (result.errors.length > 0) {
            result.errors.forEach((e) => showError(e, 6000));
            event.target.value = '';
            return;
        }

        if (result.warnings.length > 0) {
            result.warnings.forEach((w) => showWarning(w, 5000));
        }

        if (result.info.length > 0) {
            showInfo(result.info.join(' '));
        }

        // Store structure — route to internal or regular BIDS node. A regular
        // BIDS node then opens its editor tab.
        if (target !== null && typeof target === 'object' && target.cwNodeId) {
            updateInternalBIDSNode(target.cwNodeId, { bidsStructure: result.bidsStructure });
        } else {
            handleBIDSNodeUpdate(target, { bidsStructure: result.bidsStructure });
            openBIDSTab(target);
        }

        // Reset file input so same directory can be re-selected
        event.target.value = '';
    };

    return {
        bidsFileInputRef,
        handleBIDSNodeUpdate,
        handleInternalBIDSUpdate,
        triggerBIDSDirectoryPicker,
        handleBIDSDirectorySelected,
    };
}
