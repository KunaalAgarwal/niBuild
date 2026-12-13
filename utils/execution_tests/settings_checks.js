// Checks of the execution settings (the Execution tab): validation, the cores
// and memory written into the workflow, the rows of the Changes tab and the
// exported scripts. Run through test_settings.mjs, from the repository root.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import YAML from 'js-yaml';

import {
    TOIL_OPTIONS,
    executionChanges,
    executionToSave,
    findToilOption,
    gbToMiB,
    leaderJobSettings,
    mibToGB,
    moveResourceRequirementToHints,
    normalizeExecution,
    normalizeResources,
    parseSetting,
    runScriptSections,
    shellWords,
    stepCores,
    stepResourceRequirement,
    toilOptionValue,
    toolOwnRequest,
} from '../../src/utils/executionSettings.js';
import { generatePbs, generateRunWorkflowSh, generateSge, generateSlurmSh } from '../../src/utils/workflowTemplates.js';
import { TOOL_ANNOTATIONS } from '../../src/utils/toolAnnotations.js';
import { _injectParsedForTest, _parseCWLDocumentForTest } from '../../src/utils/cwlParser.js';
import { invalidateMergeCache } from '../../src/utils/toolRegistry.js';
import { buildCWLWorkflowObject } from '../../src/hooks/buildWorkflow.js';
import {
    computeWorkflowDiff,
    hasUnsavedChanges,
    serializeEdges,
    serializeNodes,
} from '../../src/utils/workflowDiff.js';

/* ── Single values ────────────────────────────────────────────── */

test('a setting is read from what was typed: a value, nothing, or what is wrong with it', () => {
    const valid = [
        ['cores', '', undefined],
        ['cores', '  4 ', 4],
        ['cores', 4, 4],
        ['memoryGB', '0.5', 0.5],
        ['memoryGB', '.25', 0.25],
        ['memoryGB', '4.', 4],
        ['time', '12:00:00', '12:00:00'],
        ['time', '2:30:00', '02:30:00'],
        ['time', '100:00:00', '100:00:00'],
        ['name', 'short', 'short'],
        ['name', 'gpu,short', 'gpu,short'],
        ['name', 'all.q@node1', 'all.q@node1'],
    ];
    for (const [kind, input, value] of valid) {
        assert.deepEqual(parseSetting(kind, input), { value }, `${kind} ${JSON.stringify(input)}`);
    }
    const invalid = {
        cores: ['0', '1.5', '-2', '2000', '1e2', 'four'],
        memoryGB: ['0', '0.0001', '4G', 'abc', '1e3', '-1'],
        time: ['00:00:00', '12:00', '1-00:00:00', '12:60:00'],
        // Nothing that a shell or a scheduler directive would read as more than one word
        name: ['a b', '-q', 'a;rm', 'a$b', 'a"b', "a'b", 'a`b`'],
    };
    for (const [kind, inputs] of Object.entries(invalid)) {
        for (const input of inputs) {
            assert.equal(typeof parseSetting(kind, input).error, 'string', `${kind} ${JSON.stringify(input)}`);
        }
    }
});

