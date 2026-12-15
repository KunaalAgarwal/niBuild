import { dockerTagFor, getLibraryFromDockerImage, imageReference } from './cwlConstants.js';
import { IMAGE_DIGESTS } from './imageDigests.js';
import {
    BASELINE_STEP_MEMORY_GB,
    CWL_DEFAULT_CORES,
    mibToGB,
    normalizeExecution,
    runScriptSections,
    stepResources,
} from './executionSettings.js';
import { templateSummaryLines } from './templateAttribution.js';
import { code, MANAGED_PYTHON_VERSION, TESTED_TOIL_VERSION, TOIL_PINNED_CWLTOOL } from './workflowTemplates.js';

/** Where a step's cores or memory come from, in words (the sources of `stepResources`). */
const RESOURCE_SOURCES = {
    cores: {
        step: 'set on this step',
        tool: 'asked for by the tool',
        default: 'default for all steps',
        baseline: 'CWL default',
    },
    memoryMiB: {
        step: 'set on this step',
        tool: 'asked for by the tool',
        default: 'default for all steps',
        baseline: 'niBuild baseline',
    },
};

/** "4 cores (set on this step), 8 GB of memory (asked for by the tool)" */
function describeResources({ cores, memoryMiB }) {
    const amount = ({ value }, unit) =>
        typeof value === 'number' ? unit(value) : `worked out when the step runs: ${code(value)}`;
    const coresText = amount(cores, (count) => `${count} ${count === 1 ? 'core' : 'cores'}`);
    const memoryText = amount(memoryMiB, (mib) => `${mibToGB(mib)} GB of memory`);
    return [
        `${typeof cores.value === 'number' ? coresText : `cores ${coresText}`} (${RESOURCE_SOURCES.cores[cores.source]})`,
        `${typeof memoryMiB.value === 'number' ? memoryText : `memory ${memoryText}`} (${RESOURCE_SOURCES.memoryMiB[memoryMiB.source]})`,
    ].join(', ');
}

/** The image of a node: the tag that was picked and the build the crate names for it. */
function describeImage({ tag, digest, sameAs, pinned }) {
    if (!pinned) {
        return `tag ${code(tag)}, not pinned: no build was known for this tag, so the workflow runs whatever build the tag names when it is downloaded`;
    }
    const twin = sameAs ? ` (the build that tag ${code(sameAs)} also names)` : '';
    return `tag ${code(tag)}, pinned to build ${code(digest)}${twin}`;
}

const UNFINISHED_RUN = {
    ask: 'stop and ask (`--continue` continues it, `--fresh` starts over)',
    continue: 'continue it (as `--continue` does)',
    fresh: 'discard it and start over (as `--fresh` does)',
};

