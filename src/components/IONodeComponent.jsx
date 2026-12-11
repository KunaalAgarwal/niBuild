import { useState, useRef } from 'react';
import IONodePanel from './IONodePanel.jsx';
import RadialNode from './radial/RadialNode.jsx';

const IONodeComponent = ({ data, isScatterInherited, isGatherNode }) => {
    const nodeRef = useRef(null);
    const [showIOPanel, setShowIOPanel] = useState(false);

    return (
        <>
            <RadialNode
                nodeRef={nodeRef}
                data={data}
                className="node-io"
                onDoubleClick={() => setShowIOPanel(true)}
                flags={{
                    scatter: isScatterInherited,
                    gather: isGatherNode,
                    when: data.whenExpression,
                    fx: Object.keys(data.expressions || {}).length > 0,
                    notes: data.notes,
                }}
            />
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
