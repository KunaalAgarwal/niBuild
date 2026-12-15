// Checks of a whole exported crate, built the way the Generate button builds
// it: which files it holds, how its workflow and tool files name their images,
// what workflow_summary.md and ro-crate-metadata.json say about execution, and
// what happens without an image digest table. The files that the export
// fetches from the web server are read from public/ instead.
// Run through test_settings.mjs, from the repository root.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import YAML from 'js-yaml';

import { executionToSave } from '../../src/utils/executionSettings.js';
import { EMPTY_IMAGE_DIGESTS, readImageDigests } from '../../src/utils/imageDigests.js';
import { importROCrate } from '../../src/utils/importROCrate.js';
import {
    MANAGED_PYTHON_VERSION,
    TESTED_TOIL_VERSION,
    TOIL_PINNED_CWLTOOL,
    sifFileName,
} from '../../src/utils/workflowTemplates.js';
import { APP_PAGE, WORKSPACE_TOOLS, editorCrate, loadTools, servePublic, workspace } from './_fixtures.js';

const FSL_LATEST = `sha256:${'ab12'.repeat(16)}`;
const FSL_604 = `sha256:${'0f'.repeat(32)}`;
/** A table that knows the builds of two FSL tags, and none of FreeSurfer. */
const TABLE = readImageDigests({
    generated: '2026-12-01T10:00:00.000Z',
    images: {
        'brainlife/fsl': { latest: { digest: FSL_LATEST, sameAs: '6.0.7.22' }, '6.0.4': { digest: FSL_604 } },
    },
});

const EXECUTION = {
    stepCores: 2,
    partition: 'short',
    account: 'lab-1',
    stepTime: '2:00:00',
    resultsDir: '$SCRATCH/my study',
    onUnfinishedRun: 'continue',
    setup: 'module load apptainer\nexport SITE_TMP=/tmp/$USER',
    env: [{ name: 'APPTAINER_CACHEDIR', value: '/scratch/$USER/cache' }],
    toilOptions: [
        { flag: '--retryCount', value: '2' },
        { flag: '--stats', value: true },
    ],
    extraArgs: "--maxLocalJobs 8 --setEnv 'FOO=a b'",
};
/** bet with its own cores and memory, siena on a picked tag, the fast inside Prep with its own cores. */
const configured = () =>
    workspace({
        resources: { bet: { cores: 4, memoryGB: 8 }, prepFast: { cores: 3 } },
        tags: { siena: '6.0.4' },
        execution: EXECUTION,
    });

/** Run one export with the files of public/ served, some of them replaced. */
async function exported(graph, options, replace) {
    loadTools(WORKSPACE_TOOLS);
    const restore = servePublic(replace);
    try {
        return await editorCrate(graph, options);
    } finally {
        restore();
    }
}

const stepsOf = (files) => YAML.load(files['workflows/demo.cwl']).steps;
const pullOf = (doc) => doc.hints.DockerRequirement.dockerPull;
/** The lines of the summary under one node, by the node's position among the nodes. */
function nodeLines(summary, index) {
    const nodes = summary
        .split('### Edges')[0]
        .split(/\n(?=- )/)
        .slice(1);
    return nodes[index].split('\n').map((line) => line.trim());
}
const entity = (metadata, id) => metadata['@graph'].filter((item) => item['@id'] === id);

/* ── The files ────────────────────────────────────────────────── */

