import { STANDARD_TEMPLATES } from '../data/standardTemplates.js';
import { PIPELINE_DEFINITIONS } from '../data/pipelineDefinitions.js';
import { TOOL_ANNOTATIONS } from '../utils/toolAnnotations.js';
import { getToolDefinition, getToolDefinitionSync } from '../utils/cwlParser.js';
import { getToolConfigSync, invalidateMergeCache } from '../utils/toolRegistry.js';
import { CATALOG_VERSION } from './version.js';
import { failure, pick } from './graph.js';

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const summary = (id, t) => ({ toolId: id, name: t.fullName || id, package: t.cwlPath.split('/').at(-2) });
const pipelineSummary = (p) => ({ pipelineId: p.id, ...pick(p, ['name', 'description', 'version']) });
export function knownTool(id) {
    return Object.hasOwn(TOOL_ANNOTATIONS, id) ? getToolConfigSync(id) : null;
}
function inputs(tool) {
    return Object.fromEntries(
        Object.entries({ ...tool.requiredInputs, ...tool.optionalInputs }).map(([k, d]) => [
            k,
            {
                type: d.schema ?? d.type,
                required: Object.hasOwn(tool.requiredInputs, k),
                ...pick(d, ['bounds', 'options', 'description', 'secondaryFiles']),
                ...(d.hasDefault ? { default: d.defaultValue } : {}),
                ...(d.acceptedExtensions ? { extensions: d.acceptedExtensions } : {}),
            },
        ]),
    );
}
async function templateAsset(t, checkAsset) {
    const { source, id, ...detail } = t;
    let available = false;
    try {
        if (checkAsset) available = await checkAsset(t);
        else {
            const response = await fetch(import.meta.env.BASE_URL + 'templates/' + encodeURIComponent(t.filename), {
                method: 'HEAD',
            });
            available = response.ok && !response.headers.get('content-type')?.includes('text/html');
        }
    } catch {
        /* Local asset unavailable. */
    }
    return { templateId: id, ...detail, sourceUrl: source.url, available };
}
export async function catalogOperation(name, args = {}, context = {}) {
    const catalogVersion = context.catalogVersion || CATALOG_VERSION;
    if (args.catalogVersion && args.catalogVersion !== catalogVersion)
        throw failure('VERSION_UNAVAILABLE', 'Catalog version is unavailable.', 409);
    switch (name) {
        case 'nibuild_list_tools': {
            const q = (args.query || '').toLowerCase();
            const items = Object.entries(TOOL_ANNOTATIONS)
                .filter(([, d]) => d.cwlPath)
                .map(([id, t]) => summary(id, t))
                .filter((t) => [t.toolId, t.name, t.package].some((v) => v.toLowerCase().includes(q)))
                .sort((a, b) => compare(a.toolId, b.toolId));
            return { catalogVersion, items };
        }
        case 'nibuild_get_tool': {
            const t = Object.hasOwn(TOOL_ANNOTATIONS, args.toolId) && TOOL_ANNOTATIONS[args.toolId];
            if (!t?.cwlPath) throw failure('TOOL_NOT_FOUND', 'Unknown tool: ' + args.toolId, 404);
            if (!getToolDefinitionSync(t.cwlPath)) {
                try {
                    await getToolDefinition(t.cwlPath);
                    invalidateMergeCache();
                } catch {
                    throw failure('ASSET_UNAVAILABLE', 'Cannot load ' + t.cwlPath, 503);
                }
            }
            const tool = knownTool(args.toolId);
            return {
                catalogVersion,
                ...summary(args.toolId, t),
                cwlPath: t.cwlPath,
                dockerImage: tool.dockerImage,
                inputs: inputs(tool),
                outputs: Object.fromEntries(
                    Object.entries(tool.outputs).map(([k, d]) => [
                        k,
                        { type: d.schema ?? d.type, ...pick(d, ['extensions', 'requires', 'description']) },
                    ]),
                ),
                orderSensitive: Boolean(tool.orderSensitive),
            };
        }
        case 'nibuild_list_templates':
            return {
                catalogVersion,
                items: await Promise.all(
                    [...STANDARD_TEMPLATES]
                        .sort((a, b) => compare(a.id, b.id))
                        .map((t) => templateAsset(t, context.checkAsset)),
                ),
            };
        case 'nibuild_get_template': {
            const t = STANDARD_TEMPLATES.find((t) => t.id === args.templateId);
            if (!t) throw failure('TEMPLATE_NOT_FOUND', 'Unknown template: ' + args.templateId, 404);
            return { catalogVersion, template: await templateAsset(t, context.checkAsset) };
        }
        case 'nibuild_list_pipelines':
            return {
                catalogVersion,
                items: Object.values(PIPELINE_DEFINITIONS)
                    .map(pipelineSummary)
                    .sort((a, b) => compare(a.pipelineId, b.pipelineId)),
            };
        case 'nibuild_get_pipeline': {
            const p = Object.hasOwn(PIPELINE_DEFINITIONS, args.pipelineId) && PIPELINE_DEFINITIONS[args.pipelineId];
            if (!p) throw failure('PIPELINE_NOT_FOUND', 'Unknown pipeline: ' + args.pipelineId, 404);
            return {
                catalogVersion,
                ...pipelineSummary(p),
                ...pick(p, ['citation', 'docUrl', 'boundaryNodes']),
                options: Object.fromEntries(
                    Object.entries(p.options).map(([k, v]) => [
                        k,
                        { ...v, affectsExpansion: p.nodes.some((n) => n.conditional?.option === k) },
                    ]),
                ),
                steps: p.nodes.map((n) => ({
                    ...pick(n, [
                        'id',
                        'label',
                        'stage',
                        'conditional',
                        'parameters',
                        'position',
                        'scatterInputs',
                        'scatterMethod',
                        'notes',
                    ]),
                    gap: !!n._gap,
                })),
                edges: p.edges.map((e) => ({
                    id: e.id,
                    source: e.source,
                    target: e.target,
                    mappings: e.data?.mappings || [],
                })),
            };
        }
        default:
            throw failure('INVALID_REQUEST', 'Unknown catalog operation.', 400);
    }
}
