import { useCallback, useRef } from 'react';
import { MarkerType } from 'reactflow';

import { serializeNodes, deserializeNode, remapSelectedOutputs, sameSteps } from '../utils/workflowDiff.js';
import { expandPipeline, collapsePipelines, definedSteps, nodeBetweenSteps } from '../utils/pipelineGraph.js';
import { getPipelineDefinition, getDefaultPipelineOptions } from '../data/pipelineDefinitions.js';

const EDGE_ARROW = { type: MarkerType.ArrowClosed, width: 10, height: 10 };
// Width and height of a node on the canvas, in canvas units (see radialCanvas.css).
const NODE_SIZE = 104;

/**
 * Drop, drag, and "add node at viewport center" handlers for the workflow canvas.
 *
 * Two drop modes:
 *   - Standard drop — primitive tools, BIDS, output, or composite custom-node
 *     nodes. Routed via `buildNodeOverrides` → `createNodeAt`.
 *   - Workflow expansion — when the dragged item is a saved workflow-kind entry
 *     (`node/expand=true`), splats every saved node + edge onto the canvas with
 *     fresh UUIDs, remaps edges, and translates positions so the saved layout's
 *     top-left lands at the cursor.
 *
 * `addNodeAtCenter` is the same creation pipeline driven from the command
 * palette: it computes the current viewport center, then runs `buildNodeOverrides`
 * + `createNodeAt`.
 *
 * @param {object} params
 * @param {object} params.reactFlowInstance         - ReactFlow instance for screen↔flow conversion + viewport.
 * @param {object} params.reactFlowWrapper          - Ref to the wrapper div for client size.
 * @param {Array}  params.customWorkflows           - Live custom-workflows list from context.
 * @param {Function} params.setNodes                - ReactFlow nodes setter.
 * @param {Function} params.setEdges                - ReactFlow edges setter.
 * @param {() => void} params.markForSync           - flag the workspace as dirty.
 * @param {(msg: string) => void} params.showError  - toast error shown when expansion fails.
 * @param {object} params.handlers                  - Per-kind update callbacks attached to new nodes.
 * @param {(id: string) => void} params.triggerBIDSDirectoryPicker - opens BIDS picker after a BIDS drop.
 * @param {object} params.nodesRef                  - Ref the parent keeps at the canvas's current nodes.
 * @param {object} params.edgesRef                  - Ref the parent keeps at the canvas's current edges.
 * @returns {{ onDragOver, onDrop, addNodeAtCenter, expandPipelineNode, collapsePipeline }}
 */
