import { useState } from 'react';
import IONodeModal from './IONodeModal.jsx';
import OutputConfigModal from './OutputConfigModal.jsx';
import RadialNode from './radial/RadialNode.jsx';

/**
 * Renders I/O dummy nodes (Input/Output) with the shared radial layout.
 */
const IONodeComponent = ({ data, id, isScatterInherited, isGatherNode, propagatedIds }) => {
    const [showIOModal, setShowIOModal] = useState(false);
    const [showOutputConfigModal, setShowOutputConfigModal] = useState(false);

    const isOutputNode = data.isOutputNode === true || data.label === 'Output';
    const outputCount =
        isOutputNode && data.selectedOutputs ? Object.values(data.selectedOutputs).filter(Boolean).length : null;

    return (
        <>
            <RadialNode
                data={data}
                className="node-io"
                onDoubleClick={() => setShowIOModal(true)}
                flags={{
                    scatter: isScatterInherited,
                    gather: isGatherNode,
                    when: data.whenExpression,
                    fx: Object.keys(data.expressions || {}).length > 0,
                    notes: data.notes,
                }}
                actions={
                    isOutputNode && (
                        <button
                            type="button"
                            onClick={(e) => {
                                e.stopPropagation();
                                setShowOutputConfigModal(true);
                            }}
                        >
                            {outputCount !== null ? `Config (${outputCount})` : 'Config'}
                        </button>
                    )
                }
            />
            <IONodeModal
                show={showIOModal}
                onHide={() => setShowIOModal(false)}
                label={data.label}
                notes={data.notes || ''}
                onSave={(updated) => data.onSaveIO?.(updated)}
            />
            {isOutputNode && (
                <OutputConfigModal
                    show={showOutputConfigModal}
                    onHide={() => setShowOutputConfigModal(false)}
                    outputNodeId={id}
                    outputNodeData={data}
                    scatteredNodeIds={propagatedIds}
                    onSave={(updated) => data.onSaveOutputConfig?.(updated)}
                />
            )}
        </>
    );
};

export default IONodeComponent;
