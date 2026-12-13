import { dockerTagFor, getLibraryFromDockerImage } from './cwlConstants.js';

export function buildWorkflowSummary(expandedGraph, getToolConfigSync) {
    const realNodes = expandedGraph.nodes.filter((n) => !n.data?.isDummy);
    const nodeById = new Map(expandedGraph.nodes.map((n) => [n.id, n]));

    const lines = [
        'The following is a human-readable summary of the generated workflow. It lists all tools employed by the workflow, their parameters, and the edges connecting them.',
        'Data provenance and additional workflow metadata can be found in `ro-crate-metadata.json`.',
        '',
        '### Nodes:',
    ];

    for (const node of realNodes) {
        const { label, displayLabel, parameters, dockerVersion } = node.data;
        const tool = getToolConfigSync(label);
        const name = displayLabel || label;
        const fullName = tool?.fullName;
        const header = fullName && fullName !== name ? `- ${name} (${fullName})` : `- ${name}`;
        lines.push(header);

        const dockerImage = tool?.dockerImage;
        if (dockerImage) {
            const library = getLibraryFromDockerImage(dockerImage);
            if (library) lines.push(`  - **Library:** ${library}`);
            lines.push(`  - **Docker Image:** \`${dockerImage}:${dockerTagFor(dockerVersion, tool)}\``);
        }

        if (parameters && typeof parameters === 'object' && Object.keys(parameters).length > 0) {
            lines.push('  - **Parameters:**');
            for (const [key, value] of Object.entries(parameters)) {
                if (value === '' || value === null || value === undefined) continue;
                lines.push(`    - \`${key}\`: ${value}`);
            }
        }
    }

    lines.push('');
    lines.push('### Edges');

    for (const edge of expandedGraph.edges) {
        const sourceNode = nodeById.get(edge.source);
        const targetNode = nodeById.get(edge.target);
        if (!sourceNode || !targetNode) continue;

        const srcLabel = sourceNode.data.displayLabel || sourceNode.data.label;
        const tgtLabel = targetNode.data.displayLabel || targetNode.data.label;

        const mappings = edge.data?.mappings || [];
        for (const { sourceOutput, targetInput } of mappings) {
            lines.push(`- ${srcLabel}.\`${sourceOutput}\` → ${tgtLabel}.\`${targetInput}\``);
        }
    }

    return lines.join('\n') + '\n';
}