/** The Execution section: the runner, and the settings of the workspace's Execution tab. */
function executionLines(execution, imageDigests) {
    const settings = normalizeExecution(execution);
    const { resultsDirText, onUnfinishedRun } = runScriptSections(execution);
    const orNotSet = (value, otherwise) => (value === undefined ? `not set (${otherwise})` : code(value));

    const lines = [
        '### Execution',
        '',
        'How `run_workflow.sh` runs the workflow. The settings below were made for one site. On another cluster the partition, the account, the paths and the setup commands may need to change: in the Execution tab of niBuild, or with the options of `run_workflow.sh` (see `README.md`).',
        '',
        `- **Runner:** Toil ${TESTED_TOIL_VERSION} (\`toil-cwl-runner\`), with cwltool ${TOIL_PINNED_CWLTOOL}. \`run_workflow.sh\` installs it on the first run, with Python ${MANAGED_PYTHON_VERSION}, where the machine does not have this release.`,
        '- **Container runtime:** Singularity or Apptainer, which has to be on the machine',
        '- **Scheduler:** Slurm: each step is submitted as a job (`--local` runs on one machine without a scheduler)',
        `- **Results folder:** ${code(resultsDirText)}`,
        `- **If a previous run did not finish:** ${UNFINISHED_RUN[onUnfinishedRun]}`,
        `- **Partition:** ${orNotSet(settings.partition, "the cluster's default")}`,
        `- **Account:** ${orNotSet(settings.account, "the user's default")}`,
        `- **Step time limit:** ${orNotSet(settings.stepTime, "the partition's default")}`,
        `- **Default cores:** ${orNotSet(settings.stepCores, `${CWL_DEFAULT_CORES} for a step whose tool asks for none`)}`,
        `- **Default memory:** ${
            settings.stepMemoryGB === undefined
                ? `not set (${BASELINE_STEP_MEMORY_GB} GB for a step whose tool asks for none)`
                : `${settings.stepMemoryGB} GB`
        }`,
    ];

    if (settings.toilOptions) {
        lines.push('- **Toil options:**');
        for (const { flag, value } of settings.toilOptions) {
            lines.push(`    - ${code(value === true ? flag : `${flag} ${value}`)}`);
        }
    } else {
        lines.push('- **Toil options:** none');
    }
    lines.push(`- **Other Toil arguments:** ${settings.extraArgs ? code(settings.extraArgs) : 'none'}`);

    if (settings.env) {
        lines.push('- **Environment variables:**');
        for (const { name, value } of settings.env) lines.push(`    - ${code(`${name}=${value}`)}`);
    } else {
        lines.push('- **Environment variables:** none');
    }
    if (settings.setup) {
        const longest = Math.max(2, ...(settings.setup.match(/`+/g) || []).map((run) => run.length));
        const fence = '`'.repeat(longest + 1);
        lines.push(
            '- **Setup commands:**',
            '',
            `    ${fence}bash`,
            ...settings.setup.split('\n').map((line) => `    ${line}`),
            `    ${fence}`,
            '',
        );
    } else {
        lines.push('- **Setup commands:** none');
    }
    lines.push(
        imageDigests.generated
            ? `- **Image builds:** looked up on ${imageDigests.generated.slice(0, 10)} (UTC), when this copy of niBuild was built. An image marked "pinned" above is that build wherever the workflow runs.`
            : '- **Image builds:** not looked up: this copy of niBuild has no image digest table, so every image is named by its tag.',
    );
    return lines;
}

/**
 * workflow_summary.md: the nodes of the workflow with their parameters, images
 * and resources, the reference templates the crate holds, the edges, and how
 * the workflow is set up to run.
 *
 * @param {Object} expandedGraph - the canvas with custom workflow nodes expanded
 * @param {Function} getToolConfigSync - the tool registry's lookup by label
 * @param {Object} options.execution - the workspace's execution settings
 * @param {Object} options.imageDigests - the table that turns tags into builds
 * @param {Array} options.templates - the reference templates the export staged, each with `staged`
 */
export function buildWorkflowSummary(
    expandedGraph,
    getToolConfigSync,
    { execution = null, imageDigests = IMAGE_DIGESTS, templates = [] } = {},
) {
    const realNodes = expandedGraph.nodes.filter((n) => !n.data?.isDummy);
    const nodeById = new Map(expandedGraph.nodes.map((n) => [n.id, n]));

    const lines = [
        'The following is a human-readable summary of the generated workflow. It lists all tools employed by the workflow with their parameters, images and resources, the edges connecting them, and how the workflow is set up to run.',
        'Data provenance and additional workflow metadata can be found in `ro-crate-metadata.json`.',
        '',
        '### Nodes:',
    ];

    for (const node of realNodes) {
        const { label, displayLabel, parameters, dockerVersion, resources } = node.data;
        const tool = getToolConfigSync(label);
        const name = displayLabel || label;
        const fullName = tool?.fullName;
        const header = fullName && fullName !== name ? `- ${name} (${fullName})` : `- ${name}`;
        lines.push(header);

        const dockerImage = tool?.dockerImage;
        if (dockerImage) {
            const library = getLibraryFromDockerImage(dockerImage);
            if (library) lines.push(`  - **Library:** ${library}`);
            const image = imageReference(dockerImage, dockerTagFor(dockerVersion, tool), imageDigests);
            lines.push(`  - **Docker Image:** \`${image.tagged}\``);
            lines.push(`  - **Image:** ${describeImage(image)}`);
        }
        // The same reading of the settings that writes the step's request into the CWL.
        if (tool)
            lines.push(`  - **Resources:** ${describeResources(stepResources(resources, tool.resources, execution))}`);

        if (parameters && typeof parameters === 'object' && Object.keys(parameters).length > 0) {
            lines.push('  - **Parameters:**');
            for (const [key, value] of Object.entries(parameters)) {
                if (value === '' || value === null || value === undefined) continue;
                lines.push(`    - \`${key}\`: ${value}`);
            }
        }
    }

    // Which version of which TemplateFlow file each reference template is, with its license and references.
    if (templates.length > 0) lines.push('', ...templateSummaryLines(templates));

    lines.push('');
    lines.push('### Edges');

    for (const edge of expandedGraph.edges) {
        const sourceNode = nodeById.get(edge.source);
        const targetNode = nodeById.get(edge.target);
        if (!sourceNode || !targetNode) continue;

        const srcLabel = sourceNode.data.displayLabel || sourceNode.data.label;
        const tgtLabel = targetNode.data.displayLabel || targetNode.data.label;

        const mappings = edge.data?.mappings || [];
        for (const { sourceOutput, targetInput } of mappings) {
            lines.push(`- ${srcLabel}.\`${sourceOutput}\` → ${tgtLabel}.\`${targetInput}\``);
        }
    }

    lines.push('', ...executionLines(execution, imageDigests));

    return lines.join('\n') + '\n';
}