test('a crate holds one run script and what it installs with, and no scheduler scripts', async () => {
    const { files, fileName } = await exported(configured(), { imageDigests: TABLE });
    assert.equal(fileName, 'demo.crate.zip');
    assert.deepEqual(Object.keys(files).sort(), [
        'README.md',
        'cwl/freesurfer/recon-all.cwl',
        'cwl/fsl/bet.cwl',
        'cwl/fsl/fast.cwl',
        'cwl/fsl/siena.cwl',
        'images/output_skeleton.svg',
        'nibuild_workspace.json',
        'ro-crate-metadata.json',
        'run_workflow.sh',
        'toil-constraints.txt',
        'workflow_summary.md',
        'workflows/demo.cwl',
        'workflows/demo_job.yml',
    ]);
    // The constraints travel unchanged, and are for the Toil that the script installs.
    const shipped = fs.readFileSync(path.join('public', 'scripts', 'toil-constraints.txt'), 'utf8');
    assert.equal(files['toil-constraints.txt'], shipped);
    const script = files['run_workflow.sh'];
    assert.ok(script.includes(`TOIL_VERSION='${TESTED_TOIL_VERSION}'`) || script.includes(TESTED_TOIL_VERSION));
    const check = spawnSync('bash', ['-n'], { input: script, encoding: 'utf8' });
    if (!check.error) assert.equal(check.status, 0, check.stderr);
    // No file of the crate names a scheduler other than Slurm, or a job for the leader.
    for (const [name, text] of Object.entries(files)) {
        if (name.startsWith('cwl/') || name === 'toil-constraints.txt') continue;
        assert.doesNotMatch(
            text,
            /slurm\.sh|pbs\.sh|sge\.sh|\btorque\b|grid_engine|Grid Engine|qsub|leaderTime/i,
            name,
        );
    }
    // The static README and its diagram are bundled.
    assert.ok(files['README.md'].includes('run_workflow.sh'), 'README mentions the run script');
    assert.ok(files['images/output_skeleton.svg'], 'diagram SVG is bundled');
});

test('the constraints file is for the Toil, the cwltool and the Python that the script installs', () => {
    const text = fs.readFileSync(path.join('public', 'scripts', 'toil-constraints.txt'), 'utf8');
    const lines = text.split('\n');
    assert.ok(lines.includes(`toil==${TESTED_TOIL_VERSION}`), `no line toil==${TESTED_TOIL_VERSION}`);
    assert.ok(lines.includes(`cwltool==${TOIL_PINNED_CWLTOOL}`), `no line cwltool==${TOIL_PINNED_CWLTOOL}`);
    // cwl-utils decides the image file names: it has to be fixed at one release.
    assert.equal(lines.filter((line) => /^cwl-utils==\d/.test(line)).length, 1);
    assert.ok(text.includes(`Toil ${TESTED_TOIL_VERSION} on Python ${MANAGED_PYTHON_VERSION}`));
    // Nothing but comments and exact versions, each package once.
    const pins = lines.filter((line) => line && !line.startsWith('#'));
    for (const line of pins) assert.match(line, /^[A-Za-z0-9][A-Za-z0-9._-]*==[A-Za-z0-9.!+_-]+$/);
    const names = pins.map((line) =>
        line
            .split('==')[0]
            .toLowerCase()
            .replace(/[-_.]+/g, '-'),
    );
    assert.equal(new Set(names).size, names.length);
});

test('an export stops when the constraints file is missing or is for another Toil', async () => {
    const missing = { 'scripts/toil-constraints.txt': null };
    await assert.rejects(exported(configured(), {}, missing), /Could not fetch toil-constraints\.txt/);
    // A development server answers a missing file with the page of the app.
    const page = { 'scripts/toil-constraints.txt': APP_PAGE };
    await assert.rejects(exported(configured(), {}, page), /Could not fetch toil-constraints\.txt/);
    const stale = { 'scripts/toil-constraints.txt': '# for another release\ntoil==9.5.0\ncwltool==3.2\n' };
    await assert.rejects(
        exported(configured(), {}, stale),
        new RegExp(`toil-constraints\\.txt is not for Toil ${TESTED_TOIL_VERSION.replace(/\./g, '\\.')}`),
    );
});

/* ── Images ───────────────────────────────────────────────────── */

