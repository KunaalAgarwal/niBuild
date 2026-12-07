import RadialNodeInfo from './radial/RadialNodeInfo.jsx';
import { usePinnableTooltip } from '../hooks/usePinnableTooltip.js';
import { useWorkflowMeta } from '../context/WorkflowMetaContext.jsx';
import { useSidebar } from '../context/SidebarContext.jsx';
import RadialNode from './radial/RadialNode.jsx';

/**
 * Renders custom workflow (sub-workflow) nodes with distinct styling.
 */
const CustomWorkflowNodeComponent = ({ id, data, isScatterInherited, isGatherNode }) => {
    const { workspaceId } = useWorkflowMeta();
    const { setSelectedNode, setActiveTab } = useSidebar();
    const customInfoTip = usePinnableTooltip();

    const nonDummyInternalNodes = (data.internalNodes || []).filter((n) => !n.isDummy);
    const nonDummyCount = nonDummyInternalNodes.length;
    const hasAnyWhen = nonDummyInternalNodes.some((n) => n.whenExpression);
    const hasAnyFx = nonDummyInternalNodes.some((n) => n.expressions && Object.keys(n.expressions).length > 0);
    const hasAnyScatter = nonDummyInternalNodes.some((n) => (n.scatterInputs?.length || 0) > 0);
    const internalBIDSNode = (data.internalNodes || []).find((n) => n.isBIDS);
    const hasBIDSNode = !!internalBIDSNode;
    const hasBIDSData = hasBIDSNode && internalBIDSNode.bidsStructure != null;

    // Select this custom-workflow node in the sidebar and switch the strip to
    // Params. Saves are still routed back through the registered handler in
    // workflowCanvas.jsx (registerSaveHandler('param-modal', id, ...)) — same
    // plumbing the aux tab path uses.
    const handleOpenCustomTab = () => {
        if (workspaceId) setSelectedNode(workspaceId, id);
        setActiveTab('params');
    };

    const toolLabels = nonDummyInternalNodes.map((n) => n.label);
    const internalEdgeCount = (data.internalEdges || []).filter((e) => {
        const src = (data.internalNodes || []).find((n) => n.id === e.source);
        const tgt = (data.internalNodes || []).find((n) => n.id === e.target);
        return src && tgt && !src.isDummy && !tgt.isDummy;
    }).length;

    return (
        <>
            <RadialNode
                data={data}
                className="node-custom-workflow"
                onDoubleClick={handleOpenCustomTab}
                flags={{
                    scatter: isScatterInherited || hasAnyScatter,
                    gather: isGatherNode,
                    when: hasAnyWhen,
                    fx: hasAnyFx,
                    warning: data.hasValidationWarnings,
                }}
                summary={
                    <span className="node-custom-badge-text">
                        {hasBIDSNode ? nonDummyCount : `${nonDummyCount} tool${nonDummyCount === 1 ? '' : 's'}`}
                    </span>
                }
                actions={
                    <>
                        <button type="button" onClick={handleOpenCustomTab}>
                            Params
                        </button>
                        {hasBIDSNode && (
                            <button
                                type="button"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    data.onUpdateInternalBIDS?.(
                                        hasBIDSData ? { _openModal: true } : { _pickDirectory: true },
                                    );
                                }}
                            >
                                Data
                            </button>
                        )}
                        <button
                            type="button"
                            ref={customInfoTip.iconRef}
                            onClick={customInfoTip.onClick}
                            aria-expanded={customInfoTip.show}
                        >
                            Info
                        </button>
                    </>
                }
            />

            {customInfoTip.show && (
                <RadialNodeInfo tip={customInfoTip}>
                    <div className="tooltip-section tooltip-fullname">
                        <span className="tooltip-text">{data.label}</span>
                    </div>
                    <div className="tooltip-section">
                        <span className="tooltip-label">Tools ({nonDummyCount}):</span>
                        <span className="tooltip-text">{toolLabels.join(' \u2192 ')}</span>
                    </div>
                    <div className="tooltip-section">
                        <span className="tooltip-label">Internal Edges:</span>
                        <span className="tooltip-text">{internalEdgeCount}</span>
                    </div>
                    {(hasAnyScatter || hasAnyWhen || hasAnyFx) && (
                        <div className="tooltip-section">
                            <span className="tooltip-label">Features:</span>
                            <span className="tooltip-text">
                                {[hasAnyScatter && 'Scatter', hasAnyWhen && 'Conditional', hasAnyFx && 'Expressions']
                                    .filter(Boolean)
                                    .join(', ')}
                            </span>
                        </div>
                    )}
                    {data.hasValidationWarnings && (
                        <div className="tooltip-section">
                            <span className="tooltip-label" style={{ color: 'var(--color-warning)' }}>
                                Warning:
                            </span>
                            <span className="tooltip-text">Contains invalid edges or parameter mappings</span>
                        </div>
                    )}
                </RadialNodeInfo>
            )}
        </>
    );
};

export default CustomWorkflowNodeComponent;
