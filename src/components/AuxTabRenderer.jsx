import { useCallback, useMemo, useEffect } from 'react';
import CWLPreviewContent from './CWLPreviewContent.jsx';
import BIDSDataPanel from './BIDSDataPanel.jsx';
import { useSidebar } from '../context/SidebarContext.jsx';
import { useParameterService } from '../context/ParameterEditorContext.jsx';
import ToolParamPanel from './ToolParamPanel.jsx';
import { useAuxTabsContext } from '../context/AuxTabContext.jsx';
import { useToast } from '../context/ToastContext.jsx';

/**
 * Renders the active aux tab's content inside the editor area, dispatching on `tab.type`.
 *
 * For .cwl / .yml tabs, reads workflow data from the bound workspace.
 * BIDS uses its registered canvas handler. Parameters commit to their owning workspace.
 */
function AuxTabRenderer({ tab, workspace }) {
    const { closeAuxTab, invokeSaveHandler, setTabDirty } = useAuxTabsContext();
    const { showInfo, showWarning } = useToast();

    const onCloseSelf = useCallback(() => closeAuxTab(tab.id), [tab.id, closeAuxTab]);

    // Wired into each panel that has a Save button (BIDS, custom workflow). The
    // panel emits dirty=true on its first user edit (or on mount if hydrated
    // from an initialDraft) and dirty=false after a successful save. The
    // reducer no-ops same-value dispatches.
    const handleDirtyChange = useCallback((isDirty) => setTabDirty(tab.id, isDirty), [setTabDirty, tab.id]);

    const { ready } = useParameterService();
    const getDataFromWorkspace = useCallback(() => (ready ? workspace : null), [workspace, ready]);

    const { setActiveTab } = useSidebar();
    useEffect(() => {
        if (['tool-param-modal', 'param-modal'].includes(tab.type)) setActiveTab('menu');
    }, [tab.id, tab.type, setActiveTab]);

    const node = useMemo(
        () => (tab.nodeId ? (workspace?.nodes || []).find((n) => n.id === tab.nodeId) : null),
        [workspace, tab.nodeId],
    );

    // Short user-facing label for log entries — falls back gracefully.
    const nodeLabel = node?.data?.displayLabel || node?.data?.label || tab.nodeId || 'node';

    if (!tab) return null;

    if (tab.type === 'cwl' || tab.type === 'yml') {
        return (
            <div className="ide-aux-tab-content ide-aux-tab-cwl">
                <CWLPreviewContent
                    getWorkflowData={getDataFromWorkspace}
                    focusTarget={tab.initialState}
                    pane={tab.type === 'cwl' ? 'workflow' : 'job'}
                    mode="tab"
                />
            </div>
        );
    }

    if (tab.type === 'bids-modal') {
        if (!node) {
            return (
                <div className="ide-aux-tab-empty">
                    BIDS node no longer exists in this workspace. Close this tab to dismiss.
                </div>
            );
        }
        return (
            <div className="ide-aux-tab-content ide-aux-tab-modal">
                <BIDSDataPanel
                    // One panel per tab, so moving between two BIDS tabs
                    // starts each from its own node.
                    key={tab.id}
                    bidsStructure={node.data?.bidsStructure}
                    savedSelections={node.data?.bidsSelections}
                    onChooseDirectory={() => {
                        if (!invokeSaveHandler('bids-directory', tab.nodeId)) {
                            showWarning('This BIDS node is no longer available. Reopen Data from the canvas.');
                        }
                    }}
                    onDirtyChange={handleDirtyChange}
                    onSave={(data) => {
                        const ok = invokeSaveHandler('bids-modal', tab.nodeId, data);
                        if (ok) {
                            showInfo(`BIDS data saved for "${nodeLabel}"`);
                            // Let the BIDS canvas update commit before its tab closes.
                            // closeAuxTab automatically returns focus to the parent workspace.
                            queueMicrotask(() => closeAuxTab(tab.id));
                        } else {
                            console.warn('[AuxTabRenderer] No bids-modal save handler registered for', tab.nodeId);
                            showWarning(`Couldn't save BIDS data — "${nodeLabel}" is no longer on the canvas`);
                        }
                    }}
                    onCancel={onCloseSelf}
                />
            </div>
        );
    }

    if (['tool-param-modal', 'param-modal'].includes(tab.type)) {
        if (!node) return <div className="ide-aux-tab-empty">This node is no longer in the workspace.</div>;
        return (
            <ToolParamPanel
                key={JSON.stringify([workspace.id, node.id])}
                workspace={workspace}
                nodeId={node.id}
                tab={tab}
                onDirtyChange={handleDirtyChange}
            />
        );
    }
    return null;
}

export default AuxTabRenderer;