test('stored settings keep what is valid and complete, and nothing else', () => {
    assert.deepEqual(normalizeResources(undefined), {});
    assert.deepEqual(normalizeResources([1, 2]), {});
    assert.deepEqual(normalizeResources({ cores: '4', memoryGB: 'abc' }), { cores: 4 });
    assert.deepEqual(normalizeResources({ cores: 0, memoryGB: 8 }), { memoryGB: 8 });

    assert.deepEqual(normalizeExecution(undefined), {});
    assert.deepEqual(
        normalizeExecution({ stepCores: '', partition: '  ', setup: '\n\n', env: [], toilOptions: [], extraArgs: ' ' }),
        {},
    );
    const settings = normalizeExecution({
        stepCores: 2,
        stepMemoryGB: '4',
        partition: 'short',
        account: 'lab 1',
        leaderTime: '48:00:00',
        leaderMemoryGB: 8,
        stepTime: '2:00:00',
        parallelEnv: 'smp',
        setup: '\nmodule load apptainer  \nsource ~/toil-env/bin/activate\n\n',
        env: [
            { name: 'A', value: '1' },
            { name: '', value: 'no name yet' },
            { name: 'B', value: '' },
            { name: 'A', value: '2' },
            { name: '1bad', value: 'x' },
            { name: 'C', value: 'two\nlines' },
        ],
        toilOptions: [
            { flag: '--retryCount', value: ' 2 ' },
            { flag: '--stats', value: true },
            { flag: '--maxCores', value: '' },
            { flag: 'bad', value: 'x' },
            { flag: '--retryCount', value: '3' },
        ],
        extraArgs: ' --foo bar ',
        somethingElse: 1,
    });
    assert.deepEqual(settings, {
        stepCores: 2,
        stepMemoryGB: 4,
        partition: 'short',
        leaderTime: '48:00:00',
        leaderMemoryGB: 8,
        stepTime: '02:00:00',
        parallelEnv: 'smp',
        setup: 'module load apptainer\nsource ~/toil-env/bin/activate',
        env: [
            { name: 'A', value: '2' },
            { name: 'B', value: '' },
        ],
        toilOptions: [
            { flag: '--retryCount', value: '3' },
            { flag: '--stats', value: true },
        ],
        extraArgs: '--foo bar',
    });
    assert.deepEqual(normalizeExecution(settings), settings, 'normalizing twice changes nothing');
    assert.deepEqual(normalizeExecution({ extraArgs: "--foo 'open" }), {}, 'an open quote is left out');
    assert.equal(executionToSave({ partition: '' }), undefined);
    assert.deepEqual(executionToSave({ partition: 'x' }), { partition: 'x' });
});

test('a Toil option takes the kind of value that Toil gives it', () => {
    // --stats is a switch, --writeLogsFromAllJobs takes True or False, --retryCount a value.
    assert.equal(findToilOption('--stats').type, 'switch');
    assert.deepEqual(findToilOption('--writeLogsFromAllJobs').choices, ['True', 'False']);
    assert.equal(findToilOption('--retryCount').type, 'value');

    assert.equal(toilOptionValue({ flag: '--stats', value: true }), true);
    assert.equal(toilOptionValue({ flag: '--stats', value: 'True' }), true);
    assert.equal(toilOptionValue({ flag: '--stats', value: 'False' }), undefined);
    assert.equal(toilOptionValue({ flag: '--stats', value: '' }), undefined);

    assert.equal(toilOptionValue({ flag: '--writeLogsFromAllJobs', value: 'True' }), 'True');
    assert.equal(toilOptionValue({ flag: '--writeLogsFromAllJobs', value: 'false' }), 'False');
    // What a switch stores: bare "--writeLogsFromAllJobs" would make Toil stop with "expected one argument".
    assert.equal(toilOptionValue({ flag: '--writeLogsFromAllJobs', value: true }), 'True');
    assert.equal(toilOptionValue({ flag: '--writeLogsFromAllJobs', value: 'maybe' }), undefined);
    assert.equal(toilOptionValue({ flag: '--logLevel', value: 'debug' }), 'Debug');

    assert.equal(toilOptionValue({ flag: '--retryCount', value: ' 2 ' }), '2');
    assert.equal(toilOptionValue({ flag: '--retryCount', value: true }), undefined);
    assert.equal(toilOptionValue({ flag: '--retryCount', value: 'two\nlines' }), undefined);

    // A flag that the list does not have keeps what it was given.
    assert.equal(toilOptionValue({ flag: '--notListed', value: true }), true);
    assert.equal(toilOptionValue({ flag: '--notListed', value: 'x' }), 'x');
    assert.equal(toilOptionValue({ flag: '--notListed', value: '' }), undefined);

    assert.match(
        runScriptSections({ toilOptions: [{ flag: '--writeLogsFromAllJobs', value: true }] }).toilOptions,
        /\n {2}"--writeLogsFromAllJobs=True"\n/,
    );
});

