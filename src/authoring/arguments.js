import Ajv from 'ajv';
import { tools } from './tools.js';
import { executionIssues, graphResourceIssues, issuesMessage, nodeResourceIssues } from './executionIssues.js';

const ajv = new Ajv({ ownProperties: true, jsonPointers: true, logger: false });
const validators = new Map();
const graphKinds = new Set(['tool', 'input', 'output', 'bids', 'template', 'custom']);
const editTypes = new Set([
    'put_node',
    'remove_node',
    'set_parameters',
    'put_edge',
    'remove_edge',
    'connect',
    'disconnect',
    'select_outputs',
    'set_metadata',
    'replace_graph',
    'set_execution',
]);

function argumentError(code, message, path = '') {
    const op = /^\/operations\/(\d+)(?:\/|$)/.exec(path);
    const issue = { code, message, path, severity: 'error', ...(op && { operationIndex: Number(op[1]) }) };
    return Object.assign(new Error(message), { code, status: code === 'INVALID_REQUEST' ? 400 : 422, issues: [issue] });
}

function checkFeatures(args) {
    const unsupported = (feature, path) => {
        throw argumentError('UNSUPPORTED_FEATURE', 'Unsupported workflow feature: ' + feature, path);
    };
    const node = (n, path) => {
        if (typeof n?.kind === 'string' && !graphKinds.has(n.kind)) unsupported(n.kind, path + '/kind');
        if (n?.kind === 'custom') graph(n.graph, path + '/graph');
    };
    const graph = (g, path) => {
        if (Array.isArray(g?.nodes)) g.nodes.forEach((n, i) => node(n, path + '/nodes/' + i));
    };
    graph(args?.graph, '/graph');
    if (Array.isArray(args?.operations))
        args.operations.forEach((op, index) => {
            const path = '/operations/' + index;
            if (typeof op?.op === 'string' && !editTypes.has(op.op)) unsupported(op.op, path + '/op');
            if (op?.op === 'put_node') node(op.node, path + '/node');
            if (op?.op === 'replace_graph') graph(op.graph, path + '/graph');
        });
}

// Execution settings and step resources are checked by the rules the editor
// uses, before the schema: the answer then lists every value that cannot be
// used, with what is expected in its place.
function checkSettings(args) {
    const issues = graphResourceIssues(args?.graph, '/graph');
    if (Array.isArray(args?.operations))
        args.operations.forEach((op, operationIndex) => {
            const path = '/operations/' + operationIndex;
            const found =
                op?.op === 'put_node'
                    ? nodeResourceIssues(op.node, path + '/node')
                    : op?.op === 'replace_graph'
                      ? graphResourceIssues(op.graph, path + '/graph')
                      : op?.op === 'set_execution'
                        ? executionIssues(op.execution, path + '/execution')
                        : [];
            issues.push(...found.map((issue) => ({ ...issue, operationIndex })));
        });
    if (issues.length > 0)
        throw Object.assign(new Error(issuesMessage(issues)), { code: 'INVALID_REQUEST', status: 400, issues });
}

export function validateToolArguments(name, args) {
    const tool = tools.find((item) => item.name === name);
    const invalid = (message, path) => argumentError('INVALID_REQUEST', message, path);
    if (!tool) throw invalid('Unknown niBuild tool.');
    // Values can become keys in ordinary objects throughout the legacy compiler.
    const dangerous = new Set(['__proto__', 'constructor', 'prototype']);
    const identifiers = new Set([
        'id',
        'toolId',
        'templateId',
        'nodeId',
        'port',
        'source',
        'target',
        'sourceOutput',
        'targetInput',
        'datasetId',
        'workflowId',
    ]);
    const check = (item, property, path) => {
        if (identifiers.has(property) && dangerous.has(item)) throw invalid('Reserved identifier.', path);
        if (item && typeof item === 'object') {
            for (const [key, value] of Object.entries(item)) {
                const child = path + '/' + key.replaceAll('~', '~0').replaceAll('/', '~1');
                if (dangerous.has(key)) throw invalid('Reserved object key.', child);
                check(value, key, child);
            }
        }
    };
    check(args, undefined, '');
    checkFeatures(args);
    checkSettings(args);
    if (!validators.has(name)) validators.set(name, ajv.compile(tool.inputSchema));
    const validate = validators.get(name);
    if (!validate(args)) {
        const issue = validate.errors[0];
        throw invalid('Invalid arguments at ' + (issue.dataPath || '/') + ' (' + issue.keyword + ').', issue.dataPath);
    }
}
