import JSZip from 'jszip';
import { saveAs } from 'file-saver';
import YAML from 'js-yaml';
import {
    buildCWLWorkflowObject,
    buildJobTemplate,
    expandCustomWorkflowNodes,
    withExportedImages,
} from './buildWorkflow.js';
import { buildBidsQueryFiles } from '../authoring/bidsQuery.js';
import { toCanvasGraph } from '../authoring/graph.js';
import { getToolConfigSync } from '../utils/toolRegistry.js';
import { FIXED_POSITION_PARAMS } from '../utils/toolAnnotations.js';
import { dockerTagFor, imageReference, pickedDockerTag } from '../utils/cwlConstants.js';
import { IMAGE_DIGESTS } from '../utils/imageDigests.js';
import { buildROCrateMetadata } from '../utils/buildROCrateMetadata.js';
import { serializeNodes } from '../utils/workflowDiff.js';
import { executionToSave, moveResourceRequirementToHints } from '../utils/executionSettings.js';
import { useLog } from '../context/LogContext.jsx';
import { getTemplateById } from '../data/standardTemplates.js';
import { generateRunWorkflowSh, generateReadme, TESTED_TOIL_VERSION } from '../utils/workflowTemplates.js';
import { buildWorkflowSummary } from '../utils/buildWorkflowSummary.js';

/* ====================================================================
 *  Operation order helpers (fslmaths etc.)
 * ==================================================================== */

/**
 * Rewrite inputBinding.position values in a parsed CWL document
 * according to the user's desired operation order.
 */
function rewriteInputPositions(cwlDoc, operationOrder) {
    if (!cwlDoc.inputs || !operationOrder.length) return;

    let pos = 2; // Start after input (position 1)
    for (const paramName of operationOrder) {
        if (FIXED_POSITION_PARAMS.has(paramName)) continue;
        const input = cwlDoc.inputs[paramName];
        if (!input?.inputBinding) continue;
        input.inputBinding.position = pos;
        // Keep kernel_size adjacent to kernel_type
        if (paramName === 'kernel_type' && cwlDoc.inputs.kernel_size?.inputBinding) {
            cwlDoc.inputs.kernel_size.inputBinding.position = pos + 1;
            pos += 2;
        } else {
            pos++;
        }
    }
    // Assign remaining non-fixed, non-ordered params after the ordered ones
    for (const [name, input] of Object.entries(cwlDoc.inputs)) {
        if (FIXED_POSITION_PARAMS.has(name)) continue;
        if (operationOrder.includes(name)) continue;
        if (!input?.inputBinding) continue;
        input.inputBinding.position = pos++;
    }
}

/* ====================================================================
 *  Docker export helpers
 * ==================================================================== */

/**
 * Determine if a CWL type definition represents a File or Directory type.
 * Returns { type, isArray, nullable } or null for scalar types.
 */
const resolveFileType = (cwlType) => {
    if (cwlType === 'File') return { type: 'File', isArray: false, nullable: false };
    if (cwlType === 'Directory') return { type: 'Directory', isArray: false, nullable: false };

    // Nullable: ['null', 'File'] or ['null', { type: 'array', items: 'File' }]
    if (Array.isArray(cwlType)) {
        const nonNull = cwlType.find((t) => t !== 'null');
        if (!nonNull) return null;
        const inner = resolveFileType(nonNull);
        return inner ? { ...inner, nullable: true } : null;
    }

    // Array: { type: 'array', items: 'File' }
    if (typeof cwlType === 'object' && cwlType?.type === 'array') {
        const inner = resolveFileType(cwlType.items);
        return inner ? { ...inner, isArray: true } : null;
    }

    return null;
};

/**
 * Extract workflow inputs that are File/Directory types requiring runtime values.
 * These are inputs NOT covered by jobDefaults (which contain scalar parameters).
 */
