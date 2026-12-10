// Used by both the browser and relay. Each advertised schema resolves its own references.
import contract from './contracts.json' with { type: 'json' };

function standalone(schema) {
    const $defs = {};
    const visit = (item) => {
        if (!item || typeof item !== 'object') return;
        if (item.$ref) {
            const name = item.$ref.split('/').pop();
            if (!Object.hasOwn($defs, name)) {
                $defs[name] = contract.schemas[name];
                visit($defs[name]);
            }
        }
        Object.values(item).forEach(visit);
    };
    visit(schema);
    return Object.keys($defs).length ? { ...schema, $defs } : schema;
}

export const tools = contract.operations.map(({ name, description, inputSchema, result }) => ({
    name,
    description,
    inputSchema: standalone(inputSchema),
    outputSchema: standalone({
        type: 'object',
        anyOf: [{ $ref: '#/$defs/' + result }, { $ref: '#/$defs/ErrorResponse' }],
    }),
}));
