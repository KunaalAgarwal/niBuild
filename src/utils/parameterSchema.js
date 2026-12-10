// Keep the workflow-input schema separate from command-line bindings on the tool.
export function resolveInputSchema(type, definitions = {}, seen = []) {
    if (Array.isArray(type)) return type.map((branch) => resolveInputSchema(branch, definitions, seen));
    if (typeof type === 'string') {
        if (type.endsWith('?')) return ['null', resolveInputSchema(type.slice(0, -1), definitions, seen)];
        if (type.endsWith('[]'))
            return { type: 'array', items: resolveInputSchema(type.slice(0, -2), definitions, seen) };
        if (Object.hasOwn(definitions, type) && !seen.includes(type))
            return resolveInputSchema(definitions[type], definitions, [...seen, type]);
        return type;
    }
    if (type?.type === 'enum') return { type: 'enum', symbols: type.symbols };
    if (type?.type === 'array') return { type: 'array', items: resolveInputSchema(type.items, definitions, seen) };
    if (type?.type === 'record')
        return {
            type: 'record',
            ...(type.name ? { name: type.name } : {}),
            fields: Object.fromEntries(
                Object.entries(type.fields || {}).map(([key, def]) => [
                    key,
                    {
                        type: resolveInputSchema(def.type ?? def, definitions, seen),
                        ...(def.label ? { label: def.label } : {}),
                        ...(def.secondaryFiles ? { secondaryFiles: def.secondaryFiles } : {}),
                    },
                ]),
            ),
        };
    return 'Any';
}
export const branches = (s) => (Array.isArray(s) ? s : [s]).filter((b) => b !== 'null');
export const kind = (s) => (typeof s === 'string' ? s : s?.type);
export const takesArray = (s) => branches(s).some((b) => kind(b) === 'array');
export const numeric = (s) => ['int', 'long', 'double', 'float'].includes(kind(s));
export const schemaName = (s) =>
    s?.name || (kind(s) === 'array' ? schemaName(s.items) + ' list' : kind(s)) || 'Unknown';
export const fileKind = (s) => ['File', 'Directory'].includes(kind(s));
export const isFileBinding = (s) => fileKind(s) || (kind(s) === 'array' && fileKind(s.items));
export const equals = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export function matchBranch(schema, value) {
    const bs = branches(schema);
    return (
        bs.find((b) => {
            const k = kind(b);
            if (fileKind(b)) return value?.class === k;
            if (k === 'enum') return b.symbols.includes(value);
            if (k === 'array') return Array.isArray(value);
            if (k === 'record')
                return typeof value === 'string'
                    ? b.name === value
                    : value && Object.keys(value).some((n) => Object.hasOwn(b.fields, n));
            return typeof value === k || (numeric(b) && typeof value === 'number');
        }) || bs[0]
    );
}
export function initialValue(schema) {
    const b = branches(schema)[0],
        k = kind(b);
    if (k === 'array') return [];
    if (k === 'record')
        return Object.fromEntries(
            Object.entries(b.fields)
                .filter(([, f]) => !(Array.isArray(f.type) && f.type.includes('null')))
                .map(([key, f]) => [key, initialValue(f.type)]),
        );
    if (fileKind(b)) return { class: k, path: '' };
    if (k === 'boolean') return true;
    if (k === 'enum') return b.symbols[0];
    return '';
}
export function normalizeLiteral(schema, value, bounds) {
    if (value === undefined || value === null) return undefined;
    const b = matchBranch(schema, value),
        k = kind(b);
    if ((k === 'boolean' || k === 'string') && typeof value !== k) throw Error('Enter a ' + k + ' value.');
    if (numeric(b)) {
        if (typeof value !== 'number' && typeof value !== 'string') throw Error('Enter a finite number.');
        const n = Number(value);
        if (
            String(value).trim() === '' ||
            !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(String(value)) ||
            !Number.isFinite(n) ||
            (['int', 'long'].includes(k) && !Number.isSafeInteger(n))
        )
            throw Error(['int', 'long'].includes(k) ? 'Enter a whole number.' : 'Enter a finite number.');
        if (bounds && (n < bounds[0] || n > bounds[1]))
            throw Error(`Enter a number from ${bounds[0]} to ${bounds[1]}.`);
        return n;
    }
    if (k === 'array') {
        if (!Array.isArray(value)) throw Error('Enter each list item separately.');
        return value.map((v, i) => {
            try {
                if (v == null && !(Array.isArray(b.items) && b.items.includes('null')))
                    throw Error('Enter a value or remove this item.');
                return normalizeLiteral(b.items, v);
            } catch (e) {
                throw Error(`Item ${i + 1} · ${e.message}`);
            }
        });
    }
    if (k === 'record') {
        if (typeof value !== 'object' || Array.isArray(value)) throw Error('Enter the fields for this record.');
        for (const key of Object.keys(value))
            if (!Object.hasOwn(b.fields, key)) throw Error('Unknown field ' + key + '.');
        const out = {};
        for (const [key, f] of Object.entries(b.fields)) {
            if (value[key] == null && !(Array.isArray(f.type) && f.type.includes('null')))
                throw Error(`Supply ${key}.`);
            if (value[key] != null) {
                try {
                    out[key] = normalizeLiteral(f.type, value[key]);
                } catch (e) {
                    throw Error(`${key} · ${e.message}`);
                }
            }
        }
        return out;
    }
    if (fileKind(b) && !(value.class === k && (value.path?.trim() || value.location?.trim())))
        throw Error(`Enter the ${k.toLowerCase()} path used at run time.`);
    if (k === 'enum' && !b.symbols.includes(value)) throw Error('Choose a listed value.');
    return value;
}
