import { useEffect, useMemo } from 'react';
import ToolParamPanel from './ToolParamPanel.jsx';
import OutputConfigPanel from './OutputConfigPanel.jsx';
import { useSidebar } from '../context/SidebarContext.jsx';
import { useAuxTabsContext } from '../context/AuxTabContext.jsx';

export default function SidebarParamContent({ workspace, nodeId, onDirtyChange }) {
    const { setActiveTab } = useSidebar();
    const { auxTabs, setActiveTabKey } = useAuxTabsContext();
    const owner = auxTabs.find(
        (t) =>
            t.workspaceId === workspace?.id &&
            t.nodeId === nodeId &&
            ['param-modal', 'tool-param-modal'].includes(t.type),
    );
    useEffect(() => {
        if (owner) {
            setActiveTab('menu');
            setActiveTabKey('aux-' + owner.id);
        }
    }, [owner, setActiveTab, setActiveTabKey]);
    useEffect(() => () => onDirtyChange?.(false), [nodeId, onDirtyChange]);

    const node = useMemo(() => (workspace?.nodes || []).find((n) => n.id === nodeId), [workspace, nodeId]);
    const isOutputNode = node?.data?.isOutputNode || (node?.data?.isDummy && node?.data?.label === 'Output');

    if (owner || !nodeId || !node) return null;

    if (isOutputNode) {
        return <OutputConfigPanel key={JSON.stringify([workspace.id, nodeId])} workspace={workspace} nodeId={nodeId} />;
    }

    return (
        <ToolParamPanel
            key={JSON.stringify([workspace.id, nodeId])}
            workspace={workspace}
            nodeId={nodeId}
            onDirtyChange={onDirtyChange}
        />
    );
}
