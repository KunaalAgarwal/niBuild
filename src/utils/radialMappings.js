// Project the saved edges onto the canvas without rewriting legacy parallel edges.
export const groupKey = (source, target) => JSON.stringify([source, target]);
export const strandKey = (output, input) => JSON.stringify([output, input]);
export const portKey = ({ node, side, name }) => JSON.stringify([node, side, name]);
export const end = (node, side, name) => ({ node, side, name });

function names(edge, mapping, catalog) {
    return [
        catalog.get(edge.source)?.isDummy && mapping.sourceOutput === 'output' ? 'data' : mapping.sourceOutput,
        catalog.get(edge.target)?.isDummy && mapping.targetInput === 'input' ? 'data' : mapping.targetInput,
    ];
}

export function indexMappings(edges, catalog) {
    const groups = new Map(),
        connected = new Map(),
        incoming = new Map();
    for (const edge of edges) {
        const id = groupKey(edge.source, edge.target);
        if (!groups.has(id)) groups.set(id, { id, source: edge.source, target: edge.target, strands: new Map() });
        const group = groups.get(id);
        for (const mapping of edge.data?.mappings || []) {
            const [output, input] = names(edge, mapping, catalog);
            const key = strandKey(output, input);
            if (group.strands.has(key)) continue;
            const from = end(edge.source, 'outputs', output),
                to = end(edge.target, 'inputs', input);
            const strand = { group: id, key, from, to };
            group.strands.set(key, strand);
            for (const p of [from, to]) {
                if (!connected.has(p.node)) connected.set(p.node, { inputs: new Set(), outputs: new Set() });
                connected.get(p.node)[p.side].add(p.name);
            }
            const target = portKey(to);
            if (!incoming.has(target)) incoming.set(target, []);
            incoming.get(target).push(strand);
        }
    }
    return { groups, connected, incoming };
}

// Apply a disconnect, append or confirmed replacement as one workspace edit.
// Keep untouched edge objects and mapping metadata, even within the edited group.
export function editMappings(edges, catalog, remove, add) {
    const removed = new Map();
    for (const { group, key } of remove) {
        if (!removed.has(group)) removed.set(group, new Set());
        removed.get(group).add(key);
    }
    let appended = false;
    const result = edges.flatMap((edge) => {
        const group = groupKey(edge.source, edge.target),
            keys = removed.get(group);
        const before = edge.data?.mappings || [];
        let mappings = keys ? before.filter((m) => !keys.has(strandKey(...names(edge, m, catalog)))) : before;
        if (add?.group === group && !appended) {
            mappings = [...mappings, { sourceOutput: add.from.name, targetInput: add.to.name }];
            appended = true;
        }
        if (mappings === before || (mappings.length === before.length && !mappings.some((m, i) => m !== before[i])))
            return [edge];
        return mappings.length ? [{ ...edge, data: { ...edge.data, mappings } }] : [];
    });
    if (add && !appended)
        result.push({
            id: crypto.randomUUID(),
            source: add.from.node,
            target: add.to.node,
            data: { mappings: [{ sourceOutput: add.from.name, targetInput: add.to.name }] },
        });
    // Empty historical edges can share a pair with populated ones. When the
    // user removes that pair's last strand, remove its empty line as well.
    if (!removed.size) return result;
    const remaining = new Set(result.filter((e) => e.data?.mappings?.length).map((e) => groupKey(e.source, e.target)));
    return result.filter((e) => {
        const group = groupKey(e.source, e.target);
        return !removed.has(group) || remaining.has(group);
    });
}

export function acceptsMultiple(input, node, existing) {
    return (
        input?.type?.includes('[]') ||
        input?.type === 'any' ||
        node?.scatterInputs?.includes(input.name) ||
        Boolean(node?.linkMergeOverrides?.[input.name]) ||
        existing.length > 1
    );
}
