import RadialNodeInfo from './radial/RadialNodeInfo.jsx';
import { usePinnableTooltip } from '../hooks/usePinnableTooltip.js';
import { getPipelineDefinition } from '../data/pipelineDefinitions.js';
import { stepsOf } from '../utils/pipelineGraph.js';
import RadialNode from './radial/RadialNode.jsx';

/**
 * Renders a collapsed pipeline node (e.g. fMRIPrep, MRIQC).
 *
 * Mirrors CustomWorkflowNodeComponent visually but is backed by a pre-baked
 * pipeline definition from `src/data/pipelineDefinitions.js` rather than a
 * user-saved internal graph.
 *
 * Click "Expand" to show the pipeline as its steps on the canvas. Collapse on
 * any of the steps brings this node back, with the edits made to them (see
 * utils/pipelineGraph.js).
 */
const PipelineNodeComponent = ({ data }) => {
    const infoTip = usePinnableTooltip();

    const definition = getPipelineDefinition(data.pipelineId);

    // The steps that would expand: the definition's under the current
    // options, or the node's own once one of them was edited.
    const { nodes: activeNodes } = stepsOf(data);
    const cliCount = activeNodes.length;
    const gapCount = activeNodes.filter((n) => n._gap).length;
    const edited = !!data.pipelineGraph;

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
                        {edited ? ' · edited' : ''}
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
                    {edited && (
                        <div className="tooltip-section">
                            <span className="tooltip-label">Edited:</span>
                            <span className="tooltip-text">
                                Holds changes made to its steps while expanded. Changing an option resets them.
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