test("the option list holds Toil's options in a form the tab can use", () => {
    assert.ok(TOIL_OPTIONS.length > 100);
    assert.equal(new Set(TOIL_OPTIONS.map((option) => option.flag)).size, TOIL_OPTIONS.length, 'no flag twice');
    for (const option of TOIL_OPTIONS) {
        assert.match(option.flag, /^--[A-Za-z][A-Za-z0-9-]*$/);
        assert.ok(['switch', 'choice', 'value'].includes(option.type), option.flag);
        assert.ok(option.help.length > 0, option.flag);
        assert.equal(option.type === 'choice', Array.isArray(option.choices) && option.choices.length > 0, option.flag);
        if (option.multiple) assert.equal(option.type, 'value', option.flag);
    }
    // What the exported scripts decide themselves is not offered.
    for (const flag of ['--jobStore', '--singularity', '--no-container', '--batchSystem', '--restart', '--help']) {
        assert.equal(findToilOption(flag), null, flag);
    }
    assert.equal(findToilOption('--workDir').type, 'value');
    assert.equal(findToilOption('--preserve-environment').multiple, true);
    assert.equal(findToilOption('--setEnv').repeatable, true);
});

/* ── Command-line text ────────────────────────────────────────── */

test('extra arguments are split like a shell would, into words that are safe in the script', () => {
    const cases = [
        ['', []],
        ['  ', []],
        ['--a b', ['"--a"', '"b"']],
        ['--a="x y" z', ['"--a=x y"', '"z"']],
        ["--a 'x $HOME y'", ['"--a"', '"x \\$HOME y"']],
        ['--a "$HOME/x"', ['"--a"', '"$HOME/x"']],
        ['--a $HOME/x', ['"--a"', '"$HOME/x"']],
        ['--a \\$HOME', ['"--a"', '"\\$HOME"']],
        ['--a ~/logs ~ x~y a=~/b', ['"--a"', '"$HOME/logs"', '"$HOME"', '"x~y"', '"a=~/b"']],
        ["--a '~/logs'", ['"--a"', '"~/logs"']],
        ['--a ""', ['"--a"', '""']],
        ['a`b` "c`d`"', ['"a\\`b\\`"', '"c\\`d\\`"']],
        ['a\\ b', ['"a b"']],
        ['"a\\"b"', ['"a\\"b"']],
        ["'open", null],
        ['"open', null],
        ['trailing\\', null],
    ];
    for (const [text, words] of cases) assert.deepEqual(shellWords(text), words, JSON.stringify(text));
});

/* ── Cores and memory of a step ───────────────────────────────── */