const extractRuntimeFileInputs = (wf, jobDefaults) => {
    const runtimeInputs = [];
    for (const [name, def] of Object.entries(wf.inputs)) {
        if (jobDefaults[name] !== undefined) continue;
        const info = resolveFileType(def.type);
        if (info) runtimeInputs.push({ name, ...info });
    }
    return runtimeInputs;
};

/**
 * The images that the tool files of a crate name, each once and in the order
 * of their references. Each is what `imageReference` returns: the reference to
 * write, the tag it was picked by and the build behind it.
 */
const collectUniqueDockerImages = (dockerVersionMap, imageDigests) => {
    const images = new Map();
    for (const { dockerImage, dockerVersion } of Object.values(dockerVersionMap)) {
        const image = imageReference(dockerImage, dockerVersion, imageDigests);
        images.set(image.reference, image);
    }
    return [...images.keys()].sort().map((reference) => images.get(reference));
};

/** A text file of the app, by its path under the base URL. Throws when the server does not have it. */
async function fetchAppFile(base, path, signal) {
    const response = await fetch(`${base}${path}`, { signal });
    // A development server answers a missing file with the app's own page.
    if (!response.ok || response.headers.get('content-type')?.includes('text/html')) {
        throw new Error(`${path} is missing from this copy of niBuild.`);
    }
    return response.text();
}

/**
 * Sanitize workflow name for safe use as a filename.
 * Security: Prevents path traversal, code injection, and special characters.
 * - Only allows alphanumeric, underscore, and hyphen
 * - Removes path separators (/, \, ..)
 * - Limits length to prevent filesystem issues
 * - Falls back to 'main' for empty/invalid input
 */
const sanitizeFilename = (name) => {
    if (!name || typeof name !== 'string') return 'main';

    const sanitized = name
        .trim()
        .toLowerCase()
        // Remove any path traversal attempts
        .replace(/\.\./g, '')
        .replace(/[/\\]/g, '')
        // Only allow alphanumeric, underscore, hyphen
        .replace(/[^a-z0-9_-]/g, '_')
        // Collapse multiple underscores
        .replace(/_+/g, '_')
        // Remove leading/trailing underscores
        .replace(/^_|_$/g, '')
        // Limit length to 50 characters
        .slice(0, 50);

    return sanitized || 'main';
};

/**
 * The canvas as the editor compiles it: every Output node, and no validation
 * beyond the builder's own.
 * Returns the same shape as the authoring API's prepareCompilation(), plus
 * the canvas itself for the round-trip snapshot.
 */
export function prepareEditorCanvas(graph) {
    const build = buildCWLWorkflowObject(graph);
    const { wf, jobDefaults, cwlDefaultKeys } = build;
    return {
        // Expand custom workflows so their internal tools are visible
        canvasGraph: expandCustomWorkflowNodes(graph),
        build,
        compilation: { cwl: wf, jobTemplate: buildJobTemplate(wf, jobDefaults, cwlDefaultKeys) },
        workspaceGraph: graph,
    };
}

/**
 * Package one compilation and the exact wrappers used by its steps.
 * Works both in `npm run dev` (BASE_URL = "/") and on GitHub Pages
 * (BASE_URL = "/niBuild/").
 *
 * `prepared` comes from prepareEditorCanvas() (the editor) or from the
 * authoring API's prepareCompilation() (agents); `snapshot` is the authoring
 * revision being exported, when there is one. `options.imageDigests` is the
 * table that turns image tags into builds (the one this copy of niBuild was
 * built with, unless a test hands in another).
 */
