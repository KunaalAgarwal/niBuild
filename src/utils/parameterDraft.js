import { parse } from 'acorn';
import { getToolConfigSync } from './toolRegistry.js';
import { getPipelineDefinition } from '../data/pipelineDefinitions.js';
import { equals, normalizeLiteral } from './parameterSchema.js';

export function toolFor(data) {
    if (!data.isPipeline) return getToolConfigSync(data.label);
    const p = getPipelineDefinition(data.pipelineId);
    if (!p) return null;
    return {
        id: p.id,
        fullName: p.name,
        schemaLoaded: true,
        requiredInputs: {},
        optionalInputs: Object.fromEntries(
            Object.entries(p.options).map(([key, s]) => [
                key,
                {
                    ...s,
                    schema:
                        s.type === 'enum'
                            ? { type: 'enum', symbols: s.symbols }
                            : s.type === 'string[]'
                              ? { type: 'array', items: 'string' }
                              : s.type,
                    options: s.symbols,
                    hasDefault: true,
                    defaultValue: s.default,
                    description: s.description,
                },
            ]),
        ),
    };
}
export function parameterValues(data) {
    const p = data.isPipeline ? data.pipelineOptions : data.parameters;
    if (typeof p === 'string') {
        try {
            return JSON.parse(p) || {};
        } catch {
            return {};
        }
    }
    return p || {};
}
export function readSetting(data, kind, key) {
    if (kind === 'value') return parameterValues(data)[key] ?? undefined;
    if (kind === 'expr') return data.expressions?.[key];
    if (kind === 'scatter') return (data.scatterInputs || []).includes(key);
    if (kind === 'merge') return data.linkMergeOverrides?.[key] || 'merge_flattened';
    if (kind === 'when') return data.whenExpression || '';
    if (kind === 'docker') return data.dockerVersion || 'latest';
    if (kind === 'order') return data.operationOrder || [];
    if (kind === 'method') return data.scatterMethod || 'dotproduct';
}
export const editKey = (id, kind, key = '') => JSON.stringify([id, kind, key]);
export function expressionCode(raw) {
    const v = String(raw ?? '').trim();
    if (!v) throw Error('Enter an expression or choose Use literal.');
    return v.startsWith('$(') || v.startsWith('${') ? v : '$(' + v + ')';
}
function checkCode(raw, defs) {
    const code = expressionCode(raw);
    const block = code.startsWith('${');
    if (!code.endsWith(block ? '}' : ')')) throw Error('Complete the expression before saving.');
    let ast;
    try {
        ast = parse(block ? 'function expression(){' + code.slice(2, -1) + '\n}' : '(' + code.slice(2, -1) + '\n)', {
            ecmaVersion: 2020,
        });
    } catch {
        throw Error('Check the JavaScript syntax before saving.');
    }
    function visit(x) {
        if (!x || typeof x !== 'object') return;
        if (x.type === 'MemberExpression' && x.object?.name === 'inputs') {
            const key = x.computed ? x.property.value : x.property.name;
            if (key !== undefined && !Object.hasOwn(defs, key)) throw Error(`This step has no input named ${key}.`);
        }
        if (x.type === 'MemberExpression' && ['steps', 'outputs'].includes(x.object?.name))
            throw Error('Wire an upstream result to an input on this step.');
        Object.values(x).forEach(visit);
    }
    visit(ast);
    return code;
}
export function conditionCode(c, defs) {
    if (typeof c === 'string') return c ? checkCode(c, defs) : '';
    if (!c?.key || !Object.hasOwn(defs, c.key)) throw Error('Choose the input to test.');
    let operand = c.operand;
    if (c.type === 'null') operand = 'null';
    else if (c.type === 'string') operand = JSON.stringify(operand ?? '');
    else if (c.type === 'number') {
        if (!String(operand ?? '').trim() || !Number.isFinite(Number(operand)))
            throw Error('Enter a numeric comparison value.');
        operand = String(Number(operand));
    } else if (!['true', 'false'].includes(operand)) throw Error('Choose true or false.');
    const ref = /^[A-Za-z_$][\w$]*$/.test(c.key) ? 'inputs.' + c.key : 'inputs[' + JSON.stringify(c.key) + ']';
    return checkCode('$(' + ref + ' ' + c.op + ' ' + operand + ')', defs);
}
export function normalizeEdit(edit, data) {
    const tool = toolFor(data),
        defs = { ...tool?.requiredInputs, ...tool?.optionalInputs },
        def = defs[edit.key];
    switch (edit.kind) {
        case 'value':
            return normalizeLiteral(def?.schema || def?.type, edit.value, def?.bounds);
        case 'expr':
            return edit.value === undefined ? undefined : checkCode(edit.value, defs);
        case 'when':
            return conditionCode(edit.value, defs);
        case 'docker':
            return edit.value.trim() || 'latest';
        default:
            return edit.value;
    }
}
export function setEdit(previous, data, id, kind, key, value) {
    const path = editKey(id, kind, key),
        old = previous[path];
    const base = old ? old.base : readSetting(data, kind, key);
    const next = { ...previous },
        edit = { id, kind, key, base, value };
    let equal = equals(base, value);
    // Keep partial numeric text intact while editing, even when it parses to the baseline.
    if (!equal && (kind !== 'value' || (typeof base === 'number' && String(base) === String(value)))) {
        try {
            equal = equals(normalizeEdit(edit, data), base);
        } catch {
            /* unfinished draft */
        }
    }
    if (equal) delete next[path];
    else next[path] = edit;
    return next;
}
export function applyParameterEdits(node, edits, { inheritedScatter } = {}) {
    const root = node.data,
        steps = new Map(
            (root.isCustomWorkflow ? root.internalNodes : [{ ...root, id: node.id }]).map((n) => [n.id, { ...n }]),
        );
    for (const edit of Object.values(edits)) {
        const { id, kind, key, base } = edit,
            data = steps.get(id);
        try {
            if (!data) throw Error('This step no longer exists.');
            const value = normalizeEdit(edit, data),
                original = readSetting(data, kind, key);
            if (!equals(base, original) && !equals(value, original))
                throw Error('This setting changed elsewhere. Reset this draft field and review the current value.');
            const assign = (field, prior) => {
                const next = { ...prior };
                if (value === undefined) delete next[key];
                else next[key] = value;
                data[field] = next;
            };
            if (kind === 'value') {
                assign(data.isPipeline ? 'pipelineOptions' : 'parameters', parameterValues(data));
                // An option decides which steps a pipeline has, so the steps
                // edited while it was expanded, and where they were placed,
                // no longer apply (see utils/pipelineGraph.js).
                if (data.isPipeline && data.pipelineGraph) data.pipelineGraph = null;
                if (data.isPipeline && data.pipelineLayout) data.pipelineLayout = null;
            } else if (kind === 'expr') assign('expressions', data.expressions);
            else if (kind === 'merge') assign('linkMergeOverrides', data.linkMergeOverrides);
            else if (kind === 'scatter') {
                const s = new Set(data.scatterInputs);
                if (inheritedScatter) for (const name of inheritedScatter) s.delete(name);
                if (value) s.add(key);
                else s.delete(key);
                data.scatterInputs = [...s];
            } else
                data[
                    {
                        when: 'whenExpression',
                        docker: 'dockerVersion',
                        order: 'operationOrder',
                        method: 'scatterMethod',
                    }[kind]
                ] = value;
        } catch (e) {
            e.edit = edit;
            throw e;
        }
    }
    if (root.isCustomWorkflow) return { ...root, internalNodes: root.internalNodes.map((n) => steps.get(n.id)) };
    const result = steps.get(node.id);
    delete result.id;
    return { ...root, ...result };
}
