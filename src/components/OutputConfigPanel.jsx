import { useState, useEffect, useMemo, useCallback } from 'react';
import { outputChoices, initialOutputChoices } from '../authoring/outputChoices.js';
import { useAuxTabsContext } from '../context/AuxTabContext.jsx';
import '../styles/outputConfigPanel.css';

/**
 * The outputs a node offers, under the names the authoring API and CWL
 * generation resolve (an output of a custom workflow's step is
 * "<step id>/<output>"). Empty for a node that has no outputs to export.
 */
function nodeOutputChoices(node) {
    try {
        return outputChoices(node);
    } catch {
        return [];
    }
}

export default function OutputConfigPanel({ workspace, nodeId }) {
    const { invokeSaveHandler } = useAuxTabsContext();
    const [selections, setSelections] = useState({});

    const node = useMemo(() => (workspace?.nodes || []).find((n) => n.id === nodeId), [workspace, nodeId]);
    const allNodes = useMemo(() => workspace?.nodes || [], [workspace]);
    const allEdges = useMemo(() => workspace?.edges || [], [workspace]);
    const scatteredNodeIds = useMemo(() => {
        const ids = new Set();
        for (const n of allNodes) {
            if (n.data?.scatterEnabled) ids.add(n.id);
        }
        return ids;
    }, [allNodes]);

    const existing = node?.data?.selectedOutputs;

    const isWired = useMemo(() => allEdges.some((e) => e.target === nodeId), [allEdges, nodeId]);

    const terminalNodeIds = useMemo(() => {
        const dummyIds = new Set(allNodes.filter((n) => n.data?.isDummy).map((n) => n.id));
        const hasNonDummyOutgoing = new Set();
        for (const e of allEdges) {
            if (!dummyIds.has(e.source) && !dummyIds.has(e.target)) hasNonDummyOutgoing.add(e.source);
        }
        return new Set(allNodes.filter((n) => !n.data?.isDummy && !hasNonDummyOutgoing.has(n.id)).map((n) => n.id));
    }, [allNodes, allEdges]);

    const upstreamData = useMemo(() => {
        if (!nodeId) return [];
        if (!isWired && existing == null) return [];
        return allNodes
            .filter((n) => !n.data?.isDummy)
            .map((n) => ({
                nodeId: n.id,
                label: n.data.displayLabel || n.data.label,
                isCustomWorkflow: n.data.isCustomWorkflow || false,
                isScattered: scatteredNodeIds.has(n.id),
                outputs: nodeOutputChoices(n),
            }));
    }, [nodeId, allNodes, scatteredNodeIds, existing, isWired]);

    useEffect(() => {
        if (existing != null) {
            setSelections(initialOutputChoices(upstreamData, existing));
        } else {
            const defaults = {};
            for (const group of upstreamData) {
                const isTerminal = terminalNodeIds.has(group.nodeId);
                for (const output of group.outputs) {
                    defaults[`${group.nodeId}/${output.name}`] = isTerminal;
                }
            }
            setSelections(defaults);
        }
    }, [nodeId, upstreamData, existing, terminalNodeIds]);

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
