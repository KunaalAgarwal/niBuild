// Checks of the execution settings (the Execution tab): validation, the cores
// and memory written into the workflow, the rows of the Changes tab and the
// text of the exported run_workflow.sh. What that script does when it runs is
// checked in script_checks.js. Run through test_settings.mjs, from the
// repository root.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import {
    BASELINE_STEP_MEMORY_GB,
    EXECUTION_FIELDS,
    TOIL_OPTIONS,
    executionChanges,
    executionProblems,
    executionToSave,
    findToilOption,
    gbToMiB,
    mibToGB,
    moveResourceRequirementToHints,
    normalizeExecution,
    normalizeResources,
    parseSetting,
    resourceProblems,
    runScriptSections,
    shellWords,
    stepResourceRequirement,
    stepResources,
    toilOptionValue,
    toolOwnRequest,
} from '../../src/utils/executionSettings.js';
import { generateRunWorkflowSh } from '../../src/utils/workflowTemplates.js';
import { buildCWLWorkflowObject } from '../../src/hooks/buildWorkflow.js';
import {
    computeWorkflowDiff,
    hasUnsavedChanges,
    serializeEdges,
    serializeNodes,
} from '../../src/utils/workflowDiff.js';
import { WORKSPACE_TOOLS, loadTools, workspace } from './_fixtures.js';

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
        ['path', '  out put ', 'out put'],
        ['path', '$SCRATCH/~results', '$SCRATCH/~results'],
        ['unfinishedRun', 'restart', 'restart'],
        ['unfinishedRun', 'fresh', 'fresh'],
        // "ask" is what happens with nothing set, so it is stored as nothing.
        ['unfinishedRun', 'ask', undefined],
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
        path: ['two\nlines', 'a\0b', 'a\rb'],
        unfinishedRun: ['resume', 'Restart', 'restart fresh'],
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
        stepTime: '2:00:00',
        resultsDir: ' ~/study/out ',
        onUnfinishedRun: 'restart',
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
        stepTime: '02:00:00',
        resultsDir: '~/study/out',
        onUnfinishedRun: 'restart',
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
    assert.equal(executionToSave({ onUnfinishedRun: 'ask', resultsDir: ' ' }), undefined);
    assert.deepEqual(normalizeExecution({ onUnfinishedRun: 'later', resultsDir: 'a\nb' }), {});
});

test('a workspace stored with the settings of the removed scheduler scripts reads cleanly', () => {
    // What a workspace saved before the PBS, Grid Engine and leader-job settings went away can hold.
    const legacy = { partition: 'short', leaderTime: '48:00:00', leaderMemoryGB: 8, parallelEnv: 'smp' };
    assert.deepEqual(normalizeExecution(legacy), { partition: 'short' });
    assert.deepEqual(executionToSave({ leaderTime: '48:00:00', leaderMemoryGB: 8, parallelEnv: 'smp' }), undefined);
    assert.deepEqual(executionChanges(legacy, { partition: 'short' }), [], 'no row in the Changes tab');
    assert.deepEqual(executionChanges({ partition: 'short' }, legacy), []);
    for (const key of ['leaderTime', 'leaderMemoryGB', 'parallelEnv']) {
        assert.equal(
            EXECUTION_FIELDS.some((field) => field.key === key),
            false,
            key,
        );
    }
});

