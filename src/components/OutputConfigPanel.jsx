import { useState, useEffect, useMemo, useCallback } from 'react';
import { getToolConfigSync } from '../utils/toolRegistry.js';
import { useAuxTabsContext } from '../context/AuxTabContext.jsx';
import '../styles/outputConfigPanel.css';

function discoverUpstreamNodes(outputNodeId, allNodes, allEdges) {
    const nodeMap = new Map(allNodes.map((n) => [n.id, n]));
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
            if (!sourceNode.data?.isDummy) upstreamNodes.push(sourceNode);
            queue.push(sourceId);
        }
    }
    return upstreamNodes;
}

function getNodeOutputs(nodeData) {
    if (nodeData.isCustomWorkflow && nodeData.internalNodes) {
        const { internalNodes = [], internalEdges = [] } = nodeData;
        const nonDummyNodes = internalNodes.filter((n) => !n.isDummy);
        const consumedOutputs = new Set();
        for (const edge of internalEdges) {
            const srcNode = internalNodes.find((n) => n.id === edge.source);
            const tgtNode = internalNodes.find((n) => n.id === edge.target);
            if (srcNode && tgtNode && !srcNode.isDummy && !tgtNode.isDummy) {
                for (const m of edge.data?.mappings || []) {
                    consumedOutputs.add(`${edge.source}/${m.sourceOutput}`);
                }
            }
        }
        const outputs = [];
        nonDummyNodes.forEach((node) => {
            const tool = getToolConfigSync(node.label);
            if (!tool) return;
            Object.entries(tool.outputs).forEach(([name, def]) => {
                const namespacedName = `${node.id}/${name}`;
                if (consumedOutputs.has(namespacedName)) return;
                outputs.push({ name, type: def.type || 'File', label: def.label || name, group: node.label });
            });
        });
        return outputs;
    }
    const tool = getToolConfigSync(nodeData.label);
    if (!tool) return [{ name: 'output', type: 'File', label: 'Output' }];
    return Object.entries(tool.outputs).map(([name, def]) => ({
        name,
        type: def.type || 'File',
        label: def.label || name,
    }));
}

export default function OutputConfigPanel({ workspace, nodeId }) {
    const { invokeSaveHandler } = useAuxTabsContext();
    const [selections, setSelections] = useState({});

    const node = useMemo(
        () => (workspace?.nodes || []).find((n) => n.id === nodeId),
        [workspace, nodeId],
    );
    const allNodes = useMemo(() => workspace?.nodes || [], [workspace]);
    const allEdges = useMemo(() => workspace?.edges || [], [workspace]);
    const scatteredNodeIds = useMemo(() => {
        const ids = new Set();
        for (const n of allNodes) {
            if (n.data?.scatterEnabled) ids.add(n.id);
        }
        return ids;
    }, [allNodes]);

    const upstreamData = useMemo(() => {
        if (!nodeId) return [];
        const upstreamNodes = discoverUpstreamNodes(nodeId, allNodes, allEdges);
        return upstreamNodes.map((n) => ({
            nodeId: n.id,
            label: n.data.displayLabel || n.data.label,
            isCustomWorkflow: n.data.isCustomWorkflow || false,
            isScattered: scatteredNodeIds.has(n.id),
            outputs: getNodeOutputs(n.data),
        }));
    }, [nodeId, allNodes, allEdges, scatteredNodeIds]);

    useEffect(() => {
        const existing = node?.data?.selectedOutputs;
        const next = {};
        for (const group of upstreamData) {
            for (const output of group.outputs) {
                const key = `${group.nodeId}/${output.name}`;
                next[key] = existing ? existing[key] !== false : true;
            }
        }
        setSelections(next);
    }, [nodeId, upstreamData, node?.data?.selectedOutputs]);

    const persist = useCallback(
        (next) => {
            setSelections(next);
            invokeSaveHandler('output-config', nodeId, { selectedOutputs: next });
        },
        [invokeSaveHandler, nodeId],
    );

    const handleToggle = (key) => persist({ ...selections, [key]: !selections[key] });
    const handleSelectAll = () => {
        const all = {};
        for (const key of Object.keys(selections)) all[key] = true;
        persist(all);
    };
    const handleSelectNone = () => {
        const none = {};
        for (const key of Object.keys(selections)) none[key] = false;
        persist(none);
    };

    const selectedCount = Object.values(selections).filter(Boolean).length;
    const totalCount = Object.keys(selections).length;

    if (!node) return null;

    return (
        <div className="output-config-panel">
            <div className="output-config-panel-header">Configure Workflow Outputs</div>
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
                            <button type="button" className="output-config-action-btn" onClick={handleSelectAll}>
                                Select All
                            </button>
                            <button type="button" className="output-config-action-btn" onClick={handleSelectNone}>
                                Select None
                            </button>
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
        </div>
    );
}
