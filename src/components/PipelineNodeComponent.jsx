import RadialNodeInfo from './radial/RadialNodeInfo.jsx';
import { usePinnableTooltip } from '../hooks/usePinnableTooltip.js';
import { getPipelineDefinition, filterPipelineByOptions } from '../data/pipelineDefinitions.js';
import RadialNode from './radial/RadialNode.jsx';

/**
 * Renders a collapsed pipeline node (e.g. fMRIPrep, MRIQC).
 *
 * Mirrors CustomWorkflowNodeComponent visually but is backed by a pre-baked
 * pipeline definition from `src/data/pipelineDefinitions.js` rather than a
 * user-saved internal graph.
 *
 * Click "Expand" to splatter the constituent CLI nodes onto the canvas
 * (destructive — the wrapper is consumed and replaced by the constituent
 * graph, mirroring `kind: 'workflow'` saved custom workflows).
 */
const PipelineNodeComponent = ({ data }) => {
    const infoTip = usePinnableTooltip();

    const definition = getPipelineDefinition(data.pipelineId);
    const options = data.pipelineOptions || {};

    // Filter by current options so the badge counts reflect what would expand.
    const { nodes: activeNodes } = definition ? filterPipelineByOptions(definition, options) : { nodes: [] };
    const cliCount = activeNodes.length;
    const gapCount = activeNodes.filter((n) => n._gap).length;

    // Distinct stages (for the tooltip)
    const stages = Array.from(new Set(activeNodes.map((n) => n.stage).filter(Boolean)));

    const handleExpand = (e) => {
        e.stopPropagation();
        data.onExpand?.();
    };

    const handleOptions = (e) => {
        e.stopPropagation();
        data.onOpenOptions?.();
    };

    return (
        <>
            <RadialNode
                data={data}
                className="node-pipeline"
                onDoubleClick={handleExpand}
                summary={
                    <span className="node-pipeline-badge-text">
                        {cliCount} steps{gapCount > 0 ? ` · ${gapCount} gaps` : ''}
                    </span>
                }
                actions={
                    <>
                        <button type="button" onClick={handleOptions}>
                            Options
                        </button>
                        <button type="button" onClick={handleExpand}>
                            Expand
                        </button>
                        <button
                            type="button"
                            ref={infoTip.iconRef}
                            onClick={infoTip.onClick}
                            aria-expanded={infoTip.show}
                        >
                            Info
                        </button>
                    </>
                }
            />

            {infoTip.show && (
                <RadialNodeInfo tip={infoTip}>
                    <div className="tooltip-section tooltip-fullname">
                        <span className="tooltip-text">
                            {definition?.name || data.label}
                            {definition?.version ? ` (${definition.version})` : ''}
                        </span>
                    </div>
                    {definition?.description && (
                        <div className="tooltip-section">
                            <span className="tooltip-text">{definition.description}</span>
                        </div>
                    )}
                    <div className="tooltip-section">
                        <span className="tooltip-label">CLI steps:</span>
                        <span className="tooltip-text">{cliCount}</span>
                    </div>
                    {gapCount > 0 && (
                        <div className="tooltip-section">
                            <span className="tooltip-label" style={{ color: 'var(--color-warning)' }}>
                                Missing CWL ({gapCount}):
                            </span>
                            <span className="tooltip-text">
                                Some constituent CLI tools have no CWL wrapper in niBuild yet.
                            </span>
                        </div>
                    )}
                    {stages.length > 0 && (
                        <div className="tooltip-section">
                            <span className="tooltip-label">Stages ({stages.length}):</span>
                            <span className="tooltip-text">{stages.join(' · ')}</span>
                        </div>
                    )}
                    {definition?.docUrl && (
                        <div className="tooltip-section">
                            <a
                                href={definition.docUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="tooltip-link"
                            >
                                Documentation
                            </a>
                        </div>
                    )}
                </RadialNodeInfo>
            )}
        </>
    );
};

export default PipelineNodeComponent;
