import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Handle, Position } from 'reactflow';
import { usePinnableTooltip } from '../hooks/usePinnableTooltip.js';
import IONodeModal from './IONodeModal.jsx';
import { labelFontSize } from './nodeUtils.js';

/**
 * Renders Standard Template I/O nodes. Each node is bound to one template
 * variant at drop time — the I/O menu offers a separate node per variant —
 * so the binding is fixed for the node's lifetime. `template` is the
 * registry entry for the node's `templateId`, resolved by NodeComponent.
 *
 * Display behaviour mirrors BIDSNodeComponent: single in/out handles, Info
 * tooltip pinning, and an "Edit" double-click path into IONodeModal for
 * label/notes. The file itself is fetched at export, not here.
 */
const StandardTemplateNodeComponent = ({ data, template, isScatterInherited, isGatherNode }) => {
    const [showIOModal, setShowIOModal] = useState(false);
    const infoTip = usePinnableTooltip();

    return (
        <>
            <div className="node-wrapper node-io node-bids" onDoubleClick={() => setShowIOModal(true)}>
                <div className="node-top-row">
                    <span className="node-io-badge" />
                </div>
                <div className="node-content">
                    <Handle type="target" position={Position.Left} />
                    <span className="handle-label">IN</span>
                    <span className="node-label" style={{ fontSize: labelFontSize(data.displayLabel || data.label) }}>
                        {data.displayLabel || data.label}
                    </span>
                    <span className="handle-label">OUT</span>
                    <Handle type="source" position={Position.Right} />
                </div>
                <div className="node-bottom-row">
                    <span className="node-bottom-left">
                        {isScatterInherited && <span className="node-scatter-badge">{'↻'}</span>}
                        {isGatherNode && <span className="node-gather-badge">G</span>}
                        {data.notes && <span className="node-notes-badge">N</span>}
                    </span>
                    <span ref={infoTip.iconRef} className="node-info-btn" onClick={infoTip.onClick}>
                        Info
                    </span>
                </div>
            </div>

            {infoTip.show &&
                createPortal(
                    <div
                        ref={infoTip.tooltipRef}
                        className="workflow-tooltip"
                        style={{
                            top: infoTip.pos.top,
                            left: infoTip.pos.left,
                            transform: 'translateY(-50%)',
                        }}
                    >
                        <button className="tooltip-close-btn" onClick={infoTip.close}>
                            &times;
                        </button>
                        <div className="tooltip-section tooltip-fullname">
                            <span className="tooltip-text">Standard Template Input</span>
                        </div>
                        <div className="tooltip-section">
                            <span className="tooltip-label">Function:</span>
                            <span className="tooltip-text">
                                Provides a standard reference file (MNI152, fsaverage, atlas) to downstream tools.
                                Bundled into <code>additional_inputs/</code> at export.
                            </span>
                        </div>
                        <div className="tooltip-section">
                            <span className="tooltip-label">Variant:</span>
                            <span className="tooltip-text">{template.label}</span>
                        </div>
                        <div className="tooltip-section">
                            <span className="tooltip-label">Family:</span>
                            <span className="tooltip-text">{template.family}</span>
                        </div>
                        <div className="tooltip-section">
                            <span className="tooltip-label">File:</span>
                            <span className="tooltip-text">{template.filename}</span>
                        </div>
                        {template.citation && (
                            <div className="tooltip-section">
                                <span className="tooltip-label">Citation:</span>
                                <span className="tooltip-text">{template.citation}</span>
                            </div>
                        )}
                        {template.license && (
                            <div className="tooltip-section">
                                <span className="tooltip-label">License:</span>
                                <span className="tooltip-text">{template.license}</span>
                            </div>
                        )}
                    </div>,
                    document.body,
                )}
            <IONodeModal
                show={showIOModal}
                onHide={() => setShowIOModal(false)}
                label={data.label}
                notes={data.notes || ''}
                onSave={(updated) => data.onSaveIO?.(updated)}
            />
        </>
    );
};

export default StandardTemplateNodeComponent;
