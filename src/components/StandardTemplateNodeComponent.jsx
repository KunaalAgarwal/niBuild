import { useState, useRef } from 'react';
import RadialNodeInfo from './radial/RadialNodeInfo.jsx';
import { usePinnableTooltip } from '../hooks/usePinnableTooltip.js';
import IONodePanel from './IONodePanel.jsx';
import RadialNode from './radial/RadialNode.jsx';
import TooltipLinks from './TooltipLinks.jsx';
import { referenceLinks } from '../data/templateReferences.js';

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
    const { source, licenseInfo } = template;
    // Which version of the file a crate will hold: the day it was published.
    const version = source.lastModified ? ` (version of ${source.lastModified.slice(0, 10)})` : '';
    // The papers and pages behind the file, as links: the card has no room for them in words.
    const links = referenceLinks(template.references);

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
                            into <code>data/</code> at export.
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
                    <div className="tooltip-section">
                        <span className="tooltip-label">Source:</span>
                        <span className="tooltip-text">
                            TemplateFlow, {source.path}
                            {version}
                        </span>
                    </div>
                    {links.length > 0 && (
                        <div className="tooltip-section">
                            <span className="tooltip-label">References:</span>
                            <span className="tooltip-text">
                                <TooltipLinks links={links} />
                            </span>
                        </div>
                    )}
                    <div className="tooltip-section">
                        <span className="tooltip-label">License:</span>
                        <span className="tooltip-text">
                            {licenseInfo.label}
                            {licenseInfo.caution && <strong> ({licenseInfo.caution})</strong>}
                            {licenseInfo.template && (
                                <>
                                    {licenseInfo.of === 'atlas' ? ', of the atlas' : ', of this file'}. The template
                                    itself: {licenseInfo.template.label}
                                    {licenseInfo.template.caution && <strong> ({licenseInfo.template.caution})</strong>}
                                </>
                            )}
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

export default StandardTemplateNodeComponent;