test('a step asks for its own value, else what its tool asks for, else the default for all steps', () => {
    const request = stepResourceRequirement;
    assert.equal(request(undefined, null, undefined), null);
    assert.deepEqual(request({ cores: 3, memoryGB: 3 }, null, {}), { coresMin: 3, ramMin: 3072 });
    assert.deepEqual(request({ cores: 3 }, null, {}), { coresMin: 3 }, 'memory is left to the CWL default');
    assert.deepEqual(request({}, null, { stepCores: 2, stepMemoryGB: 2 }), { coresMin: 2, ramMin: 2048 });
    assert.deepEqual(request({ cores: 3 }, null, { stepCores: 2, stepMemoryGB: 2 }), { coresMin: 3, ramMin: 2048 });
    assert.deepEqual(request({ memoryGB: 0.3 }, null, {}), { ramMin: 307 });
    assert.deepEqual(
        request({ cores: 'many', memoryGB: 1 }, null, {}),
        { ramMin: 1024 },
        'an unusable value is skipped',
    );

    const hinted = { requirement: { ramMin: 4096, coresMin: 1 }, strict: false };
    assert.equal(request({}, hinted, {}), null, "the tool's own request stands");
    assert.equal(request({}, hinted, { stepCores: 2, stepMemoryGB: 2 }), null, 'defaults do not replace it');
    assert.equal(request({ cores: 1, memoryGB: 4 }, hinted, {}), null, 'the same values need no line');
    // CWL replaces a tool's request as a whole, so the step's has to carry the rest over.
    assert.deepEqual(request({ cores: 3 }, hinted, { stepMemoryGB: 2 }), { ramMin: 4096, coresMin: 3 });
    assert.deepEqual(request({ memoryGB: 1 }, hinted, {}), { ramMin: 1024, coresMin: 1 });
    assert.deepEqual(hinted.requirement, { ramMin: 4096, coresMin: 1 }, "the tool's own object is not changed");

    const memoryOnly = { requirement: { ramMin: 4096 }, strict: true };
    assert.deepEqual(request({}, memoryOnly, { stepCores: 2 }), { ramMin: 4096, coresMin: 2 });
    assert.equal(request({}, memoryOnly, { stepMemoryGB: 2 }), null);

    const withMaximum = { requirement: { coresMin: 1, coresMax: 2, ramMin: 1024, ramMax: 2048, tmpdirMin: 500 } };
    assert.deepEqual(
        request({ cores: 4, memoryGB: 1.5 }, withMaximum, {}),
        { coresMin: 4, ramMin: 1536, ramMax: 2048, tmpdirMin: 500 },
        'a maximum below the new minimum is dropped, the rest is kept',
    );
    const maximumOnly = { requirement: { coresMax: 8 } };
    assert.deepEqual(request({}, maximumOnly, { stepCores: 2, stepMemoryGB: 1 }), { coresMax: 8, ramMin: 1024 });
    const expression = { requirement: { coresMin: '$(inputs.threads)', ramMin: 1024 } };
    assert.equal(request({}, expression, { stepCores: 2 }), null, 'an expression counts as the tool asking');
    assert.deepEqual(request({ cores: 2 }, expression, {}), { coresMin: 2, ramMin: 1024 });

    assert.deepEqual(toolOwnRequest(null), { cores: undefined, ramMiB: undefined });
    assert.deepEqual(toolOwnRequest({ requirement: { coresMax: 8, ramMin: 100 } }), { cores: 8, ramMiB: 100 });
    assert.equal(stepCores(undefined, null), 1);
    assert.equal(stepCores(undefined, { requirement: { coresMin: 4 } }), 4);
    assert.equal(stepCores({ coresMin: 2 }, { requirement: { coresMin: 4 } }), 2);
    assert.equal(
        stepCores({ ramMin: 100 }, { requirement: { coresMin: 4 } }),
        1,
        "the step's request replaces the tool's",
    );
    assert.equal(stepCores(undefined, expression), Infinity);
    assert.equal(mibToGB(4096), 4);
    assert.equal(mibToGB(8000), 7.81);
    assert.equal(gbToMiB(0.25), 256);
});

test("a tool's own request moves from requirements to hints, where a step can override it", () => {
    const moved = (doc) => {
        moveResourceRequirementToHints(doc);
        return doc;
    };
    assert.deepEqual(
        moved({
            requirements: { ResourceRequirement: { ramMin: 4096 }, InlineJavascriptRequirement: {} },
            hints: { DockerRequirement: { dockerPull: 'x' } },
        }),
        {
            requirements: { InlineJavascriptRequirement: {} },
            hints: { DockerRequirement: { dockerPull: 'x' }, ResourceRequirement: { ramMin: 4096 } },
        },
    );
    assert.deepEqual(moved({ requirements: { ResourceRequirement: { ramMin: 4096 } } }), {
        hints: { ResourceRequirement: { ramMin: 4096 } },
    });
    assert.deepEqual(
        moved({
            requirements: [{ class: 'ResourceRequirement', ramMin: 1 }, { class: 'X' }],
            hints: [{ class: 'DockerRequirement', dockerPull: 'x' }],
        }),
        {
            requirements: [{ class: 'X' }],
            hints: [
                { class: 'DockerRequirement', dockerPull: 'x' },
                { class: 'ResourceRequirement', ramMin: 1 },
            ],
        },
    );
    assert.deepEqual(moved({ requirements: [{ class: 'ResourceRequirement', ramMin: 1 }] }), {
        hints: { ResourceRequirement: { ramMin: 1 } },
    });
    assert.deepEqual(moved({ hints: { ResourceRequirement: { ramMin: 1 } } }), {
        hints: { ResourceRequirement: { ramMin: 1 } },
    });
    assert.deepEqual(moved({ inputs: {} }), { inputs: {} });
});