test('with a digest table, the workflow, the tool files and the script name each image by its build', async () => {
    const { files, warnings } = await exported(configured(), { imageDigests: TABLE });
    const steps = stepsOf(files);
    assert.deepEqual(
        Object.entries(steps).map(([id, step]) => [id, pullOf(step)]),
        [
            ['bet_1', `brainlife/fsl@${FSL_LATEST}`],
            ['recon-all', 'freesurfer/freesurfer:7.4.1'],
            ['siena', `brainlife/fsl@${FSL_604}`],
            ['bet_2', `brainlife/fsl@${FSL_LATEST}`],
            ['fast', `brainlife/fsl@${FSL_LATEST}`],
        ],
    );
    assert.equal(pullOf(YAML.load(files['cwl/fsl/bet.cwl'])), `brainlife/fsl@${FSL_LATEST}`);
    assert.equal(pullOf(YAML.load(files['cwl/fsl/fast.cwl'])), `brainlife/fsl@${FSL_LATEST}`);
    assert.equal(pullOf(YAML.load(files['cwl/fsl/siena.cwl'])), `brainlife/fsl@${FSL_604}`);
    assert.equal(pullOf(YAML.load(files['cwl/freesurfer/recon-all.cwl'])), 'freesurfer/freesurfer:7.4.1');
    // The script fetches exactly the references that the CWL names, under the runner's file names.
    const fetched = [...files['run_workflow.sh'].matchAll(/^fetch '([^']+)' '([^']+)'$/gm)].map((m) => [m[1], m[2]]);
    assert.deepEqual(
        fetched,
        [`brainlife/fsl@${FSL_604}`, `brainlife/fsl@${FSL_LATEST}`, 'freesurfer/freesurfer:7.4.1'].map((reference) => [
            sifFileName(reference),
            reference,
        ]),
    );
    // No reference carries a tag and a digest together.
    for (const text of [files['workflows/demo.cwl'], files['run_workflow.sh'], files['cwl/fsl/bet.cwl']]) {
        assert.doesNotMatch(text, /:[A-Za-z0-9_.-]+@sha256:/);
    }
    // The one image without a known build is exported by tag, and the export says so once.
    assert.deepEqual(warnings, [
        'No fixed build is known for freesurfer/freesurfer:7.4.1. Exported by tag: the workflow runs whatever build the tag names when it is downloaded.',
    ]);
    // What niBuild reads back keeps the tag that was picked, not the build.
    const snapshot = JSON.parse(files['nibuild_workspace.json']);
    assert.deepEqual(
        snapshot.nodes.map((node) => node.dockerVersion),
        ['latest', 'latest', '6.0.4', 'latest'],
    );
    assert.doesNotMatch(files['nibuild_workspace.json'], /sha256:/);
});

