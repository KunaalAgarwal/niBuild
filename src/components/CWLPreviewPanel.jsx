import { useState, useCallback } from 'react';
import CWLPreviewContent from './CWLPreviewContent.jsx';
import { useAuxTabsContext } from '../context/AuxTabContext.jsx';
import '../styles/cwlPreviewPanel.css';

/**
 * Right-side panel: thin chrome around CWLPreviewContent.
 * Has an internal .cwl/.yml switcher and Expand/Collapse buttons.
 * Expand opens both files as full editor tabs.
 */
function CWLPreviewPanel({ getWorkflowData, workspaceId, workflowName, onCollapse }) {
    const [activeTab, setActiveTab] = useState('workflow');
    const { openAuxTab, setActiveTabKey } = useAuxTabsContext();

    const handleExpand = useCallback(() => {
        if (!workspaceId) return;
        const cwlId = openAuxTab({ type: 'cwl', workspaceId });
        openAuxTab({ type: 'yml', workspaceId });
        setActiveTabKey(`aux-${cwlId}`);
    }, [workspaceId, openAuxTab, setActiveTabKey]);

    const baseName = workflowName || 'workflow';

    return (
        <div className="cwl-preview-panel">
            <div className="cwl-preview-header">
                <div className="cwl-tab-bar">
                    <button
                        className={`cwl-tab${activeTab === 'workflow' ? ' active' : ''}`}
                        onClick={() => setActiveTab('workflow')}
                    >
                        {baseName}.cwl
                    </button>
                    <button
                        className={`cwl-tab${activeTab === 'job' ? ' active' : ''}`}
                        onClick={() => setActiveTab('job')}
                    >
                        {baseName}_job.yml
                    </button>
                </div>
                {onCollapse && (
                    <button
                        className="cwl-collapse-btn"
                        onClick={onCollapse}
                        title="Collapse panel"
                        aria-label="Collapse panel"
                    >
                        &raquo;
                    </button>
                )}
            </div>

            <div className="cwl-preview-body">
                {workspaceId && (
                    <button className="cwl-expand-btn" onClick={handleExpand} title="Open .cwl and .yml as tabs">
                        Expand
                    </button>
                )}
                <CWLPreviewContent getWorkflowData={getWorkflowData} pane={activeTab} mode="panel" />
            </div>
        </div>
    );
}

export default CWLPreviewPanel;