export function useCanvasDrop({
    reactFlowInstance,
    reactFlowWrapper,
    customWorkflows,
    setNodes,
    setEdges,
    markForSync,
    showError,
    handlers,
    triggerBIDSDirectoryPicker,
    nodesRef,
    edgesRef,
}) {
    const onDragOver = useCallback((event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
    }, []);

    // Shared node creation helper — used by both onDrop and addNodeAtCenter
    const createNodeAt = useCallback(
        (position, name, dataOverrides, afterAdd) => {
            const newNodeId = crypto.randomUUID();
            const newNode = {
                id: newNodeId,
                type: 'default',
                position,
                data: {
                    label: name,
                    isDummy: false,
                    parameters: '',
                    dockerVersion: 'latest',
                    linkMergeOverrides: {},
                    whenExpression: '',
                    expressions: {},
                    notes: '',
                    ...dataOverrides(newNodeId),
                },
            };
            setNodes((prevNodes) => [...prevNodes, newNode]);
            markForSync();
            if (afterAdd) afterAdd(newNodeId);
        },
        // Reason: setNodes from useNodesState is stable; ESLint can't see that.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [markForSync],
    );

    const buildNodeOverrides = useCallback(
        (
            name,
            { isDummy, isBIDS, isOutputNode, isStandardTemplate, standardTemplateId, customWorkflowId, pipelineId },
        ) => {
            if (pipelineId) {
                const def = getPipelineDefinition(pipelineId);
                if (!def) return null;
                return {
                    overrides: (id) => ({
                        label: def.name,
                        isPipeline: true,
                        pipelineId,
                        pipelineOptions: getDefaultPipelineOptions(def),
                        onExpand: () => handlers.handlePipelineExpand?.(id),
                        onOpenOptions: () => handlers.handlePipelineOpenOptions?.(id),
                    }),
                };
            }
            if (isBIDS) {
                return {
                    overrides: (id) => ({
                        isDummy: true,
                        isBIDS: true,
                        bidsStructure: null,
                        bidsSelections: null,
                        onSaveIO: (data) => handlers.handleIONodeUpdate(id, data),
                        onUpdateBIDS: (updates) => handlers.handleBIDSNodeUpdate(id, updates),
                    }),
                    afterAdd: (id) => triggerBIDSDirectoryPicker(id),
                };
            }
            if (isStandardTemplate) {
                // Standard-template I/O nodes carry only the id of their
                // registry entry — the menu offers one node per template.
                // Everything else (label, filename, citation) is looked up
                // from the registry by that id wherever it is needed.
                return {
                    overrides: (id) => ({
                        isDummy: true,
                        isStandardTemplate: true,
                        templateId: standardTemplateId,
                        onSaveIO: (data) => handlers.handleIONodeUpdate(id, data),
                    }),
                };
            }
            if (customWorkflowId) {
                const savedWorkflow = customWorkflows.find((w) => w.id === customWorkflowId);
                if (!savedWorkflow) return null;
                return {
                    overrides: (id) => ({
                        label: savedWorkflow.name,
                        isCustomWorkflow: true,
                        customWorkflowId: savedWorkflow.id,
                        internalNodes: structuredClone(savedWorkflow.nodes),
                        internalEdges: structuredClone(savedWorkflow.edges),
                        boundaryNodes: { ...savedWorkflow.boundaryNodes },
                        hasValidationWarnings: savedWorkflow.hasValidationWarnings,
                        parameters: {},
                        onUpdateInternalBIDS: (updates) => handlers.handleInternalBIDSUpdate(id, updates),
                    }),
                };
            }
            return {
                overrides: (id) => ({
                    isDummy,
                    isOutputNode: isOutputNode || undefined,
                    selectedOutputs: isOutputNode ? null : undefined,
                    onSaveIO: isDummy ? (data) => handlers.handleIONodeUpdate(id, data) : null,
                    onSaveOutputConfig: isOutputNode ? (data) => handlers.handleOutputNodeUpdate(id, data) : null,
                }),
            };
        },
        // Reason: handlers + triggerBIDSDirectoryPicker are passed in by the parent and re-created each render; the closures they wrap use stable setNodes/markForSync internally. Re-running this useCallback when handlers churn would cascade into recreating onDrop on every render.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [customWorkflows],
    );

    // Expand: a collapsed pipeline node becomes one node per step, with the
    // connections between them; its own connections move to the steps they
    // belong to. Collapse is the reverse and brings the pipeline node back
    // under its own id. See utils/pipelineGraph.js.
    //
    // Both read the canvas through `nodesRef` / `edgesRef` and replace nodes
    // and edges in one go, which makes each one undo step. Collapse is handed
    // to every step node through context, so both keep one identity and read
    // the parent's handlers when they run.
    const handlersRef = useRef(handlers);
    handlersRef.current = handlers;

    const expandPipelineNode = useCallback(
        (pipelineNodeId) => {
            const nodes = nodesRef.current;
            const index = nodes.findIndex((n) => n.id === pipelineNodeId);
            const pipelineNode = nodes[index];
            if (!pipelineNode?.data?.isPipeline) {
                showError('Pipeline node not found for expansion.');
                return;
            }
            if (!getPipelineDefinition(pipelineNode.data.pipelineId)) {
                showError(`Pipeline definition "${pipelineNode.data.pipelineId}" not registered.`);
                return;
            }
            const expanded = expandPipeline(serializeNodes([pipelineNode])[0], edgesRef.current, {
                after: nodes[index - 1]?.id ?? null,
            });
            if (!expanded) {
                showError('No active nodes to expand with the current options.');
                return;
            }

            const steps = expanded.nodes.map(deserializeNode);
            const innerEdges = expanded.innerEdges.map((edge) => ({
                ...edge,
                animated: true,
                markerEnd: EDGE_ARROW,
                style: { strokeWidth: 2 },
            }));
            setNodes(nodes.filter((n) => n.id !== pipelineNodeId).concat(steps));
            setEdges([...expanded.edges, ...innerEdges]);
            markForSync();
        },
        [nodesRef, edgesRef, setNodes, setEdges, markForSync, showError],
    );

    // `instanceId` is the id of the pipeline node the steps came from
    // (`data.pipelineMember.instanceId` on each of them).
    const collapsePipeline = useCallback(
        (instanceId) => {
            const nodes = nodesRef.current;
            const edges = edgesRef.current;

            // Collapsed, a node wired between two steps would both feed the
            // pipeline node and be fed by it, and a workflow cannot hold a loop.
            const between = nodeBetweenSteps(nodes, edges, instanceId);
            if (between) {
                const data = nodes.find((n) => n.id === between)?.data;
                showError(
                    `Cannot collapse: "${data?.displayLabel || data?.label || between}" is connected between two steps of this pipeline. Remove one of those connections first.`,
                );
                return;
            }

            const collapsed = collapsePipelines(serializeNodes(nodes), edges, { only: instanceId });
            const saved = collapsed.nodes.find((n) => n.id === instanceId);
            if (!saved?.isPipeline || saved.pipelineMember) {
                showError('Pipeline steps not found for collapse.');
                return;
            }
            // The steps are only kept on the node once they differ from the
            // pipeline's own definition.
            const edited = !sameSteps(definedSteps(saved), saved.pipelineGraph);
            const base = deserializeNode(edited ? saved : { ...saved, pipelineGraph: null });
            const { handlePipelineExpand, handlePipelineOpenOptions } = handlersRef.current;
            const pipelineNode = {
                ...base,
                data: {
                    ...base.data,
                    onExpand: () => handlePipelineExpand?.(instanceId),
                    onOpenOptions: () => handlePipelineOpenOptions?.(instanceId),
                },
            };

            const canvasNodes = new Map(nodes.map((n) => [n.id, n]));
            setNodes(collapsed.nodes.map((n) => (n.id === instanceId ? pipelineNode : canvasNodes.get(n.id))));
            setEdges(collapsed.edges);
            markForSync();

            // The node returns where the steps began, which can be far from
            // the step that was clicked: pan to it when it is out of view.
            const wrapper = reactFlowWrapper.current;
            if (reactFlowInstance && wrapper) {
                const { x, y, zoom } = reactFlowInstance.getViewport();
                const left = pipelineNode.position.x * zoom + x;
                const top = pipelineNode.position.y * zoom + y;
                const inView =
                    left >= 0 &&
                    top >= 0 &&
                    left + NODE_SIZE * zoom <= wrapper.clientWidth &&
                    top + NODE_SIZE * zoom <= wrapper.clientHeight;
                if (!inView) {
                    reactFlowInstance.setCenter(
                        pipelineNode.position.x + NODE_SIZE / 2,
                        pipelineNode.position.y + NODE_SIZE / 2,
                        { zoom, duration: 300 },
                    );
                }
            }
        },
        [reactFlowInstance, reactFlowWrapper, nodesRef, edgesRef, setNodes, setEdges, markForSync, showError],
    );

    // Workflow expansion drop: takes a saved workflow (kind='workflow') and
    // splats every saved node + edge onto the canvas with fresh UUIDs. Edges
    // are remapped to the new IDs, callbacks reattached per node-kind (the
    // same set the existing rehydration loop on workspace load attaches), and
    // positions are translated so the saved layout's top-left lands at the
    // drop point.
    //
    // The composite-node drop path (custom-node-kind, via
    // `node/customWorkflowId`) is left untouched and still flows through
    // `buildNodeOverrides` above.
    const expandSavedWorkflow = useCallback(
        (savedWorkflowId, dropPosition) => {
            const saved = customWorkflows.find((w) => w.id === savedWorkflowId);
            if (!saved) {
                showError('Workflow to expand was not found.');
                return;
            }
            // Defense-in-depth: the drag protocol in workflowMenu only sets
            // node/expand=true for kind='workflow' entries, but a programmatic
            // drop (paste, command palette) could route a
            // custom-node id here. Splatting a custom-node's internals would
            // contradict its "single composite node" semantics.
            if ((saved.kind || 'custom-node') !== 'workflow') {
                showError('Cannot expand: this entry is a custom node, not a workflow.');
                return;
            }
            const savedNodes = saved.nodes || [];
            if (savedNodes.length === 0) return;

            const minX = Math.min(...savedNodes.map((n) => n.position?.x ?? 0));
            const minY = Math.min(...savedNodes.map((n) => n.position?.y ?? 0));
            const offset = { x: dropPosition.x - minX, y: dropPosition.y - minY };

            const idMap = new Map(savedNodes.map((n) => [n.id, crypto.randomUUID()]));

            const newNodes = savedNodes.map((savedNode) => {
                const newId = idMap.get(savedNode.id);
                const base = deserializeNode(savedNode);
                const d = base.data;
                const data = {
                    ...d,
                    // A step of an expanded pipeline arrives as a plain step:
                    // its new id is not one its pipeline could collapse to.
                    pipelineMember: null,
                    // An Output node's selection names nodes by their saved ids.
                    selectedOutputs: remapSelectedOutputs(d.selectedOutputs, idMap),
                    ...(d.isBIDS ? { onUpdateBIDS: (updates) => handlers.handleBIDSNodeUpdate(newId, updates) } : {}),
                    onSaveIO: d.isDummy ? (data2) => handlers.handleIONodeUpdate(newId, data2) : null,
                    onSaveOutputConfig:
                        d.isOutputNode || (d.isDummy && d.label === 'Output')
                            ? (data2) => handlers.handleOutputNodeUpdate(newId, data2)
                            : null,
                };
                return {
                    id: newId,
                    type: base.type,
                    position: {
                        x: (base.position?.x ?? 0) + offset.x,
                        y: (base.position?.y ?? 0) + offset.y,
                    },
                    data,
                };
            });

            const newEdges = (saved.edges || [])
                .map((e, idx) => {
                    const newSource = idMap.get(e.source);
                    const newTarget = idMap.get(e.target);
                    if (!newSource || !newTarget) return null;
                    return {
                        id: e.id ? `${e.id}-exp-${idx}` : `${newSource}-${newTarget}-${idx}`,
                        source: newSource,
                        target: newTarget,
                        data: { mappings: e.data?.mappings || [] },
                        animated: true,
                        markerEnd: EDGE_ARROW,
                        style: { strokeWidth: 2 },
                    };
                })
                .filter(Boolean);

            setNodes((prev) => [...prev, ...newNodes]);
            setEdges((prev) => [...prev, ...newEdges]);
            markForSync();
        },
        // Reason: handlers are read at fire time (per-node closures get latest at expansion time); including the parent-supplied handlers prop would recreate this on every render and cascade into onDrop recreation.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [customWorkflows, setNodes, setEdges, markForSync, showError],
    );

    // On drop, create a new node — or, for workflow-kind drags, expand the
    // saved workflow's nodes+edges in place.
    const onDrop = useCallback(
        (event) => {
            event.preventDefault();
            if (!reactFlowInstance) return;

            const flowPosition = reactFlowInstance.screenToFlowPosition({
                x: event.clientX,
                y: event.clientY,
            });

            const savedWorkflowId = event.dataTransfer.getData('node/savedWorkflowId');
            const shouldExpand = event.dataTransfer.getData('node/expand') === 'true';
            if (shouldExpand && savedWorkflowId) {
                expandSavedWorkflow(savedWorkflowId, flowPosition);
                return;
            }

            const name = event.dataTransfer.getData('node/name');
            if (!name) return;
            const isDummy = event.dataTransfer.getData('node/isDummy') === 'true';
            const isBIDS = event.dataTransfer.getData('node/isBIDS') === 'true';
            const isOutputNode = event.dataTransfer.getData('node/isOutputNode') === 'true';
            const isStandardTemplate = event.dataTransfer.getData('node/isStandardTemplate') === 'true';
            const standardTemplateId = event.dataTransfer.getData('node/standardTemplateId') || null;
            const customWorkflowId = event.dataTransfer.getData('node/customWorkflowId');
            const pipelineId = event.dataTransfer.getData('node/pipelineId');

            const result = buildNodeOverrides(name, {
                isDummy,
                isBIDS,
                isOutputNode,
                isStandardTemplate,
                standardTemplateId,
                customWorkflowId,
                pipelineId,
            });
            if (!result) return;
            createNodeAt(flowPosition, name, result.overrides, result.afterAdd);
        },
        [reactFlowInstance, expandSavedWorkflow, buildNodeOverrides, createNodeAt],
    );

    const addNodeAtCenter = useCallback(
        (name, opts = {}) => {
            if (!reactFlowInstance) return;
            const { x, y, zoom } = reactFlowInstance.getViewport();
            const wrapper = reactFlowWrapper.current;
            if (!wrapper) return;
            const cx = (-x + wrapper.clientWidth / 2) / zoom;
            const cy = (-y + wrapper.clientHeight / 2) / zoom;

            const result = buildNodeOverrides(name, opts);
            if (!result) return;
            createNodeAt({ x: cx, y: cy }, name, result.overrides, result.afterAdd);
        },
        [reactFlowInstance, reactFlowWrapper, createNodeAt, buildNodeOverrides],
    );

    return { onDragOver, onDrop, addNodeAtCenter, expandPipelineNode, collapsePipeline };
}
