import { STANDARD_TEMPLATES } from '../data/standardTemplates.js';
import { TOOL_ANNOTATIONS } from '../utils/toolAnnotations.js';
import { getToolDefinition, getToolDefinitionSync } from '../utils/cwlParser.js';
import { getToolConfigSync, invalidateMergeCache } from '../utils/toolRegistry.js';
import { TOIL_OPTIONS, TOIL_OPTIONS_VERSION, describeSettings } from '../utils/executionSettings.js';
import { CATALOG_VERSION } from './version.js';
import { failure, pick } from './graph.js';

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const summary = (id, t) => ({ toolId: id, name: t.fullName || id, package: t.cwlPath.split('/').at(-2) });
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
/** Whether a license lets a file be used commercially: true, false, or null when niBuild does not know the license. */
const commercialUse = (license) => (typeof license?.commercial === 'boolean' ? license.commercial : null);

async function templateAsset(t, checkAsset) {
    // What the contract's TemplateAsset holds, and no more of the registry's entry.
    const detail = pick(t, [
        'label',
        'family',
        'modality',
        'resolution',
        'filename',
        'license',
        'citation',
        'kind',
        'extensions',
        'references',
    ]);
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
    return {
        templateId: t.id,
        ...detail,
        commercialUse: commercialUse(t.licenseInfo),
        sourceUrl: t.source.url,
        available,
    };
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
        // What an agent can set about how the exported workflow runs: the settings
        // the Execution tab has, and the Toil options it offers by name.
        case 'nibuild_get_execution_options': {
            const q = (args.query || '').toLowerCase();
            return {
                catalogVersion,
                toilVersion: TOIL_OPTIONS_VERSION,
                ...describeSettings(),
                toilOptions: TOIL_OPTIONS.filter((o) =>
                    [o.flag, o.group, o.help].some((v) => v.toLowerCase().includes(q)),
                ),
            };
        }
        default:
            throw failure('INVALID_REQUEST', 'Unknown catalog operation.', 400);
    }
}
