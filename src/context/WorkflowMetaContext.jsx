import { createContext, useContext, useMemo } from 'react';

/**
 * Carries what node components need from the canvas they are on: workspaceId
 * (for scoping aux tabs, etc.) and `collapsePipeline(instanceId)`, which puts
 * an expanded pipeline back as one node. Provided once at the canvas root so
 * any node component inside can read it without prop drilling. Canvas actions
 * travel here and not in node data, which has to stay copyable.
 */
const WorkflowMetaContext = createContext({ workspaceId: null, collapsePipeline: null });

export function WorkflowMetaProvider({ workspaceId, collapsePipeline, children }) {
    const value = useMemo(() => ({ workspaceId, collapsePipeline }), [workspaceId, collapsePipeline]);
    return <WorkflowMetaContext.Provider value={value}>{children}</WorkflowMetaContext.Provider>;
}

export function useWorkflowMeta() {
    return useContext(WorkflowMetaContext);
}
