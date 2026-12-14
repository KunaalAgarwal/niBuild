import { bidsOperation, catalogOperation, getNodePorts, prepareCompilation, validateWorkflow } from './domain.js';
import { validateToolArguments } from './arguments.js';
import { buildWorkflowCrate } from '../hooks/generateWorkflow.js';
import { IMAGE_DIGESTS } from '../utils/imageDigests.js';
import { BUILDER_VERSION, CATALOG_VERSION } from './version.js';

const problem = (code, message) => Object.assign(new Error(message), { code });
const denied = () => problem('FORBIDDEN', 'This object is outside the workspace grant.');
const unavailable = () => problem('SERVICE_UNAVAILABLE', 'The workspace is unavailable.');

function metadataOnly(item) {
    if (typeof item === 'string' && /^(?:data|blob):/i.test(item))
        throw problem('UNSUPPORTED_FEATURE', 'Inline data cannot cross the relay.');
    if (!item || typeof item !== 'object') return;
    if (
        item instanceof Blob ||
        item instanceof ArrayBuffer ||
        ArrayBuffer.isView(item) ||
        (item.class === 'File' && Object.hasOwn(item, 'contents'))
    )
        throw problem('UNSUPPORTED_FEATURE', 'File contents cannot cross the relay.');
    Object.values(item).forEach(metadataOnly);
}

function datasetsFor(snapshot, grants) {
    const datasets = new Map(grants);
    function add(nodes, path = []) {
        for (const n of nodes) {
            if (n.kind === 'custom') add(n.graph.nodes, [...path, n.id]);
            if (n.kind !== 'bids' || !n.bidsStructure) continue;
            const id = n.datasetId || 'canvas-' + [...path, n.id].map((s) => s.length + '-' + s).join('-');
            datasets.set(id, {
                datasetId: id,
                datasetName: n.datasetName || n.bidsStructure.datasetName,
                bidsVersion: n.bidsVersion || n.bidsStructure.bidsVersion,
                structure: n.bidsStructure,
            });
        }
    }
    add(snapshot.graph.nodes);
    return {
        datasets,
        roots: [...datasets.values()].map((d) => ({ rootId: d.datasetId, label: d.datasetName || d.datasetId })),
        registerDataset({ rootId, relativePath }) {
            if (relativePath !== '.') throw denied();
            return datasets.get(rootId);
        },
    };
}

// The relay gets only this narrow entry point. A page script uses the same dispatcher
// with the browser user's permissions. The workspace is bound by the caller, never by tool arguments.
export function browserAPI(
    { authoring, workspaceId, sharedDefinitions, grantedDatasets, onDownload, onCreated, active = () => true },
    scoped,
) {
    return async function call(name, args = {}, { signal } = {}) {
        try {
            signal?.throwIfAborted();
            if (!active() || !workspaceId) throw unavailable();
            validateToolArguments(name, args);
            if (scoped) metadataOnly(args);
            const snapshot = (id = workspaceId, revision) => authoring.getWorkflow({ workflowId: id, revision });
            const target = args.workflowId;
            let value;
            if (name === 'nibuild_list_custom_nodes') {
                value = { items: [...sharedDefinitions.values()].map((s) => s.workflow) };
            } else if (name === 'nibuild_get_custom_node') {
                value = sharedDefinitions.get(target);
                if (!value || value.workflow.revision !== args.revision) throw denied();
            } else if (name === 'nibuild_create_workflow') {
                if (scoped && target === workspaceId) throw denied();
                value = await authoring.createWorkflow(args, {
                    signal,
                    ...(scoped && { owner: workspaceId, onCreated }),
                });
            } else if (scoped && target && target !== workspaceId) {
                throw denied();
            } else if (name === 'nibuild_list_workflows') {
                if (scoped) {
                    const { workflow } = await snapshot();
                    value = { items: args.kind && args.kind !== workflow.kind ? [] : [workflow] };
                } else value = await authoring.listWorkflows(args);
            } else if (name === 'nibuild_get_workflow') value = await snapshot(target, args.revision);
            else if (name === 'nibuild_apply_edits') value = await authoring.applyEdits(args, { signal });
            else if (name.includes('_bids_') || name === 'nibuild_preview_bids')
                value = await bidsOperation(name, args, datasetsFor(await snapshot(), grantedDatasets));
            else if (!target) value = await catalogOperation(name, args, { catalogVersion: CATALOG_VERSION });
            else {
                const s = await snapshot(target, args.revision);
                if (s.workflow.catalogVersion !== CATALOG_VERSION || s.workflow.builderVersion !== BUILDER_VERSION)
                    throw problem('VERSION_UNAVAILABLE', 'This revision requires a different catalog or builder.');
                if (name === 'nibuild_get_node_ports') value = getNodePorts(s, args.nodeId);
                else if (name === 'nibuild_validate_workflow') value = validateWorkflow(s);
                else {
                    // The compiled workflow names its images as the crate of this revision
                    // does: by the builds that this copy of niBuild knows for their tags.
                    const prepared = prepareCompilation(s, { imageDigests: IMAGE_DIGESTS });
                    if (name === 'nibuild_compile_workflow') value = prepared.compilation;
                    else if (name === 'nibuild_export_crate') {
                        const { blob, fileName, warnings } = await buildWorkflowCrate(
                            prepared,
                            s.workflow.name,
                            s,
                            signal,
                        );
                        const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
                        signal?.throwIfAborted();
                        if (!active()) throw unavailable();
                        const receipt = {
                            workflowId: target,
                            revision: args.revision,
                            catalogVersion: CATALOG_VERSION,
                            builderVersion: BUILDER_VERSION,
                            artifactId: crypto.randomUUID(),
                            fileName,
                            mediaType: 'application/zip',
                            sizeBytes: blob.size,
                            sha256: Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join(''),
                        };
                        onDownload(blob, receipt, warnings);
                        value = receipt;
                    }
                }
            }
            signal?.throwIfAborted();
            if (!active()) throw unavailable();
            if (scoped) metadataOnly(value);
            return value;
        } catch (cause) {
            // IndexedDB can reject an individual request before the transaction's
            // abort event. Report the workspace cancellation consistently.
            const e = signal?.aborted ? unavailable() : cause;
            return {
                error: {
                    code: e.code && typeof e.code === 'string' ? e.code : 'AUTHORING_FAILED',
                    message: e.message,
                    ...(e.issues?.length && { issues: e.issues }),
                    ...(e.currentRevision !== undefined && { currentRevision: e.currentRevision }),
                },
            };
        }
    };
}