/* ── The workflow that is built ───────────────────────────────── */

/** Make the tools' CWL files known to the registry, as the app does when it starts. */
function loadTools(labels) {
    for (const label of labels) {
        const { cwlPath } = TOOL_ANNOTATIONS[label];
        const doc = YAML.load(fs.readFileSync(path.join('public', cwlPath), 'utf8'));
        _injectParsedForTest(cwlPath, _parseCWLDocumentForTest(doc, cwlPath));
    }
    invalidateMergeCache();
}

const canvasNode = (id, label, data = {}) => ({
    id,
    type: 'default',
    position: { x: 0, y: 0 },
    data: { label, isDummy: false, parameters: {}, dockerVersion: 'latest', ...data },
});
const innerNode = (id, label, extra = {}) => ({
    id,
    label,
    isDummy: false,
    parameters: {},
    dockerVersion: 'latest',
    position: { x: 0, y: 0 },
    ...extra,
});
const innerEdges = [
    {
        id: 'ie1',
        source: 'i1',
        target: 'i2',
        data: { mappings: [{ sourceOutput: 'brain_extraction', targetInput: 'input' }] },
    },
];
/** bet, recon-all, siena and a custom node "Prep" that runs bet and then fast. */
const workspace = ({ resources = {}, execution } = {}) => ({
    name: 'demo',
    execution,
    nodes: [
        canvasNode('n1', 'bet', { resources: resources.bet }),
        canvasNode('n2', 'recon-all', { resources: resources.reconAll }),
        canvasNode('n3', 'siena', { resources: resources.siena }),
        canvasNode('n4', 'Prep', {
            isCustomWorkflow: true,
            customWorkflowId: 'cn1',
            internalNodes: [innerNode('i1', 'bet'), innerNode('i2', 'fast', { resources: resources.prepFast })],
            internalEdges: innerEdges,
            boundaryNodes: { firstNonDummy: 'bet', lastNonDummy: 'fast' },
        }),
    ],
    edges: [],
});
const savedFrom = (ws) => ({
    nodes: serializeNodes(ws.nodes),
    edges: serializeEdges(ws.edges),
    execution: executionToSave(ws.execution),
});

test('the built workflow carries each step request, also for the steps inside a custom node', () => {
    loadTools(['bet', 'fast', 'siena', 'recon-all']);
    const requests = (ws) => {
        const { wf } = buildCWLWorkflowObject(ws);
        return Object.values(wf.steps).map((step) => [
            path.basename(step.run, '.cwl'),
            step.requirements?.ResourceRequirement ?? null,
        ]);
    };
    assert.deepEqual(requests(workspace()), [
        ['bet', null],
        ['recon-all', null],
        ['siena', null],
        ['bet', null],
        ['fast', null],
    ]);
    const set = workspace({
        resources: {
            bet: { cores: 4, memoryGB: 8 },
            reconAll: { memoryGB: 'abc' },
            siena: { memoryGB: 6 },
            prepFast: { cores: 3 },
        },
        execution: { stepCores: 2, stepMemoryGB: 4 },
    });
    assert.deepEqual(requests(set), [
        ['bet', { coresMin: 4, ramMin: 8192 }],
        // recon-all asks for 1 core and 8000 MiB in its own file, and the unusable value is skipped.
        ['recon-all', null],
        // siena asks for 4096 MiB itself: the memory is the step's, the cores are the default.
        ['siena', { ramMin: 6144, coresMin: 2 }],
        ['bet', { coresMin: 2, ramMin: 4096 }],
        ['fast', { coresMin: 3, ramMin: 4096 }],
    ]);
});

/* ── Changes tab ──────────────────────────────────────────────── */

