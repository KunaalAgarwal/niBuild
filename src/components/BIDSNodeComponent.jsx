import { useState, useRef } from 'react';
import RadialNodeInfo from './radial/RadialNodeInfo.jsx';
import { usePinnableTooltip } from '../hooks/usePinnableTooltip.js';
import IONodePanel from './IONodePanel.jsx';
import RadialNode from './radial/RadialNode.jsx';

/**
 * Renders BIDS dataset nodes with info tooltip and data management.
 */
const BIDSNodeComponent = ({ data, isScatterInherited, isGatherNode }) => {
    const nodeRef = useRef(null);
    const [showIOPanel, setShowIOPanel] = useState(false);
    const infoTip = usePinnableTooltip();

    const selectionCount = data.bidsSelections?.selections ? Object.keys(data.bidsSelections.selections).length : 0;
    const hasData = data.bidsStructure != null;

    return (
        <>
            <RadialNode
                nodeRef={nodeRef}
                data={data}
                className="node-io node-bids"
                onDoubleClick={() => data.onUpdateBIDS?.({ _openModal: true })}
                flags={{ scatter: isScatterInherited, gather: isGatherNode, notes: data.notes, warning: !hasData }}
                summary={
                    <span className="node-io-badge-text">
                        {hasData && selectionCount > 0
                            ? `${selectionCount} output${selectionCount !== 1 ? 's' : ''}`
                            : 'BIDS'}
                    </span>
                }
                actions={
                    <>
                        <button
                            type="button"
                            onClick={(e) => {
                                e.stopPropagation();
                                data.onUpdateBIDS?.({ _openModal: true });
                            }}
                        >
                            Data
                        </button>
                        <button
                            type="button"
                            ref={infoTip.iconRef}
                            onClick={infoTip.onClick}
                            aria-expanded={infoTip.show}
                        >
                            Info
                        </button>
                        <button type="button" onClick={() => setShowIOPanel(true)}>
                            Notes
                        </button>
                    </>
                }
            />

            {/* BIDS Info tooltip */}
            {infoTip.show && (
                <RadialNodeInfo tip={infoTip}>
                    <div className="tooltip-section tooltip-fullname">
                        <span className="tooltip-text">BIDS Dataset Input</span>
                    </div>
                    <div className="tooltip-section">
                        <span className="tooltip-label">BIDS:</span>
                        <span className="tooltip-text">
                            Brain Imaging Data Structure — a standard for organizing neuroimaging datasets
                        </span>
                    </div>
                    <div className="tooltip-section">
                        <span className="tooltip-label">Function:</span>
                        <span className="tooltip-text">
                            Loads a BIDS-formatted dataset and exposes selected data streams as output ports
                        </span>
                    </div>
                    {data.bidsStructure && (
                        <>
                            <div className="tooltip-section">
                                <span className="tooltip-label">Dataset:</span>
                                <span className="tooltip-text">{data.bidsStructure.datasetName || 'Unknown'}</span>
                            </div>
                            <div className="tooltip-section">
                                <span className="tooltip-label">Subjects:</span>
                                <span className="tooltip-text">{Object.keys(data.bidsStructure.subjects).length}</span>
                            </div>
                        </>
                    )}
                    {data.bidsSelections && (
                        <div className="tooltip-section">
                            <span className="tooltip-label">Outputs:</span>
                            <span className="tooltip-text">
                                {Object.keys(data.bidsSelections.selections).join(', ')}
                            </span>
                        </div>
                    )}
                    {!data.bidsStructure && (
                        <div className="tooltip-section">
                            <span className="tooltip-label" style={{ color: 'var(--color-warning)' }}>
                                Status:
                            </span>
                            <span className="tooltip-text">
                                No dataset loaded. Open &quot;Data&quot; to choose a BIDS folder.
                            </span>
                        </div>
                    )}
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

export default BIDSNodeComponent;
