import { useState, useRef } from 'react';
import IONodePanel from './IONodePanel.jsx';
import RadialNodeInfo from './radial/RadialNodeInfo.jsx';
import { usePinnableTooltip } from '../hooks/usePinnableTooltip.js';
import RadialNode from './radial/RadialNode.jsx';
import { useSidebar } from '../context/SidebarContext.jsx';
import { useWorkflowMeta } from '../context/WorkflowMetaContext.jsx';

const IONodeComponent = ({ data, id, isScatterInherited, isGatherNode }) => {
    const nodeRef = useRef(null);
    const [showIOPanel, setShowIOPanel] = useState(false);
    const isOutputNode = data.isOutputNode || data.label === 'Output';
    const { setSelectedNode, setActiveTab } = useSidebar();
    const { workspaceId } = useWorkflowMeta();
    const infoTip = usePinnableTooltip();

    const handleDoubleClick = isOutputNode
        ? () => {
              if (workspaceId) setSelectedNode(workspaceId, id);
              setActiveTab('params');
          }
        : undefined;

    return (
        <>
            <RadialNode
                nodeRef={nodeRef}
                data={data}
                className="node-io"
                onDoubleClick={handleDoubleClick}
                flags={{
                    scatter: isScatterInherited,
                    gather: isGatherNode,
                    when: data.whenExpression,
                    fx: Object.keys(data.expressions || {}).length > 0,
                    notes: data.notes,
                }}
                actions={
                    <>
                        {!isOutputNode && (
                            <button
                                type="button"
                                ref={infoTip.iconRef}
                                onClick={infoTip.onClick}
                                aria-expanded={infoTip.show}
                            >
                                Info
                            </button>
                        )}
                        <button type="button" onClick={() => setShowIOPanel(true)}>
                            Notes
                        </button>
                    </>
                }
            />
            {!isOutputNode && infoTip.show && (
                <RadialNodeInfo tip={infoTip}>
                    <div className="tooltip-section tooltip-fullname">
                        <span className="tooltip-text">Workflow Input</span>
                    </div>
                    <div className="tooltip-section">
                        <span className="tooltip-label">Function:</span>
                        <span className="tooltip-text">
                            Provides an external file or directory to downstream tools in the workflow
                        </span>
                    </div>
                </RadialNodeInfo>
            )}
            <IONodePanel
                anchorRef={nodeRef}
                show={showIOPanel}
                onHide={() => setShowIOPanel(false)}
                label={data.label}
                notes={data.notes || ''}
                onSave={(updated) => data.onSaveIO?.(updated)}
            />
        </>
    );
};

export default IONodeComponent;