test('execution settings are compared with the saved workflow by what they mean', () => {
    assert.deepEqual(executionChanges(undefined, undefined), []);
    assert.deepEqual(executionChanges(undefined, {}), []);
    assert.deepEqual(executionChanges({ partition: 'a' }, { partition: 'a', stepCores: '', account: 'not valid' }), []);
    assert.deepEqual(executionChanges({ stepTime: '2:00:00' }, { stepTime: '02:00:00' }), []);
    assert.deepEqual(
        executionChanges(
            {
                env: [
                    { name: 'A', value: '1' },
                    { name: 'B', value: '2' },
                ],
            },
            {
                env: [
                    { name: 'B', value: '2' },
                    { name: 'A', value: '1' },
                ],
            },
        ),
        [],
        'the order of the variables does not matter',
    );
    assert.deepEqual(
        executionChanges(
            { toilOptions: [{ flag: '--doubleMem', value: true }] },
            { toilOptions: [{ flag: '--doubleMem', value: 'True' }] },
        ),
        [],
    );
    assert.deepEqual(executionChanges({ stepCores: 2 }, { stepCores: 4 }), [
        { property: 'stepCores', displayName: 'Default Cores', saved: 2, current: 4 },
    ]);
    assert.deepEqual(executionChanges({ setup: 'a\nb' }, {}), [
        { property: 'setup', displayName: 'Setup Commands', saved: ['a', 'b'], current: null },
    ]);
    assert.deepEqual(
        executionChanges(
            {
                env: [
                    { name: 'A', value: '1' },
                    { name: 'B', value: '2' },
                ],
            },
            {
                env: [
                    { name: 'A', value: '9' },
                    { name: 'C', value: '' },
                ],
            },
        ),
        [
            {
                property: 'env',
                displayName: 'Environment',
                subChanges: [
                    { key: 'A', saved: '1', current: '9' },
                    { key: 'B', saved: '2', current: null },
                    { key: 'C', saved: null, current: '(empty)' },
                ],
            },
        ],
    );
    assert.deepEqual(
        executionChanges(
            { toilOptions: [{ flag: '--stats', value: true }] },
            { toilOptions: [{ flag: '--retryCount', value: '2' }] },
        ),
        [
            {
                property: 'toilOptions',
                displayName: 'Toil Options',
                subChanges: [
                    { key: '--stats', saved: 'on', current: null },
                    { key: '--retryCount', saved: null, current: '2' },
                ],
            },
        ],
    );
    assert.deepEqual(executionChanges({}, { extraArgs: '--x 1' }), [
        { property: 'extraArgs', displayName: 'Other Toil Arguments', saved: null, current: '--x 1' },
    ]);
});

test('a workspace differs from its saved workflow when a usable execution setting differs', () => {
    loadTools(['bet', 'fast', 'siena', 'recon-all']);
    const saved = savedFrom(workspace());
    assert.equal(hasUnsavedChanges(workspace(), saved), false);
    assert.equal(computeWorkflowDiff(saved, workspace()).hasDifferences, false);

    // Still being typed, or not usable: nothing to save yet.
    const unfinished = workspace({
        resources: { bet: { cores: 'many' } },
        execution: { partition: 'two words', toilOptions: [{ flag: '--maxDisk', value: '' }] },
    });
    assert.equal(hasUnsavedChanges(unfinished, saved), false);

    const changed = workspace({
        resources: { bet: { cores: 4, memoryGB: 8 }, prepFast: { cores: 3 } },
        execution: { partition: 'short' },
    });
    assert.equal(hasUnsavedChanges(changed, saved), true);
    const diff = computeWorkflowDiff(saved, changed);
    assert.equal(diff.hasDifferences, true);
    assert.deepEqual(diff.execution, [
        { property: 'partition', displayName: 'Partition or Queue', saved: null, current: 'short' },
    ]);
    assert.deepEqual(
        diff.nodes.modified.map((node) => node.name),
        ['bet', 'Prep'],
    );
    const [resources] = diff.nodes.modified[0].changes;
    assert.equal(resources.property, 'resources');
    assert.equal(resources.displayName, 'Resources');
    assert.deepEqual(resources.subChanges, [
        { key: 'cores', saved: null, current: 4 },
        { key: 'memoryGB', saved: null, current: 8 },
    ]);

    // Saving takes the settings over; after that nothing differs.
    const savedAgain = savedFrom(changed);
    assert.deepEqual(savedAgain.execution, { partition: 'short' });
    assert.deepEqual(savedAgain.nodes[0].resources, { cores: 4, memoryGB: 8 });
    assert.deepEqual(savedAgain.nodes[3].internalNodes[1].resources, { cores: 3 });
    assert.equal(hasUnsavedChanges(changed, savedAgain), false);
    // Only the execution settings differ.
    assert.equal(hasUnsavedChanges({ ...changed, execution: { partition: 'long' } }, savedAgain), true);
});