test('without a digest table, or with an empty one, the export names every image by its tag and warns', async () => {
    const expectedPulls = [
        ['bet_1', 'brainlife/fsl:latest'],
        ['recon-all', 'freesurfer/freesurfer:7.4.1'],
        ['siena', 'brainlife/fsl:6.0.4'],
        ['bet_2', 'brainlife/fsl:latest'],
        ['fast', 'brainlife/fsl:latest'],
    ];
    // The table of this bundle (nothing was injected), and one that was handed in empty.
    for (const options of [undefined, { imageDigests: EMPTY_IMAGE_DIGESTS }]) {
        const { files, warnings } = await exported(configured(), options);
        assert.deepEqual(
            Object.entries(stepsOf(files)).map(([id, step]) => [id, pullOf(step)]),
            expectedPulls,
        );
        assert.equal(pullOf(YAML.load(files['cwl/fsl/siena.cwl'])), 'brainlife/fsl:6.0.4');
        // (The README explains what a reference with "@sha256:" is, whether or not the crate has one.)
        for (const [name, text] of Object.entries(files)) {
            if (name !== 'README.md') assert.doesNotMatch(text, /@sha256:/, name);
        }
        assert.equal(warnings.length, 1);
        assert.match(warnings[0], /^This copy of niBuild has no image digest table \(npm run build writes it\)/);
        assert.match(
            warnings[0],
            /exported by tag: brainlife\/fsl:6\.0\.4, brainlife\/fsl:latest, freesurfer\/freesurfer:7\.4\.1\./,
        );
        const summary = files['workflow_summary.md'];
        assert.equal(summary.match(/\*\*Image:\*\* tag `[^`]+`, not pinned/g).length, 5);
        assert.match(summary, /- \*\*Image builds:\*\* not looked up/);
    }
    // A table that was written but knows nothing of these images: the same export, the other wording.
    const dated = readImageDigests({ generated: '2026-12-01T10:00:00.000Z', images: {} });
    const { warnings } = await exported(configured(), { imageDigests: dated });
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /^No fixed build is known for brainlife\/fsl:6\.0\.4, brainlife\/fsl:latest, freesurfer/);
});

/* ── Resources ────────────────────────────────────────────────── */

test('a step with no memory set anywhere is exported with 4 GB, and the summary says where each value is from', async () => {
    // Nothing set in the workspace at all.
    const plain = await exported(workspace(), { imageDigests: TABLE });
    const requests = (files) =>
        Object.entries(stepsOf(files)).map(([id, step]) => [id, step.requirements?.ResourceRequirement ?? null]);
    assert.deepEqual(requests(plain.files), [
        ['bet_1', { ramMin: 4096 }],
        ['recon-all', null],
        ['siena', null],
        ['bet_2', { ramMin: 4096 }],
        ['fast', { ramMin: 4096 }],
    ]);
    const resourcesLine = (files, index) =>
        nodeLines(files['workflow_summary.md'], index).find((line) => /Resources/.test(line));
    assert.equal(
        resourcesLine(plain.files, 0),
        '- **Resources:** 1 core (CWL default), 4 GB of memory (niBuild baseline)',
    );
    assert.equal(
        resourcesLine(plain.files, 1),
        '- **Resources:** 1 core (asked for by the tool), 7.81 GB of memory (asked for by the tool)',
    );

    const set = await exported(configured(), { imageDigests: TABLE });
    assert.deepEqual(requests(set.files), [
        ['bet_1', { coresMin: 4, ramMin: 8192 }],
        ['recon-all', null],
        ['siena', { ramMin: 4096, coresMin: 2 }],
        ['bet_2', { coresMin: 2, ramMin: 4096 }],
        ['fast', { coresMin: 3, ramMin: 4096 }],
    ]);
    assert.deepEqual(
        [0, 1, 2, 3, 4].map((index) => resourcesLine(set.files, index)),
        [
            '- **Resources:** 4 cores (set on this step), 8 GB of memory (set on this step)',
            '- **Resources:** 1 core (asked for by the tool), 7.81 GB of memory (asked for by the tool)',
            '- **Resources:** 2 cores (default for all steps), 4 GB of memory (asked for by the tool)',
            '- **Resources:** 2 cores (default for all steps), 4 GB of memory (niBuild baseline)',
            '- **Resources:** 3 cores (set on this step), 4 GB of memory (niBuild baseline)',
        ],
    );
    // A tool file whose step states its own request carries its own as a hint, so the step's wins.
    const siena = YAML.load(set.files['cwl/fsl/siena.cwl']);
    assert.deepEqual(siena.hints.ResourceRequirement, { ramMin: 4096 });
    assert.equal(siena.requirements?.ResourceRequirement, undefined);
});

/* ── workflow_summary.md ──────────────────────────────────────── */

test('the summary shows the image behind each node and has a section on execution', async () => {
    const { files } = await exported(configured(), { imageDigests: TABLE });
    const summary = files['workflow_summary.md'];
    // What the summary held before is still there, in the same order.
    assert.deepEqual(nodeLines(summary, 0).slice(0, 3), [
        '- bet (Brain Extraction Tool (BET))',
        '- **Library:** FSL',
        '- **Docker Image:** `brainlife/fsl:latest`',
    ]);
    assert.match(summary, /### Edges\n- bet\.`brain_extraction` → fast\.`input`\n/);
    const imageLine = (index) => nodeLines(summary, index).find((line) => line.startsWith('- **Image:**'));
    assert.equal(
        imageLine(0),
        `- **Image:** tag \`latest\`, pinned to build \`${FSL_LATEST}\` (the build that tag \`6.0.7.22\` also names)`,
    );
    assert.equal(
        imageLine(1),
        '- **Image:** tag `7.4.1`, not pinned: no build was known for this tag, so the workflow runs whatever build the tag names when it is downloaded',
    );
    assert.equal(imageLine(2), `- **Image:** tag \`6.0.4\`, pinned to build \`${FSL_604}\``);

    const section = summary.slice(summary.indexOf('### Execution'));
    assert.ok(summary.indexOf('### Execution') > summary.indexOf('### Edges'));
    for (const line of [
        `- **Runner:** Toil ${TESTED_TOIL_VERSION} (\`toil-cwl-runner\`), with cwltool ${TOIL_PINNED_CWLTOOL}. \`run_workflow.sh\` installs it on the first run, with Python ${MANAGED_PYTHON_VERSION}, where the machine does not have this release.`,
        '- **Container runtime:** Singularity or Apptainer, which has to be on the machine',
        '- **Scheduler:** Slurm: each step is submitted as a job (`--local` runs on one machine without a scheduler)',
        '- **Results folder:** `$SCRATCH/my study`',
        '- **If a previous run did not finish:** continue it (as `--continue` does)',
        '- **Partition:** `short`',
        '- **Account:** `lab-1`',
        '- **Step time limit:** `02:00:00`',
        '- **Default cores:** `2`',
        '- **Default memory:** not set (4 GB for a step whose tool asks for none)',
        '- **Toil options:**\n    - `--retryCount 2`\n    - `--stats`',
        "- **Other Toil arguments:** `--maxLocalJobs 8 --setEnv 'FOO=a b'`",
        '- **Environment variables:**\n    - `APPTAINER_CACHEDIR=/scratch/$USER/cache`',
        '- **Setup commands:**\n\n    ```bash\n    module load apptainer\n    export SITE_TMP=/tmp/$USER\n    ```\n',
        '- **Image builds:** looked up on 2026-12-01 (UTC), when this copy of niBuild was built.',
    ]) {
        assert.ok(section.includes(line), `missing from the Execution section:\n${line}\n\n${section}`);
    }
    assert.match(section, /The settings below were made for one site\./);

    // With nothing set, the section says what applies instead.
    const plain = (await exported(workspace(), { imageDigests: TABLE })).files['workflow_summary.md'];
    for (const line of [
        '- **Results folder:** `results`',
        '- **If a previous run did not finish:** stop and ask (`--continue` continues it, `--fresh` starts over)',
        "- **Partition:** not set (the cluster's default)",
        "- **Account:** not set (the user's default)",
        "- **Step time limit:** not set (the partition's default)",
        '- **Default cores:** not set (1 for a step whose tool asks for none)',
        '- **Toil options:** none',
        '- **Other Toil arguments:** none',
        '- **Environment variables:** none',
        '- **Setup commands:** none',
    ]) {
        assert.ok(plain.includes(line), `missing: ${line}`);
    }
});

/* ── ro-crate-metadata.json ───────────────────────────────────── */

test('the metadata names the runner requirements and the workspace file, and no cluster setting', async () => {
    const { files } = await exported(configured(), { imageDigests: TABLE });
    const metadata = JSON.parse(files['ro-crate-metadata.json']);
    const root = entity(metadata, './')[0];
    const parts = root.hasPart.map((part) => part['@id']);
    // Every file of the crate is a part, and every part but the folder is a file of the crate.
    assert.deepEqual(
        parts.filter((id) => id !== 'data/').sort(),
        Object.keys(files)
            .filter((name) => name !== 'ro-crate-metadata.json')
            .sort(),
    );
    for (const id of parts) assert.equal(entity(metadata, id).length, 1, `${id} is described once`);
    for (const gone of ['slurm.sh', 'pbs.sh', 'sge.sh']) assert.deepEqual(entity(metadata, gone), []);

    // The workspace file, modelled on the entry of nibuild-workflow.json.
    const [workspaceFile] = entity(metadata, 'nibuild_workspace.json');
    assert.equal(workspaceFile['@type'], 'File');
    assert.equal(workspaceFile.encodingFormat, 'application/json');
    assert.match(workspaceFile.name, /niBuild workspace/);
    assert.match(workspaceFile.description, /niBuild reads this file when the crate is uploaded/);

    // The runner and the container runtime: software entities with a name, a url and a version,
    // which the workflow entity names as its requirements.
    const [workflow] = entity(metadata, 'workflows/demo.cwl');
    assert.deepEqual(workflow.softwareRequirements, [{ '@id': '#toil' }, { '@id': '#container-runtime' }]);
    const [toil] = entity(metadata, '#toil');
    assert.equal(toil['@type'], 'SoftwareApplication');
    assert.equal(toil.name, 'Toil');
    assert.equal(toil.version, TESTED_TOIL_VERSION);
    assert.ok(toil.url['@id'].startsWith('https://'));
    const [runtime] = entity(metadata, '#container-runtime');
    assert.equal(runtime['@type'], 'SoftwareApplication');
    assert.match(runtime.name, /Apptainer/);
    assert.match(runtime.name, /Singularity/);
    assert.match(runtime.version, /Apptainer 1\.0 or newer/);
    assert.match(runtime.version, /Singularity 3\.0 or newer/);
    assert.ok(runtime.url['@id'].startsWith('https://'));

    // The run files, with the configured results folder in the description of the script.
    assert.match(entity(metadata, 'run_workflow.sh')[0].description, /folder "\$SCRATCH\/my study"/);
    assert.match(entity(metadata, 'run_workflow.sh')[0].description, /Slurm/);
    assert.match(entity(metadata, 'toil-constraints.txt')[0].description, new RegExp(`Toil ${TESTED_TOIL_VERSION}`));

    // The images, by the reference the crate's CWL names them with.
    const images = metadata['@graph'].filter((item) => String(item['@id']).startsWith('https://hub.docker.com/r/'));
    assert.deepEqual(
        images.map(({ name, version, identifier }) => ({ name, version, identifier })),
        [
            { name: `brainlife/fsl@${FSL_604}`, version: '6.0.4', identifier: FSL_604 },
            { name: `brainlife/fsl@${FSL_LATEST}`, version: 'latest', identifier: FSL_LATEST },
            { name: 'freesurfer/freesurfer:7.4.1', version: '7.4.1', identifier: undefined },
        ],
    );

    // Nothing about the cluster or the steps' resources: that is in the summary and the script.
    const text = files['ro-crate-metadata.json'];
    for (const setting of [
        'short',
        'lab-1',
        '02:00:00',
        'APPTAINER_CACHEDIR',
        'module load',
        'retryCount',
        'coresMin',
        'ramMin',
    ]) {
        assert.equal(text.includes(setting), false, `the metadata mentions ${setting}`);
    }

    // The workspace file itself carries the execution settings, as niBuild saves them.
    assert.deepEqual(JSON.parse(files['nibuild_workspace.json']).execution, executionToSave(EXECUTION));
    assert.equal('execution' in JSON.parse((await exported(workspace())).files['nibuild_workspace.json']), false);
});

/* ── Back into the editor ─────────────────────────────────────── */

test('a crate that is imported again gives back the settings, the step resources and the picked tags', async () => {
    const graph = configured();
    const first = await exported(graph, { imageDigests: TABLE });
    loadTools(WORKSPACE_TOOLS);
    const imported = await importROCrate(first.bytes);
    assert.equal(imported.name, 'demo');
    assert.deepEqual(imported.execution, executionToSave(EXECUTION));
    for (const key of ['resultsDir', 'onUnfinishedRun']) assert.equal(imported.execution[key], EXECUTION[key], key);

    const data = (id) => imported.nodes.find((node) => node.id === id).data;
    assert.deepEqual(data('n1').resources, { cores: 4, memoryGB: 8 });
    assert.equal(data('n2').resources, undefined);
    assert.deepEqual(data('n4').internalNodes.find((step) => step.id === 'i2').resources, { cores: 3 });
    // The workspace keeps the tag that was picked. The build it stood for is in the workflow files.
    assert.equal(data('n1').dockerVersion, 'latest');
    assert.equal(data('n3').dockerVersion, '6.0.4');

    // What was imported exports as the same crate.
    const second = await exported({ ...imported }, { imageDigests: TABLE });
    assert.deepEqual(Object.keys(second.files).sort(), Object.keys(first.files).sort());
    for (const name of Object.keys(first.files)) assert.equal(second.files[name], first.files[name], name);
    assert.deepEqual(second.warnings, first.warnings);
});

/* ── README content ─────────────────────────────────────────────── */

/** Extract all Markdown link anchors (](#...)) from a README. */
const extractAnchors = (readme) => {
    const anchors = [];
    for (const m of readme.matchAll(/\]\(#([^)]+)\)/g)) anchors.push(m[1]);
    return anchors;
};

/** Extract heading slugs from a Markdown document. */
const headingSlugs = (readme) =>
    [...readme.matchAll(/^#{1,6}\s+(.+)$/gm)].map(([, text]) =>
        text
            .toLowerCase()
            .replace(/[^a-z0-9 -]/g, '')
            .replace(/\s+/g, '-'),
    );

test('the README is the static bundle README with the diagram', async () => {
    const { files } = await exported(configured(), { imageDigests: TABLE });
    const readme = files['README.md'];
    assert.ok(readme.includes('run_workflow.sh'), 'README mentions the run script');
    assert.ok(readme.includes('--prepare'), 'README documents --prepare');
    assert.ok(readme.includes('--continue'), 'README documents --continue');
    assert.ok(readme.includes('--outdir'), 'README documents --outdir');
    assert.ok(readme.includes('images/output_skeleton.svg'), 'README references the bundled diagram');
    assert.ok(files['images/output_skeleton.svg'], 'diagram SVG is in the crate');
});

test('every in-page link in the README resolves to a heading', async () => {
    const { files } = await exported(configured(), { imageDigests: TABLE });
    const readme = files['README.md'];
    const anchors = extractAnchors(readme);
    const slugs = new Set(headingSlugs(readme));
    for (const anchor of anchors) {
        assert.ok(slugs.has(anchor), `link #${anchor} resolves to a heading`);
    }
});
