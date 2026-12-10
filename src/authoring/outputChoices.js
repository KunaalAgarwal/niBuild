import { getPipelineDefinition } from '../data/pipelineDefinitions.js';
import { fromCanvasGraph } from './graph.js';
import { nodePorts } from './ports.js';

// The output editor and agent-facing discovery must identify a port by the same scoped name.
export function outputChoices(canvasNode) {
    const graph = fromCanvasGraph({ nodes: [canvasNode], edges: [] });
    const node = graph.nodes[0];
    if (node.kind === 'pipeline_gap' || (node.kind === 'pipeline' && !getPipelineDefinition(node.pipelineId)))
        return [];
    return nodePorts(graph, node).outputs.map((p) => ({
        name: p.port,
        type: p.type,
        label: node.kind === 'custom' ? p.port + ' · ' + p.label : p.label,
    }));
}

export function initialOutputChoices(groups, existing) {
    return Object.fromEntries(
        groups.flatMap(({ nodeId, outputs }) =>
            outputs.map(({ name }) => {
                const key = nodeId + '/' + name;
                return [key, existing == null || existing[key] === true];
            }),
        ),
    );
}
