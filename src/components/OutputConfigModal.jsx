import { useState, useEffect, useMemo } from 'react';
import { Modal, Button } from 'react-bootstrap';
import { useNodes, useEdges } from 'reactflow';
import { outputChoices, initialOutputChoices } from '../authoring/outputChoices.js';
import '../styles/outputConfigModal.css';

/**
 * Traverse edges backwards from the Output node to find all upstream non-dummy nodes.
 * Uses BFS in reverse direction (following edges from target to source).
 */
function discoverUpstreamNodes(outputNodeId, allNodes, allEdges) {
    const nodeMap = new Map(allNodes.map((n) => [n.id, n]));

    // Build reverse adjacency: target -> [source IDs]
    const reverseAdj = new Map();
    for (const edge of allEdges) {
        if (!reverseAdj.has(edge.target)) reverseAdj.set(edge.target, []);
        reverseAdj.get(edge.target).push(edge.source);
    }

    const visited = new Set();
    const upstreamNodes = [];
    const queue = [outputNodeId];
    visited.add(outputNodeId);

    while (queue.length > 0) {
        const currentId = queue.shift();
        const sourceIds = reverseAdj.get(currentId) || [];

        for (const sourceId of sourceIds) {
            if (visited.has(sourceId)) continue;
            visited.add(sourceId);

            const sourceNode = nodeMap.get(sourceId);
            if (!sourceNode) continue;

            // Collect non-dummy tool nodes
            if (!sourceNode.data?.isDummy) {
                upstreamNodes.push(sourceNode);
            }

            // Continue traversal through all nodes to reach further upstream
            queue.push(sourceId);
        }
    }

    return upstreamNodes;
}

const OutputConfigModal = ({ show, onHide, outputNodeId, outputNodeData, scatteredNodeIds, onSave }) => {
    const allNodes = useNodes();
    const allEdges = useEdges();
    const [selections, setSelections] = useState({});
    const existing = outputNodeData?.selectedOutputs;

    // Discover upstream nodes and their outputs
    const upstreamData = useMemo(() => {
        if (!show || !outputNodeId) return [];

        const upstreamNodes = discoverUpstreamNodes(outputNodeId, allNodes, allEdges);
        // An API-saved Output node may explicitly select a producer before it is wired to the marker.
        // An explicitly empty graph-level selection projects to an unconnected Output marker.
        // Offer the existing producers so the researcher can select outputs without reconstructing the marker.
        if (existing != null && upstreamNodes.length === 0)
            upstreamNodes.push(...allNodes.filter((n) => !n.data.isDummy));
        const included = new Set(upstreamNodes.map((n) => n.id));
        const selectedIds = new Set(Object.keys(existing || {}).map((key) => key.split('/')[0]));
        for (const n of allNodes)
            if (selectedIds.has(n.id) && !included.has(n.id) && !n.data.isDummy) upstreamNodes.push(n);

        return upstreamNodes.map((node) => ({
            nodeId: node.id,
            label: node.data.displayLabel || node.data.label,
            isCustomWorkflow: node.data.isCustomWorkflow || false,
            isScattered: scatteredNodeIds?.has(node.id) || false,
            outputs: outputChoices(node),
        }));
    }, [show, outputNodeId, allNodes, allEdges, scatteredNodeIds, existing]);

    // Initialize selections when modal opens
    useEffect(() => {
        if (!show) return;

        setSelections(initialOutputChoices(upstreamData, existing));
    }, [show, upstreamData, existing]);

    const handleToggle = (key) => {
        setSelections((prev) => ({ ...prev, [key]: !prev[key] }));
    };

    const handleSelectAll = () => {
        setSelections((prev) => {
            const all = {};
            for (const key of Object.keys(prev)) all[key] = true;
            return all;
        });
    };

    const handleSelectNone = () => {
        setSelections((prev) => {
            const none = {};
            for (const key of Object.keys(prev)) none[key] = false;
            return none;
        });
    };

    const selectedCount = Object.values(selections).filter(Boolean).length;
    const totalCount = Object.keys(selections).length;

    const handleSave = () => {
        onSave({
            selectedOutputs: selections,
        });
        onHide();
    };

    return (
        <Modal show={show} onHide={onHide} centered size="lg" className="output-config-modal">
            <Modal.Header closeButton closeVariant="white">
                <Modal.Title>Configure Workflow Outputs</Modal.Title>
            </Modal.Header>
            <Modal.Body onClick={(e) => e.stopPropagation()}>
                {upstreamData.length === 0 ? (
                    <div className="output-config-empty">
                        No upstream tool nodes found. Connect this Output node to your workflow.
                    </div>
                ) : (
                    <>
                        <div className="output-config-toolbar">
                            <span className="output-config-count">
                                {selectedCount} of {totalCount} output{totalCount !== 1 ? 's' : ''} selected
                            </span>
                            <div className="output-config-actions">
                                <Button variant="link" size="sm" onClick={handleSelectAll}>
                                    Select All
                                </Button>
                                <Button variant="link" size="sm" onClick={handleSelectNone}>
                                    Select None
                                </Button>
                            </div>
                        </div>

                        <div className="output-config-groups">
                            {upstreamData.map((group) => (
                                <div key={group.nodeId} className="output-config-group">
                                    <div className="output-config-group-header">
                                        {group.label}
                                        {group.isScattered && (
                                            <span className="output-config-scatter-badge">scattered</span>
                                        )}
                                        {group.isCustomWorkflow && (
                                            <span className="output-config-custom-badge">workflow</span>
                                        )}
                                    </div>
                                    {group.outputs.map((output) => {
                                        const key = `${group.nodeId}/${output.name}`;
                                        const isSelected = selections[key] || false;

                                        return (
                                            <div
                                                key={key}
                                                className={`output-config-item ${isSelected ? 'selected' : ''}`}
                                                onClick={() => handleToggle(key)}
                                            >
                                                <div className="io-item-main">
                                                    <span className="io-name">{output.label}</span>
                                                    <span className="io-type">{output.type}</span>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            ))}
                        </div>
                    </>
                )}
            </Modal.Body>
            <Modal.Footer>
                <Button variant="secondary" onClick={onHide}>
                    Cancel
                </Button>
                <Button variant="primary" onClick={handleSave} disabled={upstreamData.length === 0 && existing == null}>
                    Save ({selectedCount})
                </Button>
            </Modal.Footer>
        </Modal>
    );
};

export default OutputConfigModal;
