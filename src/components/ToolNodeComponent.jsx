import { useMemo } from 'react';
import RadialNodeInfo from './radial/RadialNodeInfo.jsx';
import { getToolConfigSync } from '../utils/toolRegistry.js';
import { annotationByName } from '../utils/toolAnnotations.js';
import { usePinnableTooltip } from '../hooks/usePinnableTooltip.js';
import { useWorkflowMeta } from '../context/WorkflowMetaContext.jsx';
import { useSidebar } from '../context/SidebarContext.jsx';
import RadialNode from './radial/RadialNode.jsx';

/**
 * Renders regular tool nodes. The parameter editor (docker version, scatter,
 * conditional, expressions, etc.) renders in the left sidebar's "Params" tab
 * — see SidebarParamContent / ToolParamPanel. Click "Params" or double-click
 * the node to edit its shared workspace draft.
 *
 * A step of an expanded pipeline (`data.pipelineMember`) also names its
 * pipeline and has a Collapse button, which puts the whole pipeline back as
 * one node.
 */
const ToolNodeComponent = ({ data, id, isScatterInherited, isGatherNode }) => {
    const { workspaceId, collapsePipeline } = useWorkflowMeta();
    const pipeline = data.pipelineMember;
    const { setSelectedNode, setActiveTab } = useSidebar();
    const infoTip = usePinnableTooltip();

    const tool = getToolConfigSync(data.label);
    const dockerImage = tool?.dockerImage || null;
    const dockerVersion = data.dockerVersion || 'latest';

    const toolInfo = useMemo(() => annotationByName.get(data.label) || null, [data.label]);

    // Select this node in the sidebar and switch the strip to Params. The
    // canvas's ReactFlow.onSelectionChange will also fire on the same click
    // and write the same selection — defence-in-depth so callers via the
    // explicit Params button (which doesn't go through ReactFlow's selection
    // logic) still target the sidebar correctly.
    const handleOpenTab = () => {
        if (workspaceId) setSelectedNode(workspaceId, id);
        setActiveTab('params');
    };

    const handleCollapse = (e) => {
        e.stopPropagation();
        collapsePipeline?.(pipeline.instanceId);
    };

    return (
        <>
            <RadialNode
                data={data}
                onDoubleClick={handleOpenTab}
                summary={pipeline && <span className="node-pipeline-badge-text">{pipeline.collapsed?.label}</span>}
                version={dockerImage && dockerVersion}
                flags={{
                    scatter: isScatterInherited,
                    gather: isGatherNode,
                    when: data.whenExpression,
                    fx: Object.keys(data.expressions || {}).length > 0,
                }}
                actions={
                    <>
                        <button type="button" onClick={handleOpenTab}>
                            Params
                        </button>
                        {toolInfo && (
                            <button
                                type="button"
                                ref={infoTip.iconRef}
                                onClick={infoTip.onClick}
                                aria-expanded={infoTip.show}
                            >
                                Info
                            </button>
                        )}
                        {pipeline && (
                            <button type="button" onClick={handleCollapse}>
                                Collapse
                            </button>
                        )}
                    </>
                }
            />

            {/* Info Tooltip (same style as workflowMenuItem) */}
            {infoTip.show && toolInfo && (
                <RadialNodeInfo tip={infoTip}>
                    {toolInfo.fullName && (
                        <div className="tooltip-section tooltip-fullname">
                            <span className="tooltip-text">{toolInfo.fullName}</span>
                        </div>
                    )}
                    <div className="tooltip-section">
                        <span className="tooltip-label">Function:</span>
                        <span className="tooltip-text">{toolInfo.function}</span>
                    </div>
                    {toolInfo.modality && (
                        <div className="tooltip-section">
                            <span className="tooltip-label">Expected Input:</span>
                            <span className="tooltip-text">{toolInfo.modality}</span>
                        </div>
                    )}
                    {toolInfo.keyParameters && (
                        <div className="tooltip-section">
                            <span className="tooltip-label">Key Parameters:</span>
                            <span className="tooltip-text">{toolInfo.keyParameters}</span>
                        </div>
                    )}
                    {toolInfo.keyPoints && (
                        <div className="tooltip-section">
                            <span className="tooltip-label">Key Points:</span>
                            <span className="tooltip-text">{toolInfo.keyPoints}</span>
                        </div>
                    )}
                    <div className="tooltip-section">
                        <span className="tooltip-label">Typical Use:</span>
                        <span className="tooltip-text">{toolInfo.typicalUse}</span>
                    </div>
                </RadialNodeInfo>
            )}
        </>
    );
};

export default ToolNodeComponent;