export async function buildWorkflowCrate(
    prepared,
    workflowName,
    snapshot,
    signal,
    { imageDigests = IMAGE_DIGESTS } = {},
) {
    signal?.throwIfAborted();
    const expandedGraph = prepared.canvasGraph;
    const { wf, jobDefaults, positionOverrides = [], stepImages } = prepared.build;
    const safeWorkflowName = sanitizeFilename(workflowName);
    const warnings = [];
    const showWarning = (message) => warnings.push(message);
    // The execution settings: of the editor's workspace, or of the authoring revision.
    const execution = prepared.workspaceGraph?.execution ?? snapshot?.execution;
    // The images that are exported by tag because no build is known for them.
    const unpinned = new Set();
    const noteImage = (image) => {
        if (!image.pinned) unpinned.add(image.tagged);
    };
    let mainCWL = YAML.dump(withExportedImages(wf, stepImages, imageDigests, noteImage), { noRefs: true });
    const jobYml = prepared.compilation.jobTemplate;
    const runtimeInputs = extractRuntimeFileInputs(wf, jobDefaults);

    // Add shebang to make it executable
    const shebang = '#!/usr/bin/env cwl-runner\n\n';
    mainCWL = shebang + mainCWL;

    /* ---------- prepare ZIP ---------- */
    const zip = new JSZip();
    zip.file(`workflows/${safeWorkflowName}.cwl`, mainCWL);
    zip.file(`workflows/${safeWorkflowName}_job.yml`, jobYml);

    // baseURL ends in "/", ensure single slash join
    const base = (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/');

    /* ---------- build Docker version map for each tool path ---------- */
    // Filter dummy nodes — they have no tool definitions
    const realNodes = expandedGraph.nodes.filter((n) => !n.data?.isDummy);
    // Maps cwlPath -> { dockerImage, dockerVersion, picked }. A node with no tag
    // picked runs the tag its tool's CWL file names.
    const dockerVersionMap = {};
    const versionConflicts = [];
    realNodes.forEach((node) => {
        const tool = getToolConfigSync(node.data.label);
        if (tool?.cwlPath && tool?.dockerImage) {
            const picked = Boolean(pickedDockerTag(node.data.dockerVersion));
            const version = dockerTagFor(node.data.dockerVersion, tool);
            const existing = dockerVersionMap[tool.cwlPath];
            if (existing) {
                // Detect conflicting picked versions
                if (existing.dockerVersion !== version && existing.picked && picked) {
                    versionConflicts.push(`${node.data.label}: "${existing.dockerVersion}" vs "${version}"`);
                }
                // Prefer a picked version over the file's own
                if (!existing.picked && picked) {
                    dockerVersionMap[tool.cwlPath] = { dockerImage: tool.dockerImage, dockerVersion: version, picked };
                }
            } else {
                dockerVersionMap[tool.cwlPath] = { dockerImage: tool.dockerImage, dockerVersion: version, picked };
            }
        }
    });
    if (versionConflicts.length > 0) {
        showWarning(`Docker version conflict (first version used): ${versionConflicts.join('; ')}`);
    }

    /* ---------- collect unique Docker images ---------- */
    const dockerImages = collectUniqueDockerImages(dockerVersionMap, imageDigests);
    dockerImages.forEach(noteImage);
    if (unpinned.size > 0) {
        const names = [...unpinned].sort().join(', ');
        showWarning(
            imageDigests.generated
                ? `No fixed build is known for ${names}. Exported by tag: the workflow runs whatever build the tag names when it is downloaded.`
                : `This copy of niBuild has no image digest table (npm run build writes it), so the images are exported by tag: ${names}. The workflow runs whatever build each tag names when it is downloaded.`,
        );
    }
    /** How the crate names the image of a tool file. */
    const exportedPull = ({ dockerImage, dockerVersion }) =>
        imageReference(dockerImage, dockerVersion, imageDigests).reference;

    /* ---------- cores and memory set in the Execution tab ---------- */
    // A step that states its own cores or memory does so as a requirement. A
    // tool file that states them as a requirement too would win over the step,
    // so the crate's copy of such a file carries them as a hint.
    const steps = Object.values(wf.steps || {});
    const toolPathOf = (step) => step.run.replace(/^\.\.\//, ''); // "../cwl/fsl/bet.cwl" as the zip names it
    const pathsWithStepResources = new Set(
        steps.filter((step) => step.requirements?.ResourceRequirement).map(toolPathOf),
    );

    /* ---------- fetch each unique tool file and inject Docker version ---------- */
    const uniquePaths = [...new Set(realNodes.map((n) => getToolConfigSync(n.data.label)?.cwlPath).filter(Boolean))];

    const results = await Promise.allSettled(
        uniquePaths.map(async (p) => {
            const res = await fetch(`${base}${p}`, { signal });
            if (!res.ok) throw new Error(`${p}: ${res.status} ${res.statusText}`);
            return { path: p, text: await res.text() };
        }),
    );

    const failedPaths = results.map((r, i) => (r.status === 'rejected' ? uniquePaths[i] : null)).filter(Boolean);

    if (failedPaths.length > 0) {
        throw new Error('Missing tool files: ' + failedPaths.join(', '));
    }

    for (const result of results) {
        if (result.status !== 'fulfilled') continue;
        const { path: p, text } = result.value;
        let cwlContent = text;

        // Inject Docker version if we have one for this tool
        const dockerInfo = dockerVersionMap[p];
        const hasStepResources = pathsWithStepResources.has(p);
        if (dockerInfo || hasStepResources) {
            try {
                const cwlDoc = YAML.load(cwlContent);
                if (dockerInfo) {
                    if (!cwlDoc.hints) cwlDoc.hints = {};
                    cwlDoc.hints.DockerRequirement = { dockerPull: exportedPull(dockerInfo) };
                }
                if (hasStepResources) moveResourceRequirementToHints(cwlDoc);
                const hasShebang = cwlContent.startsWith('#!/');
                const shebangLine = hasShebang ? cwlContent.split('\n')[0] + '\n\n' : '';
                cwlContent = shebangLine + YAML.dump(cwlDoc, { noRefs: true, lineWidth: -1 });
            } catch (parseErr) {
                throw new Error(`Could not prepare ${p} for export: ${parseErr.message}`);
            }
        }

        zip.file(p, cwlContent);
    }

    /* ---------- generate per-node CWL variants for order-sensitive tools ---------- */
    const fetchedCWLMap = new Map(
        results.filter((r) => r.status === 'fulfilled').map((r) => [r.value.path, r.value.text]),
    );
    for (const override of positionOverrides) {
        const baseText = fetchedCWLMap.get(override.cwlPath);
        if (!baseText) continue;
        try {
            const cwlDoc = YAML.load(baseText);
            rewriteInputPositions(cwlDoc, override.operationOrder);
            // Also inject Docker version
            const dockerInfo = dockerVersionMap[override.cwlPath];
            if (dockerInfo) {
                if (!cwlDoc.hints) cwlDoc.hints = {};
                cwlDoc.hints.DockerRequirement = { dockerPull: exportedPull(dockerInfo) };
            }
            if (pathsWithStepResources.has(override.customCwlPath)) moveResourceRequirementToHints(cwlDoc);
            const hasShebang = baseText.startsWith('#!/');
            const shebangLine = hasShebang ? baseText.split('\n')[0] + '\n\n' : '';
            zip.file(override.customCwlPath, shebangLine + YAML.dump(cwlDoc, { noRefs: true, lineWidth: -1 }));
        } catch (parseErr) {
            throw new Error(`Could not generate CWL variant for ${override.customCwlPath}: ${parseErr.message}`);
        }
    }

    /* ---------- detect BIDS nodes ---------- */
    const bidsNodes = expandedGraph.nodes.filter((n) => n.data?.isBIDS && n.data?.bidsSelections);
    const hasBIDS = bidsNodes.length > 0;

    /* ---------- stage Standard Template files ---------- */
    // One file per distinct template on the canvas, wired or not — several
    // nodes of the same template share one file in additional_inputs/.
    // Files are served same-origin from public/templates/.
    const templateIds = new Set(
        expandedGraph.nodes.filter((n) => n.data?.isStandardTemplate).map((n) => n.data.templateId),
    );
    const stagedTemplates = []; // registry entries whose file made it into the zip
    for (const templateId of templateIds) {
        const tpl = getTemplateById(templateId);
        if (!tpl) throw new Error('Unknown standard template: ' + templateId);
        const url = `${base}templates/${tpl.filename}`;
        try {
            const res = await fetch(url, { signal });
            if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
            let bytes = new Uint8Array(await res.arrayBuffer());
            const prefix = new TextDecoder().decode(bytes.subarray(0, 4096));
            // Some static servers send .nii.gz as Content-Encoding: gzip, which
            // Fetch transparently decodes. Rewrap a recognized NIfTI payload so
            // the staged file still matches its .nii.gz name on either host.
            if (
                tpl.filename.endsWith('.nii.gz') &&
                bytes[0] !== 0x1f &&
                (prefix.slice(344, 348) === 'n+1\0' || prefix.slice(4, 8) === 'n+2\0')
            ) {
                const compressed = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
                bytes = new Uint8Array(await new Response(compressed).arrayBuffer());
            }
            if (
                !bytes.length ||
                res.headers.get('content-type')?.includes('text/html') ||
                (tpl.filename.endsWith('.gz') && (bytes[0] !== 0x1f || bytes[1] !== 0x8b)) ||
                (tpl.filename.endsWith('.gii') && !/<GIFTI\b/i.test(prefix))
            ) {
                throw new Error('Response is not the expected reference image.');
            }
            zip.file(`additional_inputs/${tpl.filename}`, bytes);
            stagedTemplates.push(tpl);
        } catch (err) {
            throw Object.assign(new Error(`Missing template ${tpl.filename}: ${err.message}`), {
                code: 'ASSET_UNAVAILABLE',
            });
        }
    }

    /* ---------- BIDS query files ---------- */
    // An authoring compilation names the workflow input behind every BIDS port,
    // so each dataset gets its own query file. The editor's builder shares one
    // set of inputs, so its crate carries the first BIDS node's query.
    let bidsFiles = {};
    if (hasBIDS && prepared.compilation.inputBindings) {
        bidsFiles = buildBidsQueryFiles(bidsNodes, prepared.compilation);
    } else if (hasBIDS) {
        const saved = bidsNodes[0].data.bidsSelections;
        bidsFiles = {
            'bids_query.json': {
                bids_version: saved.bidsVersion || '1.9.0',
                dataset_name: saved.datasetName || '',
                selections: saved.selections,
            },
        };
    }
    if (hasBIDS) {
        for (const [path, query] of Object.entries(bidsFiles)) {
            zip.file(path, JSON.stringify(query, null, 2));
        }

        // Fetch and include resolve_bids.py from public/scripts/
        try {
            zip.file('resolve_bids.py', await fetchAppFile(base, 'scripts/resolve_bids.py', signal));
        } catch (err) {
            throw new Error(`Could not fetch resolve_bids.py: ${err.message}`);
        }
    }

    /* ---------- generate the files that run the workflow ---------- */
    // One list for the zip and for the metadata, so the two cannot drift apart.
    const imageReferences = dockerImages.map((image) => image.reference);
    // The versions of everything that Toil is installed with (scripts/exportToilConstraints.py).
    // run_workflow.sh installs with them, so they have to be for the Toil it installs.
    let toilConstraints;
    try {
        toilConstraints = await fetchAppFile(base, 'scripts/toil-constraints.txt', signal);
    } catch (err) {
        throw new Error(`Could not fetch toil-constraints.txt: ${err.message}`);
    }
    if (!toilConstraints.split(/\r?\n/).includes(`toil==${TESTED_TOIL_VERSION}`)) {
        throw new Error(
            `toil-constraints.txt is not for Toil ${TESTED_TOIL_VERSION}, which the exported script installs. Write it again with scripts/exportToilConstraints.py.`,
        );
    }
    const runFiles = {
        'run_workflow.sh': generateRunWorkflowSh(safeWorkflowName, runtimeInputs, imageReferences, execution),
        'toil-constraints.txt': toilConstraints,
    };
    for (const [name, text] of Object.entries(runFiles)) zip.file(name, text);

    /* ---------- generate README ---------- */
    zip.file('README.md', generateReadme(safeWorkflowName, runtimeInputs, imageReferences, { hasBIDS, execution }));

    /* ---------- generate workflow summary ---------- */
    zip.file(
        'workflow_summary.md',
        buildWorkflowSummary(expandedGraph, getToolConfigSync, { execution, imageDigests }),
    );

    /* ---------- generate RO-Crate metadata (Workflow RO-Crate 1.0) ---------- */
    // The editor's canvas as it stands, or the canvas an authoring revision opens as.
    const workspaceGraph = prepared.workspaceGraph ?? (snapshot ? toCanvasGraph(snapshot.graph) : null);
    const toolMeta = {};
    for (const p of uniquePaths) {
        const node = realNodes.find((n) => getToolConfigSync(n.data.label)?.cwlPath === p);
        if (node) {
            const tool = getToolConfigSync(node.data.label);
            toolMeta[p] = {
                fullName: tool?.fullName || node.data.label,
                docUrl: tool?.docUrl || null,
            };
        }
    }
    zip.file(
        'ro-crate-metadata.json',
        buildROCrateMetadata({
            workflowName: safeWorkflowName,
            mainWorkflowPath: `workflows/${safeWorkflowName}.cwl`,
            jobTemplatePath: `workflows/${safeWorkflowName}_job.yml`,
            toolCWLPaths: uniquePaths,
            toolMetadata: toolMeta,
            hasBIDS,
            bidsFiles: Object.keys(bidsFiles),
            hasSnapshot: Boolean(snapshot),
            dockerImages,
            runFiles: Object.keys(runFiles),
            standardTemplates: stagedTemplates,
            hasWorkspace: Boolean(workspaceGraph),
            execution,
        }),
    );

    zip.folder('additional_inputs');

    /* ---------- nibuild workspace snapshot (for round-trip import) ---------- */
    if (workspaceGraph) {
        zip.file(
            'nibuild_workspace.json',
            JSON.stringify(
                {
                    formatVersion: 1,
                    name: safeWorkflowName,
                    // Left out when no execution setting is in use.
                    execution: executionToSave(execution),
                    nodes: serializeNodes(workspaceGraph.nodes),
                    edges: workspaceGraph.edges.map((e) => ({
                        id: e.id,
                        source: e.source,
                        target: e.target,
                        data: e.data || { mappings: [] },
                    })),
                },
                null,
                2,
            ),
        );
    }

    /* ---------- authoring revision snapshot (agent exports) ---------- */
    if (snapshot) zip.file('nibuild-workflow.json', JSON.stringify(snapshot, null, 2));

    const blob = await zip.generateAsync({ type: 'blob' });
    signal?.throwIfAborted();
    return { blob, fileName: safeWorkflowName + '.crate.zip', warnings };
}

export function useGenerateWorkflow() {
    const { showError, showWarning } = useLog();
    /** Builds the crate for the canvas returned by getWorkflowData() and downloads it. */
    const generateWorkflow = async (getWorkflowData, workflowName = '') => {
        try {
            const graph = getWorkflowData?.();
            if (!graph?.nodes?.length) return showWarning('Empty workflow — nothing to export.');
            const { blob, fileName, warnings } = await buildWorkflowCrate(prepareEditorCanvas(graph), workflowName);
            warnings.forEach((message) => showWarning(message));
            saveAs(blob, fileName);
        } catch (error) {
            showError('Workflow export failed. ' + error.message);
        }
    };
    return { generateWorkflow };
}
