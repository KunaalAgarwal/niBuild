// What a request gets back when the execution settings or step resources it
// carries cannot be used. Nothing is left out quietly: every problem is an
// issue with a JSON Pointer `path` into the request's arguments and a message
// that says what is expected there. Used where arguments are checked
// (arguments.js) and where edits are applied (edits.js), so it has to load
// without the catalog.
import { EXECUTION_FIELDS, RESOURCE_FIELDS, executionProblems, resourceProblems } from '../utils/executionSettings.js';

const issue = (code, path, message, where) => ({ severity: 'error', code, path, message, ...where });

/** The kinds of single value that the contract takes as a number. The others are texts. */
const NUMBERS = new Set(['cores', 'memoryGB']);

/**
 * The editor's rules read a number that was typed as text, and a name that
 * was typed as digits. A request has to send each value in the type that the
 * contract gives it, so those are problems here, added where the rules found none.
 */
function withTypes(problems, raw, fields) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return problems;
    const found = new Set(problems.map((problem) => problem.path));
    for (const { key, kind } of fields) {
        const path = '/' + key;
        if (!Object.hasOwn(raw, key) || found.has(path)) continue;
        const number = NUMBERS.has(kind);
        if (typeof raw[key] !== (number ? 'number' : 'string')) {
            problems.push({ path, message: number ? 'A number, not a text.' : 'A text.' });
        }
    }
    return problems;
}

/** Issues for a workflow's `execution` object, which the request holds at `path`. */
export function executionIssues(execution, path) {
    return withTypes(executionProblems(execution), execution, EXECUTION_FIELDS).map((problem) =>
        issue('INVALID_EXECUTION_SETTING', path + problem.path, problem.message),
    );
}

/**
 * Issues for the `resources` of the node at `path`: a tool node's own, or
 * those of the tool nodes in a custom node's graph. `scope` holds the ids of
 * the custom nodes around it.
 */
export function nodeResourceIssues(node, path, scope = []) {
    if (!node || typeof node !== 'object') return [];
    if (node.kind === 'custom') return graphResourceIssues(node.graph, path + '/graph', [...scope, node.id]);
    if (node.kind !== 'tool' || node.resources === undefined) return [];
    const where = typeof node.id === 'string' ? { nodeId: node.id } : {};
    if (where.nodeId && scope.length > 0 && scope.every((id) => typeof id === 'string')) {
        where.nodePath = [...scope, node.id].join('/');
    }
    return withTypes(resourceProblems(node.resources), node.resources, RESOURCE_FIELDS).map((problem) =>
        issue('INVALID_RESOURCES', path + '/resources' + problem.path, problem.message, where),
    );
}

/** Issues for the `resources` of every tool node in the graph at `path`. */
export function graphResourceIssues(graph, path, scope = []) {
    if (!Array.isArray(graph?.nodes)) return [];
    return graph.nodes.flatMap((node, index) => nodeResourceIssues(node, `${path}/nodes/${index}`, scope));
}

/** The sentence for the error that carries `issues`. */
export function issuesMessage(issues) {
    const [first] = issues;
    const more = issues.length > 1 ? ` (and ${issues.length - 1} more)` : '';
    return `Cannot be used at ${first.path}: ${first.message}${more}`;
}