test('a strict check says what is wrong with each setting, and where', () => {
    assert.deepEqual(resourceProblems({ cores: 4, memoryGB: '0.5' }), []);
    assert.deepEqual(resourceProblems({}), []);
    assert.deepEqual(resourceProblems('4 cores'), [{ path: '', message: 'An object with cores and memoryGB.' }]);
    assert.deepEqual(resourceProblems({ cores: 0, memoryGB: 'lots', gpus: 1, ram: null }), [
        { path: '/cores', message: 'A whole number from 1 to 1024.' },
        { path: '/memoryGB', message: 'A number of gigabytes, for example 4 or 0.5.' },
        { path: '/gpus', message: 'Not a resource setting: cores or memoryGB.' },
        { path: '/ram', message: 'Not a resource setting: cores or memoryGB.' },
    ]);
    assert.deepEqual(resourceProblems({ cores: '', memoryGB: null }), [
        { path: '/cores', message: 'Empty. Leave the setting out to clear it.' },
        { path: '/memoryGB', message: 'A text or a number.' },
    ]);

    const valid = {
        stepCores: 2,
        stepMemoryGB: 4,
        partition: 'short',
        account: 'lab-1',
        stepTime: '2:00:00',
        resultsDir: '$SCRATCH/out',
        onUnfinishedRun: 'ask',
        setup: 'module load apptainer',
        env: [{ name: 'A', value: '' }],
        toilOptions: [
            { flag: '--retryCount', value: '2' },
            { flag: '--stats', value: true },
            { flag: '--notListed', value: 'x' },
        ],
        extraArgs: '--logDebug',
    };
    assert.deepEqual(executionProblems(valid), []);
    assert.deepEqual(executionProblems({}), []);
    assert.deepEqual(executionProblems([]), [{ path: '', message: 'An object of execution settings.' }]);
    // Whatever passes the strict check is kept whole by the lenient reading.
    const { onUnfinishedRun: _ask, ...kept } = valid;
    assert.deepEqual(normalizeExecution(valid), { ...kept, stepTime: '02:00:00' });

    const problems = executionProblems({
        stepCores: 1.5,
        partition: 'two words',
        stepTime: '90 minutes',
        resultsDir: 'a\nb',
        onUnfinishedRun: 'resume',
        leaderTime: '48:00:00',
        setup: ['module load apptainer'],
        env: [
            { name: 'A', value: '1' },
            { name: '1A', value: 'two\nlines', note: 'x' },
            { name: 'A', value: '2' },
            'B=1',
        ],
        toilOptions: [
            { flag: 'retryCount', value: '2' },
            { flag: '--stats', value: 'yes' },
            { flag: '--logLevel', value: 'loud' },
            { flag: '--retryCount', value: '' },
        ],
        extraArgs: "--setEnv 'A=b",
    });
    assert.deepEqual(
        problems.map(({ path }) => path),
        [
            '/stepCores',
            '/partition',
            '/stepTime',
            '/resultsDir',
            '/onUnfinishedRun',
            '/leaderTime',
            '/setup',
            '/env/1/note',
            '/env/1/name',
            '/env/1/value',
            '/env/2/name',
            '/env/3',
            '/toilOptions/0/flag',
            '/toilOptions/1/value',
            '/toilOptions/2/value',
            '/toilOptions/3/value',
            '/extraArgs',
        ],
    );
    const messageAt = (path) => problems.find((problem) => problem.path === path).message;
    assert.equal(messageAt('/leaderTime'), 'Not an execution setting.');
    assert.equal(messageAt('/onUnfinishedRun'), 'One of: ask, restart, fresh.');
    assert.equal(messageAt('/env/2/name'), 'A is given more than once.');
    assert.equal(messageAt('/toilOptions/1/value'), 'This option takes no value: true.');
    assert.match(messageAt('/toilOptions/2/value'), /^One of: /);
    assert.equal(messageAt('/extraArgs'), 'A quote is not closed.');
    assert.deepEqual(executionProblems({ env: 'A=1', toilOptions: {}, extraArgs: 3, setup: ' \n' }), [
        { path: '/setup', message: 'Empty. Leave the setting out to clear it.' },
        { path: '/env', message: 'A list.' },
        { path: '/toilOptions', message: 'A list.' },
        { path: '/extraArgs', message: 'Arguments on one line.' },
    ]);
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

    assert.deepEqual(
        runScriptSections({ toilOptions: [{ flag: '--writeLogsFromAllJobs', value: true }] }).toilOptionWords,
        ['"--writeLogsFromAllJobs=True"'],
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
    // What the exported script decides itself is not offered.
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

test('a step asks for its own value, else what its tool asks for, else the default for all steps, else the baseline', () => {
    const request = stepResourceRequirement;
    const baseline = gbToMiB(BASELINE_STEP_MEMORY_GB);
    assert.equal(baseline, 4096);
    // Nothing set anywhere: the memory baseline, and no line for the one core that CWL gives anyway.
    assert.deepEqual(request(undefined, null, undefined), { ramMin: baseline });
    assert.deepEqual(request({ cores: 3, memoryGB: 3 }, null, {}), { coresMin: 3, ramMin: 3072 });
    assert.deepEqual(request({ cores: 3 }, null, {}), { coresMin: 3, ramMin: baseline });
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
    // A tool that only asks for cores gets the memory baseline, and keeps its cores.
    const coresOnly = { requirement: { coresMin: 2 } };
    assert.deepEqual(request({}, coresOnly, {}), { coresMin: 2, ramMin: baseline });
    assert.deepEqual(request({}, coresOnly, { stepMemoryGB: 1 }), { coresMin: 2, ramMin: 1024 });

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

    // Where each value comes from, for the Execution tab and the workflow summary.
    assert.deepEqual(stepResources(undefined, null, undefined), {
        cores: { value: 1, source: 'baseline' },
        memoryMiB: { value: baseline, source: 'baseline' },
    });
    assert.deepEqual(stepResources({ cores: 3 }, memoryOnly, { stepCores: 2, stepMemoryGB: 2 }), {
        cores: { value: 3, source: 'step' },
        memoryMiB: { value: 4096, source: 'tool' },
    });
    assert.deepEqual(stepResources({ memoryGB: 'abc' }, null, { stepCores: 2, stepMemoryGB: 0.5 }), {
        cores: { value: 2, source: 'default' },
        memoryMiB: { value: 512, source: 'default' },
    });
    assert.deepEqual(stepResources({}, expression, {}).cores, { value: '$(inputs.threads)', source: 'tool' });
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

const savedFrom = (ws) => ({
    nodes: serializeNodes(ws.nodes),
    edges: serializeEdges(ws.edges),
    execution: executionToSave(ws.execution),
});

test('the built workflow carries each step request, also for the steps inside a custom node', () => {
    loadTools(WORKSPACE_TOOLS);
    const requests = (ws) => {
        const { wf } = buildCWLWorkflowObject(ws);
        return Object.values(wf.steps).map((step) => [
            path.basename(step.run, '.cwl'),
            step.requirements?.ResourceRequirement ?? null,
        ]);
    };
    // Nothing set: a step whose tool asks for no memory gets the 4 GB baseline, the others are left alone.
    assert.deepEqual(requests(workspace()), [
        ['bet', { ramMin: 4096 }],
        ['recon-all', null],
        ['siena', null],
        ['bet', { ramMin: 4096 }],
        ['fast', { ramMin: 4096 }],
    ]);
    assert.deepEqual(requests(workspace({ execution: { stepMemoryGB: 0.5 } })), [
        ['bet', { ramMin: 512 }],
        ['recon-all', null],
        ['siena', null],
        ['bet', { ramMin: 512 }],
        ['fast', { ramMin: 512 }],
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
    // The results folder and the unfinished-run setting are listed like the other single values.
    assert.deepEqual(executionChanges({ resultsDir: 'out' }, { resultsDir: '~/out', onUnfinishedRun: 'restart' }), [
        { property: 'resultsDir', displayName: 'Results Folder', saved: 'out', current: '~/out' },
        { property: 'onUnfinishedRun', displayName: 'Unfinished Run', saved: null, current: 'restart' },
    ]);
    assert.deepEqual(executionChanges({ onUnfinishedRun: 'ask' }, {}), [], '"ask" is what nothing set means');
    assert.deepEqual(executionChanges({ onUnfinishedRun: 'fresh' }, { onUnfinishedRun: 'ask' }), [
        { property: 'onUnfinishedRun', displayName: 'Unfinished Run', saved: 'fresh', current: null },
    ]);
});

test('a workspace differs from its saved workflow when a usable execution setting differs', () => {
    loadTools(WORKSPACE_TOOLS);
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
        { property: 'partition', displayName: 'Partition', saved: null, current: 'short' },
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

/* ── The exported script, as text ─────────────────────────────── */

const FULL = {
    stepCores: 2,
    partition: 'short',
    account: 'lab-1',
    stepTime: '2:00:00',
    resultsDir: '$SCRATCH/my study',
    onUnfinishedRun: 'restart',
    setup: 'module load apptainer\nexport SITE_TMP=/tmp/$USER',
    env: [{ name: 'APPTAINER_CACHEDIR', value: '/scratch/$USER/cache' }],
    toilOptions: [
        { flag: '--retryCount', value: '2' },
        { flag: '--stats', value: true },
        { flag: '--writeLogs', value: '~/toil logs' },
        { flag: '--preserve-environment', value: 'HOME  USER' },
    ],
    extraArgs: "--maxLocalJobs 8 --setEnv 'FOO=a b'",
};
const IMAGES = ['brainlife/fsl:latest', `fnndsc/ants@sha256:${'0f'.repeat(32)}`];
const runScript = (execution, images = IMAGES) =>
    generateRunWorkflowSh('demo', [{ name: 'bet_input', type: 'File' }], images, execution);

test('the settings reach run_workflow.sh as setup lines, exports, options and its two policies', () => {
    assert.deepEqual(runScriptSections(null), {
        setup: '',
        toilOptionWords: [],
        slurmExports: [],
        resultsDir: '"results"',
        resultsDirText: 'results',
        onUnfinishedRun: 'ask',
    });
    const plain = runScript(null);
    assert.doesNotMatch(plain, /Toil options \(set in|Settings for the Slurm jobs|toil_options=\(\n/);
    assert.equal(runScript({}), plain);
    // Settings of the removed scheduler scripts, and values that cannot be used, change nothing.
    assert.equal(runScript({ leaderTime: '48:00:00', parallelEnv: 'smp', account: 'not valid' }), plain);
    assert.match(plain, /^ON_UNFINISHED_RUN='ask'$/m);
    assert.match(plain, /RESULTS_DIR="\$\(printf '%s' "results"\)"/);

    const script = runScript(FULL);
    const position = (text) => {
        const index = script.indexOf(text);
        assert.notEqual(index, -1, `missing: ${text}`);
        return index;
    };
    // The setup comes before the first use of singularity and of toil-cwl-runner.
    const setup = position('set +eu\nmodule load apptainer\nexport SITE_TMP=/tmp/$USER\nset -eu\n');
    const variables = position('export APPTAINER_CACHEDIR="/scratch/$USER/cache"\n');
    assert.ok(setup < variables && variables < position('# ── 3. Container runtime ──'));
    position(
        [
            '  toil_options=(',
            '    "--retryCount=2"',
            '    --stats',
            '    "--writeLogs=$HOME/toil logs"',
            '    --preserve-environment',
            '    "HOME"',
            '    "USER"',
            '    "--maxLocalJobs"',
            '    "8"',
            '    "--setEnv"',
            '    "FOO=a b"',
            '  )',
        ].join('\n'),
    );
    // The order in which the command is put together decides which option wins.
    const order = [
        'command=("$TOIL_BIN/toil-cwl-runner" --singularity)',
        'command+=(--batchLogsDir "$STEP_LOG_DIR" --maxLocalJobs 4)',
        'command+=(--workDir "$WORK_DIR")',
        'command+=(${toil_options[@]+"${toil_options[@]}"})',
        'command+=(--batchSystem "$BATCH_SYSTEM" --outdir "$RESULTS_DIR" --jobStore "$JOB_STORE")',
        'command+=(--restart)',
        'command+=(${toil_args[@]+"${toil_args[@]}"})',
        'command+=("$WORKFLOW" "$JOB_FILE")',
    ].map(position);
    assert.deepEqual(
        order,
        [...order].sort((a, b) => a - b),
    );
    // What Toil reads from the environment for the Slurm jobs of the steps.
    position(
        [
            'if [ "$BATCH_SYSTEM" = slurm ]; then',
            "  # Settings for the Slurm jobs of the steps (set in niBuild's Execution tab).",
            '  # Toil reads them from the environment.',
            '  export TOIL_SLURM_PARTITION="${TOIL_SLURM_PARTITION:-short}"',
            '  export TOIL_SLURM_TIME="${TOIL_SLURM_TIME:-02:00:00}"',
            '  export TOIL_SLURM_ARGS="--account=lab-1${TOIL_SLURM_ARGS:+ $TOIL_SLURM_ARGS}"',
            'fi',
        ].join('\n'),
    );
    position("ON_UNFINISHED_RUN='restart'\n");
    position(`RESULTS_DIR="$(printf '%s' "$SCRATCH/my study")"`);
    position("fetch 'brainlife_s_fsl:latest.sif' 'brainlife/fsl:latest'\n");
    position(`fetch 'fnndsc_s_ants@sha256:${'0f'.repeat(32)}.sif' 'fnndsc/ants@sha256:${'0f'.repeat(32)}'\n`);

    // Toil refuses --account in both TOIL_SLURM_ARGS and --slurmArgs: the account travels with the option.
    const ownSlurmArgs = runScriptSections({
        account: 'lab-1',
        toilOptions: [{ flag: '--slurmArgs', value: '--qos=fast' }],
    });
    assert.deepEqual(ownSlurmArgs.toilOptionWords, ['"--slurmArgs=--account=lab-1 --qos=fast"']);
    assert.deepEqual(ownSlurmArgs.slurmExports, []);
    assert.deepEqual(runScriptSections({ resultsDir: '~/out `x` "y"' }).resultsDir, '"$HOME/out \\`x\\` \\"y\\""');
});

test('only Slurm is left: no other scheduler in the script, and no leader job', () => {
    for (const script of [runScript(null), runScript(FULL)]) {
        assert.doesNotMatch(script, /torque|grid_engine|gridengine|\bpbs\b|\bsge\b|qsub|leaderTime|#SBATCH/i);
        assert.doesNotMatch(script, /slurm\.sh|pbs\.sh|sge\.sh/);
    }
});

test('the exported script is valid bash for every combination of settings', (t) => {
    if (spawnSync('bash', ['--version']).error) return t.skip('bash is not available');
    const shellcheck = !spawnSync('shellcheck', ['--version']).error;
    const combinations = {
        'no settings': null,
        'all settings': FULL,
        'setup only': { setup: 'module load apptainer' },
        'variables only': { env: [{ name: 'A', value: 'it\'s "quoted" $HOME `x`' }] },
        'Slurm settings only': { partition: 'short', account: 'lab-1', stepTime: '1:00:00' },
        'Toil options only': { toilOptions: [{ flag: '--stats', value: true }], extraArgs: '--logDebug' },
        'results folder with quotes': { resultsDir: `~/it's "here" $X`, onUnfinishedRun: 'fresh' },
    };
    for (const [label, execution] of Object.entries(combinations)) {
        for (const images of [IMAGES, [], ['not a valid; image']]) {
            const text = runScript(execution, images);
            const check = spawnSync('bash', ['-n'], { input: text, encoding: 'utf8' });
            assert.equal(check.status, 0, `${label}, ${images.length} images: ${check.stderr}`);
        }
        if (shellcheck) {
            const lint = spawnSync('shellcheck', ['--severity=warning', '--shell=bash', '-'], {
                input: runScript(execution),
                encoding: 'utf8',
            });
            assert.equal(lint.status, 0, `shellcheck, ${label}:\n${lint.stdout}`);
        }
    }
    if (!shellcheck) t.diagnostic('shellcheck is not installed: the scripts were checked with bash -n only');
});
