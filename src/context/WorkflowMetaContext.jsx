import { createContext, useContext, useMemo } from 'react';

/**
 * Carries what node components need from the canvas they are on: workspaceId
 * (for scoping aux tabs, etc.). Provided once at the canvas root so any node
 * component inside can read it without prop drilling.
 */
const WorkflowMetaContext = createContext({ workspaceId: null });

export function WorkflowMetaProvider({ workspaceId, children }) {
    const value = useMemo(() => ({ workspaceId }), [workspaceId]);
    return <WorkflowMetaContext.Provider value={value}>{children}</WorkflowMetaContext.Provider>;
}

export function useWorkflowMeta() {
    return useContext(WorkflowMetaContext);
}