/* ── Exported scripts ─────────────────────────────────────────── */

const FULL = {
    stepCores: 2,
    partition: 'short',
    account: 'lab-1',
    leaderTime: '48:00:00',
    leaderMemoryGB: 2.5,
    stepTime: '2:00:00',
    parallelEnv: 'threaded',
    setup: 'module load apptainer\nsource ~/toil-env/bin/activate',
    env: [{ name: 'APPTAINER_CACHEDIR', value: '/scratch/$USER/cache' }],
    toilOptions: [
        { flag: '--retryCount', value: '2' },
        { flag: '--stats', value: true },
        { flag: '--writeLogs', value: '~/toil logs' },
        { flag: '--preserve-environment', value: 'HOME  USER' },
    ],
    extraArgs: "--maxLocalJobs 8 --setEnv 'FOO=a b'",
};
const runScript = (execution, options) =>
    generateRunWorkflowSh('demo', [{ name: 'bet_input', type: 'File' }], ['brainlife/fsl:latest'], execution, options);

test('the scheduler scripts take the job settings', () => {
    assert.deepEqual(leaderJobSettings(null), {
        time: '12:00:00',
        hasOwnTime: false,
        memory: { slurm: '4G', pbs: '4gb', sge: '4G' },
        partition: null,
        account: null,
        parallelEnv: 'smp',
        hasSetup: false,
    });
    const directives = (script, prefix) => script.split('\n').filter((line) => line.startsWith(prefix));

    const slurm = directives(generateSlurmSh('demo', FULL), '#SBATCH');
    for (const line of ['--time=48:00:00', '--mem=2560M', '--partition=short', '--account=lab-1']) {
        assert.ok(slurm.includes(`#SBATCH ${line}`), line);
    }
    const pbs = directives(generatePbs('demo', FULL), '#PBS');
    for (const line of ['-l walltime=48:00:00', '-l mem=2560mb', '-q short', '-A lab-1']) {
        assert.ok(pbs.includes(`#PBS ${line}`), line);
    }
    const sge = directives(generateSge('demo', FULL), '#$');
    for (const line of ['-l h_rt=48:00:00', '-l h_vmem=2560M', '-pe threaded 1', '-q short', '-P lab-1']) {
        assert.ok(sge.includes(`#$ ${line}`), line);
    }
    // Without settings the partition and account lines stay switched off, for the user to fill in.
    const plain = generateSlurmSh('demo');
    assert.match(plain, /^#SBATCH --time=12:00:00$/m);
    assert.match(plain, /^#SBATCH --mem=4G$/m);
    assert.match(plain, /^##SBATCH --partition=CHANGE_ME$/m);
    assert.doesNotMatch(generateSlurmSh('demo', FULL), /CHANGE_ME/);
    assert.equal(generateSlurmSh('demo', { stepCores: 2 }), plain, 'settings for other files change nothing here');
});

test('run_workflow.sh runs the setup, exports the variables and passes the Toil options', () => {
    const plain = runScript(null);
    assert.doesNotMatch(plain, /Execution tab|toil_options/);
    assert.equal(runScript({}), plain);
    assert.equal(runScript({ leaderTime: '48:00:00', account: 'not valid' }), plain);
    assert.deepEqual(runScriptSections(null), { setup: '', toilOptions: '', schedulers: '' });

    const script = runScript(FULL, { maxStepCores: 4 });
    const position = (text) => {
        const index = script.indexOf(text);
        assert.notEqual(index, -1, `missing: ${text}`);
        return index;
    };
    // The setup has to come before the first use of singularity and of toil-cwl-runner.
    const setup = position('set +eu\nmodule load apptainer\nsource ~/toil-env/bin/activate\nset -eu\n');
    const variables = position('export APPTAINER_CACHEDIR="/scratch/$USER/cache"\n');
    assert.ok(setup < variables && variables < position('if ! command -v singularity'));
    position(
        [
            'toil_options=(',
            '  "--retryCount=2"',
            '  --stats',
            '  "--writeLogs=$HOME/toil logs"',
            '  --preserve-environment',
            '  "HOME"',
            '  "USER"',
            '  "--maxLocalJobs"',
            '  "8"',
            '  "--setEnv"',
            '  "FOO=a b"',
            ')',
        ].join('\n'),
    );
    // Options of the script, then the baked ones, then the job store, then the command line.
    position(
        [
            'toil-cwl-runner --singularity \\',
            '  --workDir "$WORK_DIR" \\',
            '  --outdir "$BUNDLE_DIR/results" \\',
            '  "${toil_options[@]}" \\',
            '  --jobStore "$JOB_STORE" \\',
            '  "$@" \\',
        ].join('\n'),
    );
    // What Toil reads from the environment for the step jobs, by batch system.
    position('    export TOIL_SLURM_PARTITION="${TOIL_SLURM_PARTITION:-short}"\n');
    position('    export TOIL_SLURM_TIME="${TOIL_SLURM_TIME:-02:00:00}"\n');
    position('    export TOIL_SLURM_ARGS="--account=lab-1${TOIL_SLURM_ARGS:+ $TOIL_SLURM_ARGS}"\n');
    position('    export TOIL_TORQUE_ARGS="-q short -A lab-1${TOIL_TORQUE_ARGS:+ $TOIL_TORQUE_ARGS}"\n');
    position('    export TOIL_TORQUE_REQS="walltime=02:00:00${TOIL_TORQUE_REQS:+,$TOIL_TORQUE_REQS}"\n');
    position(
        '    export TOIL_GRIDENGINE_ARGS="-q short -P lab-1 -l h_rt=02:00:00${TOIL_GRIDENGINE_ARGS:+ $TOIL_GRIDENGINE_ARGS}"\n',
    );
    position('    export TOIL_GRIDENGINE_PE="${TOIL_GRIDENGINE_PE:-threaded}"\n');
    position('for arg in "${toil_options[@]}" "$@"; do');

    // Grid Engine starts a step with more than one core only in a parallel environment.
    const manyCores = runScriptSections({}, { maxStepCores: 4 }).schedulers;
    assert.match(manyCores, /grid_engine\)\n {4}export TOIL_GRIDENGINE_PE="\$\{TOIL_GRIDENGINE_PE:-smp\}"\n/);
    assert.doesNotMatch(manyCores, /slurm\)|torque\)/);
    assert.match(manyCores, /for arg in "\$@"; do/);
    assert.equal(runScriptSections({}, { maxStepCores: 1 }).schedulers, '');

    // Toil refuses --account in both TOIL_SLURM_ARGS and --slurmArgs: the account travels with the option.
    const ownSlurmArgs = runScriptSections({
        account: 'lab-1',
        toilOptions: [{ flag: '--slurmArgs', value: '--qos=fast' }],
    });
    assert.match(ownSlurmArgs.toilOptions, /"--slurmArgs=--account=lab-1 --qos=fast"/);
    assert.doesNotMatch(ownSlurmArgs.schedulers, /TOIL_SLURM_ARGS/);
});

test('every exported script is valid bash, with and without settings', (t) => {
    if (spawnSync('bash', ['--version']).error) return t.skip('bash is not available');
    const scripts = (execution) => ({
        'run_workflow.sh': runScript(execution, { maxStepCores: 4 }),
        'slurm.sh': generateSlurmSh('demo', execution),
        'pbs.sh': generatePbs('demo', execution),
        'sge.sh': generateSge('demo', execution),
    });
    for (const [label, execution] of [
        ['no settings', null],
        ['all settings', FULL],
    ]) {
        for (const [name, text] of Object.entries(scripts(execution))) {
            const check = spawnSync('bash', ['-n'], { input: text, encoding: 'utf8' });
            assert.equal(check.status, 0, `${name} with ${label}: ${check.stderr}`);
        }
    }
});
