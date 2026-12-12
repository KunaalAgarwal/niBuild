import { useState, useRef } from 'react';
import RadialNodeInfo from './radial/RadialNodeInfo.jsx';
import { usePinnableTooltip } from '../hooks/usePinnableTooltip.js';
import IONodePanel from './IONodePanel.jsx';
import RadialNode from './radial/RadialNode.jsx';

/**
 * Renders Standard Template I/O nodes. Each node is bound to one template
 * variant at drop time — the I/O menu offers a separate node per variant —
 * so the binding is fixed for the node's lifetime. `template` is the
 * registry entry for the node's `templateId`, resolved by NodeComponent.
 *
 * Display behaviour mirrors BIDSNodeComponent: single in/out handles, Info
 * tooltip pinning, and an "Edit" double-click path into IONodePanel for
 * label/notes. The file itself is fetched at export, not here.
 */
const StandardTemplateNodeComponent = ({ data, template, isScatterInherited, isGatherNode }) => {
    const nodeRef = useRef(null);
    const [showIOPanel, setShowIOPanel] = useState(false);
    const infoTip = usePinnableTooltip();

    return (
        <>
            <RadialNode
                nodeRef={nodeRef}
                data={data}
                className="node-io node-bids"
                flags={{ scatter: isScatterInherited, gather: isGatherNode, notes: data.notes }}
                actions={
                    <>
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

            {infoTip.show && (
                <RadialNodeInfo tip={infoTip}>
                    <div className="tooltip-section tooltip-fullname">
                        <span className="tooltip-text">Standard Template Input</span>
                    </div>
                    <div className="tooltip-section">
                        <span className="tooltip-label">Function:</span>
                        <span className="tooltip-text">
                            Provides a standard reference file (MNI152, fsaverage, atlas) to downstream tools. Bundled
                            into <code>additional_inputs/</code> at export.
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

export default StandardTemplateNodeComponent;
