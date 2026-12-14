// Checks of the exported run_workflow.sh as a program: the script is generated
// by the app's own module and run in a temporary folder, with stand-ins for
// every program it would call (singularity, apptainer, toil-cwl-runner, toil,
// cwltool, sbatch, uv, python, curl). The stand-ins write what they were called
// with to a log, which is what the checks read. HOME and NIBUILD_HOME are inside
// the temporary folder, and PATH holds the stand-ins and a few system tools
// only, so nothing outside that folder is read or changed.
// Run through test_settings.mjs, from the repository root.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

import {
    generateRunWorkflowSh,
    sifFileName,
    TESTED_TOIL_VERSION,
    UV_VERSION,
} from '../../src/utils/workflowTemplates.js';

const BASH = ['/bin/bash', '/usr/bin/bash'].find((file) => fs.existsSync(file));
const SKIP = BASH ? false : 'bash is not installed';

/** The system tools the script may use. A check leaves one out to see what the script does without it. */
const SYSTEM_TOOLS = [
    'bash',
    'basename',
    'cat',
    'cp',
    'cut',
    'date',
    'dirname',
    'env',
    'find',
    'grep',
    'gzip',
    'head',
    'hostname',
    'ln',
    'ls',
    'mkdir',
    'mkfifo',
    'mktemp',
    'mv',
    'nohup',
    'readlink',
    'rm',
    'rmdir',
    'sed',
    'setsid',
    'sha256sum',
    'sleep',
    'tail',
    'tar',
    'tee',
    'tr',
    'uname',
];

/** Every stand-in starts with this: `log NAME ARGS...` writes one line, tab-separated. */
const LOG = `#!/usr/bin/env bash
log() {
  local line="$1" word
  shift
  for word in "$@"; do
    line="$line"$'\\t'"$word"
  done
  printf '%s\\n' "$line" >> "$STUB_LOG"
}
`;

const containerRuntime = (name) => `${LOG}log ${name} "$@"
case "\${1:-}" in
  --version) echo 'apptainer version 1.6.0' ;;
  pull)
    if [ -n "\${STUB_PULL_FAILS:-}" ]; then
      echo 'FATAL: could not reach the registry' >&2
      exit 255
    fi
    printf 'image %s\\n' "$3" > "$2"
    ;;
esac
`;

const STAND_INS = {
    singularity: containerRuntime('singularity'),
    apptainer: containerRuntime('apptainer'),
    sbatch: `${LOG}log sbatch "$@"\n`,
    // The runner: makes its job store, runs for as long as the file $STUB_HOLD
    // exists, and ends with the status in $STUB_STATUS_FILE (0 without one).
    // Like Toil, it ends with status 1 when it is told to stop, and removes its
    // job store only after a run that succeeded. With $STUB_KEEPS_NOTHING it makes
    // no job store, like a Toil that ends before it has started the workflow.
    'toil-cwl-runner': `${LOG}if [ "\${1:-}" = "--version" ]; then
  echo "\${STUB_TOIL_VERSION:-${TESTED_TOIL_VERSION}}"
  exit 0
fi
job_store=""
previous=""
for word in "$@"; do
  if [ "$previous" = "--jobStore" ]; then
    job_store="$word"
  fi
  previous="$word"
done
if [ -z "\${STUB_KEEPS_NOTHING:-}" ]; then
  mkdir -p "$job_store"
fi
trap 'echo "stand-in runner: told to end"; log toil-cwl-runner-ended by-signal; exit 1' TERM
# The call is logged once the job store is made and the trap is set: a check
# that has seen the call can send its signal at once.
log toil-cwl-runner "$@"
echo 'stand-in runner: started'
while [ -n "\${STUB_HOLD:-}" ] && [ -e "$STUB_HOLD" ]; do
  sleep 0.1
done
status=0
if [ -n "\${STUB_STATUS_FILE:-}" ] && [ -f "$STUB_STATUS_FILE" ]; then
  status="$(cat "$STUB_STATUS_FILE")"
fi
echo "stand-in runner: ending with status $status"
if [ "$status" -eq 0 ]; then
  rm -rf "$job_store"
fi
exit "$status"
`,
    toil: `${LOG}log toil "$@"
if [ "\${1:-}" = "clean" ]; then
  rm -rf "$2"
fi
`,
    // cwltool: accepts the workflow unless $STUB_INVALID_WORKFLOW is set. Given a
    // job file as well, it makes an empty folder as cwltool does (in the temporary
    // folder unless --tmp-outdir-prefix names another place) and reports the input
    // that $STUB_UNSET_INPUT names as missing.
    cwltool: `${LOG}log cwltool "$@"
workflow=""
job_file=""
folder_prefix=""
previous=""
for word in "$@"; do
  case "$previous" in
    --tmp-outdir-prefix) folder_prefix="$word" ;;
    --validate) workflow="$word" ;;
    *)
      if [ -n "$workflow" ]; then
        job_file="$word"
      fi
      ;;
  esac
  previous="$word"
done
echo 'INFO stand-in cwltool'
if [ -n "\${STUB_INVALID_WORKFLOW:-}" ]; then
  echo 'ERROR Tool definition failed validation: stand-in says no' >&2
  exit 1
fi
if [ -z "$job_file" ]; then
  echo "$workflow is valid CWL."
  exit 0
fi
mkdir -p "\${folder_prefix:-\${TMPDIR:-/tmp}/}stand-in-check-$$"
if [ -n "\${STUB_UNSET_INPUT:-}" ]; then
  echo 'ERROR Workflow error, try again with --debug for more information:' >&2
  echo 'Invalid job input record:' >&2
  echo "$workflow:6:3: Missing required input parameter '$STUB_UNSET_INPUT'" >&2
  exit 1
fi
echo "$workflow is valid CWL. No errors detected in the inputs."
`,
    // uv: "venv" makes the folder of an environment, "pip install" puts the
    // stand-ins of Toil's programs into it.
    uv: `${LOG}log uv "$@"
case "\${1:-}" in
  --version) echo 'uv ${UV_VERSION} (stand-in)' ;;
  venv)
    if [ -n "\${STUB_UV_VENV_FAILS:-}" ]; then
      echo 'error: no download of Python' >&2
      exit 2
    fi
    for last in "$@"; do :; done
    mkdir -p "$last/bin"
    cp "$STUB_SOURCE/python" "$last/bin/python"
    ;;
  pip)
    python=""
    previous=""
    for word in "$@"; do
      if [ "$previous" = "--python" ]; then
        python="$word"
      fi
      previous="$word"
    done
    cp "$STUB_SOURCE/toil-cwl-runner" "$STUB_SOURCE/toil" "$STUB_SOURCE/cwltool" "$(dirname "$python")/"
    ;;
esac
`,
    // A Python of the machine: "-m venv" makes an environment with a copy of
    // itself, "-m pip install" puts the stand-ins of Toil's programs beside it.
    python: `${LOG}log python "$@"
case "\${1:-} \${2:-}" in
  '-c '*)
    if [ -n "\${STUB_PYTHON_TOO_OLD:-}" ]; then
      exit 1
    fi
    ;;
  '-m venv')
    mkdir -p "$3/bin"
    cp "$0" "$3/bin/python"
    ;;
  '-m pip')
    cp "$STUB_SOURCE/toil-cwl-runner" "$STUB_SOURCE/toil" "$STUB_SOURCE/cwltool" "$(dirname "$0")/"
    ;;
esac
`,
    // curl: delivers the file $STUB_DOWNLOAD, or fails when there is none.
    curl: `${LOG}log curl "$@"
output=""
previous=""
for word in "$@"; do
  if [ "$previous" = "--output" ]; then
    output="$word"
  fi
  previous="$word"
done
if [ -z "\${STUB_DOWNLOAD:-}" ]; then
  echo 'curl: (6) Could not resolve host' >&2
  exit 6
fi
cp "$STUB_DOWNLOAD" "$output"
`,
};

const IMAGES = ['brainlife/fsl:latest', `fnndsc/ants@sha256:${'ab'.repeat(32)}`, 'nipreps/mriqc_x:1.0'];
const INPUTS = [{ name: 'bet_input', type: 'File', isArray: false }];
/** Toil on PATH, as a user who installed it has it. */
const WITH_TOIL = ['singularity', 'sbatch', 'toil-cwl-runner', 'toil', 'cwltool'];
/** No Toil on PATH: the script installs its own. */
const WITHOUT_TOIL = ['singularity', 'sbatch'];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(what, condition, timeout = 15000) {
    const end = Date.now() + timeout;
    for (;;) {
        const value = condition();
        if (value) return value;
        if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
        await sleep(50);
    }
}

/**
 * Wait until the runner has logged its start `count` times and the script has
 * recorded the process of that run, so that the run can be signalled or stopped.
 */
function runnerStarted(box, count = 1) {
    return waitFor('the runner to start', () => {
        const state = box.state();
        return box.calls('toil-cwl-runner').length === count && state?.state === 'running' && state.runner_pid;
    });
}

/**
 * A temporary folder with a home folder, the stand-ins and one unpacked crate.
 * `programs` names the stand-ins on PATH, `tools` the system tools.
 */
function sandbox(t, { execution = null, programs = WITH_TOIL, tools = SYSTEM_TOOLS, images = IMAGES } = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nibuild-run-'));
    const at = (...parts) => path.join(root, ...parts);
    for (const folder of ['home', 'source', 'bin', 'system']) fs.mkdirSync(at(folder));
    for (const [name, text] of Object.entries(STAND_INS)) {
        fs.writeFileSync(at('source', name), text, { mode: 0o755 });
    }
    for (const name of programs) fs.copyFileSync(at('source', name), at('bin', name));
    for (const name of tools) {
        const found = ['/usr/bin', '/bin'].map((folder) => path.join(folder, name)).find((file) => fs.existsSync(file));
        if (found) fs.symlinkSync(found, at('system', name));
    }

    const box = {
        root,
        at,
        home: at('home', 'niBuild'),
        log: at('calls.log'),
        hold: at('hold'),
        statusFile: at('status'),
        env: {
            PATH: `${at('bin')}:${at('system')}`,
            HOME: at('home'),
            TMPDIR: root,
            LANG: 'C',
            STUB_LOG: at('calls.log'),
            STUB_SOURCE: at('source'),
            STUB_HOLD: at('hold'),
            STUB_STATUS_FILE: at('status'),
            NIBUILD_UV: at('source', 'uv'),
        },
        /** Unpack a crate into the folder `name` and return the path of that folder. */
        crate(name = 'crate', { settings = execution, text = (script) => script } = {}) {
            const folder = at(name);
            fs.mkdirSync(path.join(folder, 'workflows'), { recursive: true });
            fs.mkdirSync(path.join(folder, 'cwl'));
            fs.writeFileSync(path.join(folder, 'workflows', 'demo.cwl'), 'cwlVersion: v1.2\nclass: Workflow\n');
            fs.writeFileSync(
                path.join(folder, 'workflows', 'demo_job.yml'),
                'bet_input: {class: File, path: /data/a}\n',
            );
            fs.writeFileSync(path.join(folder, 'toil-constraints.txt'), `toil==${TESTED_TOIL_VERSION}\n`);
            fs.writeFileSync(
                path.join(folder, 'run_workflow.sh'),
                text(generateRunWorkflowSh('demo', INPUTS, images, settings)),
            );
            return folder;
        },
        /** Run the script of a crate and wait for it to return. */
        run(args = [], { crate = box.bundle, env = {} } = {}) {
            const result = spawnSync(BASH, [path.join(crate, 'run_workflow.sh'), ...args], {
                cwd: root,
                env: { ...box.env, ...env },
                encoding: 'utf8',
                timeout: 60000,
            });
            return {
                status: result.status,
                out: result.stdout,
                err: result.stderr,
                all: result.stdout + result.stderr,
            };
        },
        /** Start the script of a crate without waiting for it. */
        start(args = [], { crate = box.bundle, env = {} } = {}) {
            const child = spawn(BASH, [path.join(crate, 'run_workflow.sh'), ...args], {
                cwd: root,
                env: { ...box.env, ...env },
                stdio: ['ignore', 'pipe', 'pipe'],
            });
            const run = { child, out: '', status: undefined };
            child.stdout.on('data', (chunk) => (run.out += chunk));
            child.stderr.on('data', (chunk) => (run.out += chunk));
            run.ended = new Promise((resolve) =>
                child.on('close', (status, signal) => {
                    run.status = status ?? signal;
                    resolve(run.status);
                }),
            );
            return run;
        },
        /** The calls the stand-ins logged, each as a list of words; `name` keeps the calls of one program. */
        calls(name) {
            if (!fs.existsSync(box.log)) return [];
            const calls = fs
                .readFileSync(box.log, 'utf8')
                .split('\n')
                .filter(Boolean)
                .map((line) => line.split('\t'));
            return name ? calls.filter((call) => call[0] === name).map((call) => call.slice(1)) : calls;
        },
        forgetCalls() {
            fs.rmSync(box.log, { force: true });
        },
        /** The state file of a crate as an object, or null when there is none. */
        state(crate = box.bundle) {
            const file = path.join(crate, '.nibuild_run');
            if (!fs.existsSync(file)) return null;
            return Object.fromEntries(
                fs
                    .readFileSync(file, 'utf8')
                    .split('\n')
                    .filter(Boolean)
                    .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
            );
        },
        /** Make the runner keep going until `release` is called. */
        holdRunner() {
            fs.writeFileSync(box.hold, '');
        },
        release() {
            fs.rmSync(box.hold, { force: true });
        },
        /** The status the runner ends with from now on. */
        runnerEndsWith(status) {
            fs.writeFileSync(box.statusFile, `${status}\n`);
        },
        async finished(crate = box.bundle) {
            return waitFor('the run to record its end', () => {
                const state = box.state(crate);
                return state?.state === 'finished' ? state : null;
            });
        },
    };
    box.bundle = box.crate();

    t.after(async () => {
        // A run that a failed check left behind is ended before its folder goes.
        box.release();
        for (const entry of fs.readdirSync(root)) {
            const state = box.state(at(entry));
            if (state?.state !== 'running') continue;
            for (const pid of [state.runner_pid, state.pid]) {
                try {
                    if (pid) process.kill(Number(pid), 'SIGKILL');
                } catch {
                    // It has ended already.
                }
            }
        }
        await sleep(100);
        fs.rmSync(root, { recursive: true, force: true });
    });
    return box;
}

/** The arguments of the one call of the runner. */
function runnerCall(box) {
    const calls = box.calls('toil-cwl-runner');
    assert.equal(calls.length, 1, `the runner was started once (calls: ${JSON.stringify(calls)})`);
    return calls[0];
}

/** The value of an option as Toil reads it: the last one given wins. */
const valueAfter = (words, flag) => words[words.lastIndexOf(flag) + 1];

/* ── The command line of the runner ───────────────────────────── */

test(
    'a run on Slurm passes the defaults, then the options set in niBuild, then its own, then the command line',
    { skip: SKIP },
    async (t) => {
        const box = sandbox(t, {
            execution: {
                toilOptions: [
                    { flag: '--retryCount', value: '2' },
                    { flag: '--maxLocalJobs', value: '8' },
                ],
                extraArgs: '--logFile "my log.txt"',
            },
        });
        const run = box.run(['--foreground', '--logDebug', '--maxCores', '8']);
        assert.equal(run.status, 0, run.all);

        const words = runnerCall(box);
        assert.deepEqual(words, [
            '--singularity',
            '--batchLogsDir',
            path.join(box.bundle, 'logs', 'steps'),
            '--maxLocalJobs',
            '4',
            '--workDir',
            path.join(box.bundle, '.toil_work'),
            '--retryCount=2',
            '--maxLocalJobs=8',
            '--logFile',
            'my log.txt',
            '--batchSystem',
            'slurm',
            '--outdir',
            path.join(box.bundle, 'results'),
            '--jobStore',
            path.join(box.bundle, '.toil_jobstore'),
            '--logDebug',
            '--maxCores',
            '8',
            'workflows/demo.cwl',
            'workflows/demo_job.yml',
        ]);
        assert.ok(fs.statSync(path.join(box.bundle, 'results')).isDirectory(), 'the results folder is made');
        assert.match(run.out, /The workflow finished after 0h 00m 0\ds\.\nResults: {2}.*\/crate\/results\n/);
    },
);

test(
    'the script reads its own options anywhere on the line and passes the rest on unchanged',
    { skip: SKIP },
    async (t) => {
        const box = sandbox(t);
        const run = box.run([
            '--retryCount',
            '3',
            '--local',
            '--setEnv',
            'A=b c',
            '--results',
            'out put',
            '--',
            '--status',
            '--help',
        ]);
        assert.equal(run.status, 0, run.all);
        const words = runnerCall(box);
        assert.deepEqual(words.slice(words.indexOf('--jobStore') + 2), [
            '--retryCount',
            '3',
            '--setEnv',
            'A=b c',
            '--status',
            '--help',
            'workflows/demo.cwl',
            'workflows/demo_job.yml',
        ]);
        assert.equal(valueAfter(words, '--outdir'), path.join(box.bundle, 'out put'));
        assert.equal(valueAfter(words, '--batchSystem'), 'single_machine');

        for (const args of [['--restart', '--fresh'], ['--results'], ['--outdir=']]) {
            const refused = box.run(args);
            assert.equal(refused.status, 1, args.join(' '));
            assert.match(refused.err, /^Error: /);
        }
    },
);

test(
    'the results folder comes from the command line, then the environment, then niBuild, then "results"',
    { skip: SKIP },
    async (t) => {
        const box = sandbox(t, {
            execution: { resultsDir: '$OUT_BASE/from niBuild', env: [{ name: 'OUT_BASE', value: '~/data' }] },
        });
        const outdir = (args, env) => {
            box.forgetCalls();
            const run = box.run(['--local', ...args], { env });
            assert.equal(run.status, 0, run.all);
            return valueAfter(runnerCall(box), '--outdir');
        };
        // "~" and $VARIABLES of the configured folder are filled in when the script runs.
        assert.equal(outdir([]), box.at('home', 'data', 'from niBuild'));
        assert.equal(outdir([], { NIBUILD_RESULTS_DIR: 'from_env' }), path.join(box.bundle, 'from_env'));
        assert.equal(
            outdir(['--outdir', box.at('typed out')], { NIBUILD_RESULTS_DIR: 'from_env' }),
            box.at('typed out'),
        );
        assert.equal(outdir(['--results=~/typed'], { NIBUILD_RESULTS_DIR: 'from_env' }), box.at('home', 'typed'));
        assert.equal(outdir(['--results', 'relative/dir']), path.join(box.bundle, 'relative', 'dir'));

        const plain = box.crate('plain', { settings: null });
        box.forgetCalls();
        assert.equal(box.run(['--local'], { crate: plain }).status, 0);
        assert.equal(valueAfter(runnerCall(box), '--outdir'), path.join(plain, 'results'));

        // A folder that already holds files is used, with a warning.
        box.forgetCalls();
        const again = box.run(['--local'], { crate: plain });
        assert.equal(again.status, 0);
        assert.doesNotMatch(again.err, /Warning/, 'the first run left the folder empty');
        fs.writeFileSync(path.join(plain, 'results', 'old.txt'), '');
        const third = box.run(['--local'], { crate: plain });
        assert.match(third.err, /Warning: the results folder already holds files: .*plain\/results\n.*--results DIR/);

        // A variable that is not set is an error, not a folder in the wrong place.
        const unset = box.crate('unset', { settings: { resultsDir: '$NOT_SET_ANYWHERE/out' } });
        const failed = box.run(['--local'], { crate: unset });
        assert.equal(failed.status, 1);
        assert.match(
            failed.err,
            /Error: the results folder set for this workflow could not be worked out: \$NOT_SET_ANYWHERE\/out/,
        );
        assert.equal(fs.existsSync('/out'), false);
    },
);

test('--local runs on this machine in the foreground, and a missing sbatch names it', { skip: SKIP }, async (t) => {
    const box = sandbox(t, { programs: ['singularity', 'toil-cwl-runner', 'toil', 'cwltool'] });
    const refused = box.run([]);
    assert.equal(refused.status, 1);
    assert.match(refused.err, /"sbatch" command was\nnot found[\s\S]*bash run_workflow\.sh --local/);
    assert.deepEqual(box.calls(), [], 'nothing was set up or started for a run that cannot be');

    const run = box.run(['--local']);
    assert.equal(run.status, 0, run.all);
    const words = runnerCall(box);
    assert.equal(valueAfter(words, '--batchSystem'), 'single_machine');
    assert.equal(words.includes('--batchLogsDir'), false, 'the Slurm defaults are left out');
    assert.equal(words.includes('--maxLocalJobs'), false);
    assert.match(run.out, /stand-in runner: started/, 'the run stays in the terminal');
    assert.equal(box.state().detached, '0');
    assert.match(
        fs.readFileSync(path.join(box.bundle, 'logs', 'leader.log'), 'utf8'),
        /stand-in runner: ending with status 0/,
    );

    // A batch system named in niBuild's other arguments or on the command line is used.
    const other = box.crate('other', { settings: { extraArgs: '--batchSystem lsf' } });
    box.forgetCalls();
    assert.equal(box.run(['--foreground'], { crate: other }).status, 0);
    assert.equal(valueAfter(runnerCall(box), '--batchSystem'), 'lsf');
    box.forgetCalls();
    assert.equal(box.run(['--local'], { crate: other }).status, 0);
    assert.equal(valueAfter(runnerCall(box), '--batchSystem'), 'single_machine', '--local decides over niBuild');
    box.forgetCalls();
    assert.equal(box.run(['--local', '--foreground', '--batchSystem=htcondor'], { crate: other }).status, 0);
    assert.equal(valueAfter(runnerCall(box), '--batchSystem'), 'htcondor', 'the command line decides over --local');
});

test('the Slurm settings reach Toil through the environment, on Slurm only', { skip: SKIP }, async (t) => {
    const box = sandbox(t, { execution: { partition: 'short', account: 'lab_1', stepTime: '04:00:00' } });
    // The runner stand-in does not show its environment, so sbatch's is read through a setup-free probe.
    fs.writeFileSync(
        box.at('bin', 'toil-cwl-runner'),
        `${STAND_INS['toil-cwl-runner'].replace(
            'log toil-cwl-runner "$@"',
            'log toil-cwl-runner "$@"\nlog environment "${TOIL_SLURM_PARTITION:-}" "${TOIL_SLURM_TIME:-}" "${TOIL_SLURM_ARGS:-}" "${CWL_SINGULARITY_CACHE:-}"',
        )}`,
        { mode: 0o755 },
    );
    assert.equal(box.run(['--foreground'], { env: { TOIL_SLURM_ARGS: '--qos=low' } }).status, 0);
    assert.deepEqual(box.calls('environment'), [
        ['short', '04:00:00', '--account=lab_1 --qos=low', path.join(box.home, 'images')],
    ]);
    box.forgetCalls();
    assert.equal(box.run(['--local']).status, 0);
    assert.deepEqual(box.calls('environment'), [['', '', '', path.join(box.home, 'images')]]);
});

/* ── Setup ────────────────────────────────────────────────────── */

test(
    '--setup-only prepares everything and never starts Toil; a second run downloads nothing',
    { skip: SKIP },
    async (t) => {
        const box = sandbox(t, { programs: WITHOUT_TOIL });
        for (const flag of ['--setup-only', '--prefetch']) {
            const run = box.run([flag]);
            assert.equal(run.status, 0, run.all);
            assert.deepEqual(box.calls('toil-cwl-runner'), [], `${flag} does not start the workflow`);
            assert.equal(box.state(), null, 'and records no run');
            assert.match(run.out, /Everything is in place:[\s\S]*Start the workflow with: {2}bash run_workflow\.sh/);
        }

        const calls = box.calls();
        const pulls = calls.filter((call) => call[0] === 'singularity' && call[1] === 'pull');
        assert.deepEqual(
            pulls.map((call) => [path.basename(call[2]).replace(/^\.partial-\d+-/, ''), call[3]]),
            IMAGES.map((image) => [sifFileName(image), `docker://${image}`]),
            'each image is downloaded once, under the name the runner looks for',
        );
        assert.equal(
            calls.filter((call) => call[0] === 'uv' && call[1] === 'venv').length,
            1,
            'the environment is made once',
        );
        assert.deepEqual(
            box.calls('cwltool'),
            [
                ['--disable-color', '--validate', 'workflows/demo.cwl'],
                ['--disable-color', '--validate', 'workflows/demo.cwl'],
            ],
            'the workflow is checked each time, the inputs are not',
        );

        // The first run said what it installed and where.
        const first = box.crate('second');
        box.forgetCalls();
        const again = box.run(['--setup-only'], { crate: first });
        assert.equal(again.status, 0, again.all);
        assert.deepEqual(
            box.calls().map((call) => call[0]),
            ['cwltool'],
            'a second crate finds the environment and the images of the first',
        );
        assert.doesNotMatch(again.out, /installed|Downloading/);
    },
);

test(
    'the first run installs Toil with the managed Python, away from the Python settings of the account',
    { skip: SKIP },
    async (t) => {
        const box = sandbox(t, { programs: WITHOUT_TOIL });
        const environment = path.join(box.home, `toil-${TESTED_TOIL_VERSION}`);
        const run = box.run(['--setup-only'], { env: { PYTHONPATH: '/somewhere', PYTHONHOME: '/else' } });
        assert.equal(run.status, 0, run.all);

        assert.deepEqual(box.calls('uv'), [
            ['--version'],
            ['venv', '--python', '3.12', '--managed-python', environment],
            [
                'pip',
                'install',
                '--python',
                path.join(environment, 'bin', 'python'),
                '--compile-bytecode',
                '--constraints',
                path.join(box.bundle, 'toil-constraints.txt'),
                `toil[cwl]==${TESTED_TOIL_VERSION}`,
            ],
        ]);
        assert.ok(fs.existsSync(path.join(environment, '.complete')));
        assert.match(
            run.out,
            new RegExp(
                `niBuild runtime: installed Toil ${TESTED_TOIL_VERSION} \\(Python 3\\.12 in .*\\) in ${environment}`,
            ),
        );
        assert.deepEqual(box.calls('curl'), [], 'NIBUILD_UV names the uv to use, so none is downloaded');

        // The run then uses that environment, with nothing of the account's Python in the way.
        fs.writeFileSync(
            path.join(environment, 'bin', 'toil-cwl-runner'),
            STAND_INS['toil-cwl-runner'].replace(
                'log toil-cwl-runner "$@"',
                'log toil-cwl-runner "$@"\nlog environment "${PYTHONPATH-unset}" "${PYTHONHOME-unset}" "${PYTHONNOUSERSITE-unset}" "${PATH%%:*}"',
            ),
            { mode: 0o755 },
        );
        box.forgetCalls();
        const started = box.run(['--local'], { env: { PYTHONPATH: '/somewhere', PYTHONHOME: '/else' } });
        assert.equal(started.status, 0, started.all);
        assert.deepEqual(box.calls('environment'), [['unset', 'unset', '1', path.join(environment, 'bin')]]);
        assert.deepEqual(box.calls('uv'), [], 'nothing is installed a second time');

        // An environment that is not complete, or whose Toil does not start, is built again in place.
        fs.rmSync(path.join(environment, '.complete'));
        fs.writeFileSync(path.join(environment, 'leftover'), '');
        box.forgetCalls();
        assert.equal(box.run(['--setup-only']).status, 0);
        assert.equal(box.calls('uv').filter((call) => call[0] === 'venv').length, 1);
        assert.equal(fs.existsSync(path.join(environment, 'leftover')), false);
        assert.ok(fs.existsSync(path.join(environment, '.complete')));
    },
);

test('a Toil on PATH is used only when it is the tested release', { skip: SKIP }, async (t) => {
    const box = sandbox(t);
    assert.equal(box.run(['--local']).status, 0);
    assert.deepEqual(box.calls('uv'), [], 'the tested release on PATH is used as it is');
    assert.equal(fs.existsSync(path.join(box.home, `toil-${TESTED_TOIL_VERSION}`)), false);

    box.forgetCalls();
    const other = box.run(['--setup-only'], { env: { STUB_TOIL_VERSION: '9.5.0' } });
    // The stand-in that uv "installs" reports the same other version, so the script must refuse it too.
    assert.equal(other.status, 1);
    assert.match(other.err, new RegExp(`does not start as Toil ${TESTED_TOIL_VERSION}`));
    assert.equal(box.calls('uv').filter((call) => call[0] === 'venv').length, 1, 'another release on PATH is not used');
    assert.equal(fs.existsSync(path.join(box.home, `toil-${TESTED_TOIL_VERSION}`, '.complete')), false);
});

test('uv is downloaded once and only used when its checksum is the pinned one', { skip: SKIP }, async (t) => {
    const box = sandbox(t, { programs: [...WITHOUT_TOIL, 'curl'] });
    // An archive laid out like a release of uv, holding the stand-in.
    const arch = { x64: 'x86_64', arm64: 'aarch64' }[process.arch];
    if (!arch) return t.skip(`no uv build for ${process.arch}`);
    const top = `uv-${arch}-unknown-linux-musl`;
    fs.mkdirSync(box.at('release', top), { recursive: true });
    fs.copyFileSync(box.at('source', 'uv'), box.at('release', top, 'uv'));
    const archive = box.at('release', `${top}.tar.gz`);
    assert.equal(spawnSync('tar', ['-czf', archive, '-C', box.at('release'), top]).status, 0);
    const checksum = crypto.createHash('sha256').update(fs.readFileSync(archive)).digest('hex');
    const pinned = (script) => script.replace(/^(UV_SHA256_[A-Z0-9_]+)='[0-9a-f]{64}'$/gm, `$1='${checksum}'`);
    const env = { NIBUILD_UV: '', STUB_DOWNLOAD: archive };

    // With the checksum of another file, the download is refused and deleted, and a Python of the machine is used.
    fs.copyFileSync(box.at('source', 'python'), box.at('bin', 'python3.12'));
    const refused = box.run(['--setup-only'], { env });
    assert.equal(refused.status, 0, refused.all);
    assert.match(refused.err, /is not the uv [\d.]+ that this script expects, so it was deleted and is not used\./);
    assert.match(
        refused.err,
        /Warning: no Python could be installed for Toil, so .*\/bin\/python3\.12 of this system is used\./,
    );
    assert.deepEqual(fs.readdirSync(path.join(box.home, `uv-${UV_VERSION}`)), [], 'nothing of the download is kept');
    assert.deepEqual(
        box.calls('python').filter((call) => call[0] === '-m'),
        [
            ['-m', 'venv', path.join(box.home, `toil-${TESTED_TOIL_VERSION}`)],
            ['-m', 'pip', 'install', '--disable-pip-version-check', `toil[cwl]==${TESTED_TOIL_VERSION}`],
        ],
        'the Python of the machine installs with the release alone, without the constraints',
    );

    // With the pinned checksum it is unpacked into the runtime folder and used.
    const good = box.crate('good', { text: pinned });
    fs.rmSync(path.join(box.home, `toil-${TESTED_TOIL_VERSION}`), { recursive: true });
    box.forgetCalls();
    const run = box.run(['--setup-only'], { crate: good, env });
    assert.equal(run.status, 0, run.all);
    const [download] = box.calls('curl');
    assert.equal(
        download.at(-1),
        `https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/${top}.tar.gz`,
        'the pinned release, from its own address',
    );
    assert.ok(fs.existsSync(path.join(box.home, `uv-${UV_VERSION}`, 'uv')));
    assert.deepEqual(fs.readdirSync(path.join(box.home, `uv-${UV_VERSION}`)), ['uv']);
    assert.match(run.out, new RegExp(`niBuild runtime: installed uv ${UV_VERSION.replace(/\./g, '\\.')} in `));
    assert.equal(box.calls('uv').filter((call) => call[0] === 'venv').length, 1);

    // Another crate finds that uv and downloads nothing.
    fs.rmSync(path.join(box.home, `toil-${TESTED_TOIL_VERSION}`), { recursive: true });
    box.forgetCalls();
    assert.equal(box.run(['--setup-only'], { crate: good, env: { NIBUILD_UV: '' } }).status, 0);
    assert.deepEqual(box.calls('curl'), []);

    // Without a download and without a Python, the message says what was fetched, from where, and what it needs.
    const offline = sandbox(t, { programs: [...WITHOUT_TOIL, 'curl'] });
    const failed = offline.run(['--setup-only'], { env: { NIBUILD_UV: '', STUB_PYTHON_TOO_OLD: '1' } });
    assert.equal(failed.status, 1);
    assert.match(
        failed.err,
        new RegExp(
            `Could not download uv ${UV_VERSION.replace(/\./g, '\\.')}\\n {2}from: https://github\\.com/astral-sh/uv/`,
        ),
    );
    assert.match(failed.err, /This step needs internet access/);
    assert.match(failed.err, /NIBUILD_UV can name a uv[\s\S]*Error: there is no Python to run Toil/);
});

test(
    'NIBUILD_PYTHON names the Python to build the environment with, and has to be new enough',
    { skip: SKIP },
    async (t) => {
        const box = sandbox(t, { programs: WITHOUT_TOIL });
        const python = box.at('source', 'python');
        const run = box.run(['--setup-only'], { env: { NIBUILD_PYTHON: python } });
        assert.equal(run.status, 0, run.all);
        assert.deepEqual(box.calls('uv'), [], 'no managed Python is installed');
        assert.match(run.out, /installed Toil [\d.]+ \(.*\/source\/python, named by NIBUILD_PYTHON\)/);

        const old = sandbox(t, { programs: WITHOUT_TOIL });
        const refused = old.run(['--setup-only'], { env: { NIBUILD_PYTHON: python, STUB_PYTHON_TOO_OLD: '1' } });
        assert.equal(refused.status, 1);
        assert.match(refused.err, /Error: NIBUILD_PYTHON names .*, which is not a Python 3\.10 or newer\./);
        assert.deepEqual(old.calls('uv'), [], 'and nothing else is tried in its place');
    },
);

test('with apptainer alone, a singularity link is made in the runtime folder and used', { skip: SKIP }, async (t) => {
    const box = sandbox(t, { programs: ['apptainer', 'sbatch', 'toil-cwl-runner', 'toil', 'cwltool'] });
    const run = box.run(['--setup-only']);
    assert.equal(run.status, 0, run.all);
    const link = path.join(box.home, 'bin', 'singularity');
    assert.equal(fs.readlinkSync(link), box.at('bin', 'apptainer'));
    assert.match(run.out, /niBuild runtime: installed a "singularity" link to apptainer in .*\/niBuild\/bin/);
    assert.equal(
        box.calls('apptainer').filter((call) => call[0] === 'pull').length,
        IMAGES.length,
        'the images are pulled through it',
    );

    // The run finds it through PATH, and so do the jobs that Toil starts.
    fs.writeFileSync(
        box.at('bin', 'toil-cwl-runner'),
        STAND_INS['toil-cwl-runner'].replace(
            'log toil-cwl-runner "$@"',
            'log toil-cwl-runner "$@"\nlog found "$(command -v singularity)"',
        ),
        { mode: 0o755 },
    );
    const again = box.run(['--local']);
    assert.equal(again.status, 0, again.all);
    assert.deepEqual(box.calls('found'), [[link]]);
    assert.doesNotMatch(again.out, /installed a "singularity" link/, 'the link is made once');

    const none = sandbox(t, { programs: ['sbatch', 'toil-cwl-runner', 'toil', 'cwltool'] });
    const refused = none.run(['--setup-only']);
    assert.equal(refused.status, 1);
    assert.match(refused.err, /Error: neither "singularity" nor "apptainer" was found\./);
    assert.equal(fs.existsSync(none.home), false);
});

test(
    'the runtime folder is made with a marker and a README, and a folder of someone else is left alone',
    { skip: SKIP },
    async (t) => {
        const box = sandbox(t, { programs: WITHOUT_TOIL });
        const run = box.run(['--setup-only']);
        assert.equal(run.status, 0, run.all);
        assert.match(run.out, new RegExp(`Created ${box.home}: what niBuild workflows install`));
        assert.deepEqual(fs.readdirSync(box.home).sort(), [
            '.nibuild-runtime',
            'README.txt',
            'images',
            `toil-${TESTED_TOIL_VERSION}`,
        ]);
        const readme = fs.readFileSync(path.join(box.home, 'README.txt'), 'utf8');
        for (const said of [
            /Every niBuild workflow of\nthis account uses it/,
            /safe to delete/,
            /NIBUILD_HOME/,
            /--remove-runtime/,
        ]) {
            assert.match(readme, said);
        }
        assert.match(
            fs.readFileSync(path.join(box.home, 'images', 'images.log'), 'utf8'),
            new RegExp(
                `^${sifFileName(IMAGES[0]).replace(/[.]/g, '\\.')}\\t${IMAGES[0]}\\t[0-9a-f]{64}\\t\\d{4}-\\d\\d-\\d\\d `,
            ),
            'each download is listed: file, image, checksum, date',
        );

        // A folder that holds something and has no marker is not written to.
        const taken = sandbox(t, { programs: WITHOUT_TOIL });
        fs.mkdirSync(path.join(taken.home, 'src'), { recursive: true });
        fs.writeFileSync(path.join(taken.home, 'package.json'), '{}');
        const refused = taken.run(['--setup-only']);
        assert.equal(refused.status, 1);
        assert.match(refused.err, /exists and was not made by a niBuild workflow[\s\S]*export NIBUILD_HOME=/);
        assert.deepEqual(fs.readdirSync(taken.home).sort(), ['package.json', 'src']);
        assert.deepEqual(taken.calls('singularity'), [], 'and nothing was downloaded');
        for (const flag of ['--remove-runtime', '--remove-images']) {
            const kept = taken.run([flag]);
            assert.equal(kept.status, 1, flag);
            assert.match(kept.err, /has no \.nibuild-runtime file[\s\S]*Nothing was removed\./);
        }
        assert.deepEqual(fs.readdirSync(taken.home).sort(), ['package.json', 'src']);

        // NIBUILD_HOME names another folder, and an empty one is taken over.
        const elsewhere = taken.at('runtime');
        fs.mkdirSync(elsewhere);
        assert.equal(taken.run(['--setup-only'], { env: { NIBUILD_HOME: elsewhere } }).status, 0);
        assert.ok(fs.existsSync(path.join(elsewhere, '.nibuild-runtime')));
        assert.deepEqual(fs.readdirSync(taken.home).sort(), ['package.json', 'src']);
        assert.equal(taken.run(['--setup-only'], { env: { NIBUILD_HOME: 'relative/folder' } }).status, 1);
    },
);

test('--remove-runtime keeps the images, --remove-images removes only them', { skip: SKIP }, async (t) => {
    const box = sandbox(t, { programs: ['apptainer', 'sbatch'] });
    assert.equal(box.run(['--setup-only']).status, 0);
    fs.mkdirSync(path.join(box.home, 'python'));
    fs.mkdirSync(path.join(box.home, 'cache'));
    fs.mkdirSync(path.join(box.home, 'uv-0.0.1'));
    const images = fs.readdirSync(path.join(box.home, 'images')).sort();
    assert.equal(images.length, IMAGES.length + 1);

    const runtime = box.run(['--remove-runtime']);
    assert.equal(runtime.status, 0, runtime.all);
    assert.deepEqual(fs.readdirSync(box.home).sort(), ['.nibuild-runtime', 'README.txt', 'images']);
    assert.deepEqual(fs.readdirSync(path.join(box.home, 'images')).sort(), images);
    assert.match(runtime.out, new RegExp(`Kept in ${box.home}: images`));

    // What was removed is put back by the next run.
    assert.equal(box.run(['--setup-only']).status, 0);
    assert.ok(fs.existsSync(path.join(box.home, `toil-${TESTED_TOIL_VERSION}`, '.complete')));

    const removed = box.run(['--remove-images']);
    assert.equal(removed.status, 0, removed.all);
    assert.deepEqual(fs.readdirSync(box.home).sort(), [
        '.nibuild-runtime',
        'README.txt',
        'bin',
        `toil-${TESTED_TOIL_VERSION}`,
    ]);

    // Both together leave nothing, and then there is nothing to remove.
    const both = box.run(['--remove-images', '--remove-runtime']);
    assert.equal(both.status, 0, both.all);
    assert.equal(fs.existsSync(box.home), false, 'the marker and the README go with the last of the rest');
    assert.match(box.run(['--remove-runtime']).out, /Nothing to remove/);

    // Images kept elsewhere are not this script's to delete.
    const own = box.at('my images');
    assert.equal(box.run(['--setup-only'], { env: { CWL_SINGULARITY_CACHE: own } }).status, 0);
    assert.equal(fs.readdirSync(own).filter((name) => name.endsWith('.sif')).length, IMAGES.length);
    assert.equal(fs.existsSync(path.join(box.home, 'images')), false);
    const kept = box.run(['--remove-images'], { env: { CWL_SINGULARITY_CACHE: own } });
    assert.match(kept.out, /This script does not delete it/);
    assert.equal(fs.readdirSync(own).filter((name) => name.endsWith('.sif')).length, IMAGES.length);
});

test(
    'an image that cannot be downloaded stops the setup with what was fetched and from where',
    { skip: SKIP },
    async (t) => {
        const box = sandbox(t);
        const failed = box.run(['--setup-only'], { env: { STUB_PULL_FAILS: '1' } });
        assert.equal(failed.status, 1);
        assert.match(
            failed.err,
            /Error: could not download the image brainlife\/fsl:latest\n {2}from: docker:\/\/brainlife\/fsl:latest\n {2}to: {3}.*\/images\/brainlife_s_fsl:latest\.sif\nThis step needs internet access/,
        );
        assert.deepEqual(fs.readdirSync(path.join(box.home, 'images')), [], 'no partial file and no lock stay behind');
        assert.deepEqual(box.calls('cwltool'), []);

        // A lock left by a process that is gone does not hold up the next run.
        const lock = path.join(box.home, 'images', `.lock-${sifFileName(IMAGES[0])}`);
        fs.mkdirSync(lock);
        fs.writeFileSync(path.join(lock, 'pid'), '999999\n');
        fs.writeFileSync(path.join(lock, 'host'), `${os.hostname()}\n`);
        const run = box.run(['--setup-only']);
        assert.equal(run.status, 0, run.all);
        assert.equal(fs.existsSync(lock), false);

        const invalid = box.crate('invalid', { settings: null });
        fs.writeFileSync(
            path.join(invalid, 'run_workflow.sh'),
            generateRunWorkflowSh('demo', INPUTS, ['fsl image; rm -rf ~']),
        );
        const refused = box.run(['--setup-only'], { crate: invalid });
        assert.equal(refused.status, 1);
        assert.match(
            refused.err,
            /names a tool image that cannot be downloaded as written:\n {2}fsl image; rm -rf ~\n/,
        );
    },
);

test('a workflow that the runner does not accept is reported before anything starts', { skip: SKIP }, async (t) => {
    const box = sandbox(t);
    const failed = box.run([], { env: { STUB_INVALID_WORKFLOW: '1' } });
    assert.equal(failed.status, 1);
    assert.match(
        failed.err,
        /did not pass the check of the runner \(cwltool --validate workflows\/demo\.cwl\):\n {2}ERROR Tool definition failed validation/,
        'what the runner reported follows, without its progress lines',
    );
    assert.deepEqual(box.calls('toil-cwl-runner'), []);

    fs.rmSync(path.join(box.bundle, 'workflows', 'demo_job.yml'));
    const missing = box.run([]);
    assert.equal(missing.status, 1);
    assert.match(missing.err, /Error: workflows\/demo_job\.yml is missing/);
});

test('an input that was left unset is named before anything starts', { skip: SKIP }, async (t) => {
    const box = sandbox(t);
    const leftovers = () => fs.readdirSync(box.root).filter((name) => /^(nibuild-check|stand-in-check)/.test(name));
    const unset = { STUB_UNSET_INPUT: 'bet_input' };

    // A new run: the workflow is checked, then the workflow with its inputs.
    const refused = box.run([], { env: unset });
    assert.equal(refused.status, 1, refused.all);
    assert.equal(
        refused.err,
        [
            'Error: the runner does not accept the inputs in workflows/demo_job.yml',
            '(cwltool --validate workflows/demo.cwl workflows/demo_job.yml):',
            '  ERROR Workflow error, try again with --debug for more information:',
            '  Invalid job input record:',
            "  workflows/demo.cwl:6:3: Missing required input parameter 'bet_input'",
            'The runner names the first problem it finds. Set every input that the workflow',
            'requires in workflows/demo_job.yml, then run this script again.',
            'Nothing was started.',
            '',
        ].join('\n'),
    );
    const checks = box.calls('cwltool');
    assert.deepEqual(checks[0], ['--disable-color', '--validate', 'workflows/demo.cwl']);
    assert.deepEqual(
        [...checks[1].slice(0, 2), ...checks[1].slice(3)],
        ['--disable-color', '--tmp-outdir-prefix', '--validate', 'workflows/demo.cwl', 'workflows/demo_job.yml'],
    );
    assert.match(checks[1][2], new RegExp(`^${box.root}/nibuild-check\\.[A-Za-z0-9]+/$`));
    assert.equal(checks.length, 2);
    assert.deepEqual(leftovers(), [], 'the folder that cwltool makes for the check is removed again');
    assert.deepEqual(box.calls('toil-cwl-runner'), []);
    assert.deepEqual(box.calls('sbatch'), []);
    assert.equal(box.state(), null, 'no run is recorded');
    assert.equal(fs.existsSync(path.join(box.bundle, 'logs')), false);

    // A crate with inputs from a BIDS dataset says what fills them in.
    fs.writeFileSync(path.join(box.bundle, 'resolve_bids.py'), '');
    assert.match(
        box.run([], { env: unset }).err,
        /then run this script again\.\nInputs from a BIDS dataset are filled in by resolve_bids\.py: see README\.md\.\nNothing was started\.\n$/,
    );
    fs.rmSync(path.join(box.bundle, 'resolve_bids.py'));

    // Preparing does not need the inputs yet.
    box.forgetCalls();
    const setup = box.run(['--setup-only'], { env: unset });
    assert.equal(setup.status, 0, setup.all);
    assert.deepEqual(box.calls('cwltool'), [['--disable-color', '--validate', 'workflows/demo.cwl']]);

    // An unfinished run that is discarded stays until the inputs of the new run are accepted.
    box.runnerEndsWith(5);
    assert.equal(box.run(['--local']).status, 5);
    box.runnerEndsWith(0);
    const jobStore = path.join(box.bundle, '.toil_jobstore');
    fs.writeFileSync(path.join(jobStore, 'kept'), '');
    box.forgetCalls();
    const notDiscarded = box.run(['--local', '--fresh'], { env: unset });
    assert.equal(notDiscarded.status, 1);
    assert.match(notDiscarded.err, /does not accept the inputs/);
    assert.ok(fs.existsSync(path.join(jobStore, 'kept')));
    assert.deepEqual(box.calls('toil'), []);

    // A continued run keeps the inputs it was started with, so they are not checked again.
    box.forgetCalls();
    const continued = box.run(['--local', '--restart'], { env: unset });
    assert.equal(continued.status, 0, continued.all);
    assert.deepEqual(box.calls('cwltool'), [['--disable-color', '--validate', 'workflows/demo.cwl']]);
    assert.ok(runnerCall(box).includes('--restart'));
    assert.deepEqual(leftovers(), []);

    // Where no folder can be made for the check, it still runs and cwltool chooses its own.
    box.forgetCalls();
    const elsewhere = path.join(box.root, 'no such folder');
    const plain = box.run(['--local'], { env: { TMPDIR: elsewhere } });
    assert.equal(plain.status, 0, plain.all);
    assert.deepEqual(box.calls('cwltool')[1], [
        '--disable-color',
        '--validate',
        'workflows/demo.cwl',
        'workflows/demo_job.yml',
    ]);
});

test('setup commands and environment variables run once, before everything else', { skip: SKIP }, async (t) => {
    const box = sandbox(t, {
        programs: ['sbatch', 'toil-cwl-runner', 'toil', 'cwltool'],
        execution: {
            // What a module would do: make the container runtime available. The unset variable must not stop it.
            setup: 'echo "setup ran" >> "$STUB_LOG"\nPATH="$EXTRA_BIN:$PATH"\necho "$NOT_SET_ANYWHERE" > /dev/null',
            env: [{ name: 'SITE_SCRATCH', value: '~/scratch space' }],
        },
    });
    fs.mkdirSync(box.at('extra'));
    fs.copyFileSync(box.at('source', 'singularity'), box.at('extra', 'singularity'));
    fs.writeFileSync(
        box.at('bin', 'toil-cwl-runner'),
        STAND_INS['toil-cwl-runner'].replace(
            'log toil-cwl-runner "$@"',
            'log toil-cwl-runner "$@"\nlog environment "${SITE_SCRATCH:-}"',
        ),
        { mode: 0o755 },
    );
    const run = box.run([], { env: { EXTRA_BIN: box.at('extra') } });
    assert.equal(run.status, 0, run.all);
    await box.finished();
    const calls = box.calls();
    assert.deepEqual(calls[0], ['setup ran']);
    assert.equal(
        calls.filter((call) => call[0] === 'setup ran').length,
        1,
        'the background run does not repeat the setup',
    );
    assert.deepEqual(box.calls('environment'), [[box.at('home', 'scratch space')]]);

    // --help, --status and --stop do not run them.
    box.forgetCalls();
    for (const flag of ['--help', '--status', '--stop']) assert.equal(box.run([flag]).status, 0, flag);
    assert.deepEqual(box.calls(), []);
});

/* ── The previous run ─────────────────────────────────────────── */

test('what a new run does about an unfinished one follows the flag, then the setting', { skip: SKIP }, async (t) => {
    const box = sandbox(t);
    const jobStore = path.join(box.bundle, '.toil_jobstore');
    const attempt = (args, crate = box.bundle) => {
        box.forgetCalls();
        return box.run(['--local', ...args], { crate });
    };
    const failRun = (crate = box.bundle) => {
        box.runnerEndsWith(3);
        const failed = attempt(['--fresh'], crate);
        assert.equal(failed.status, 3, failed.all);
        box.runnerEndsWith(0);
        return failed;
    };

    // No job store: a new run with no flag or --fresh, an error with --restart.
    let run = attempt(['--restart']);
    assert.equal(run.status, 1);
    assert.match(run.err, /Error: there is nothing to continue/);
    assert.deepEqual(box.calls('toil-cwl-runner'), []);
    run = attempt(['--fresh']);
    assert.equal(run.status, 0, run.all);
    assert.equal(runnerCall(box).includes('--restart'), false);
    assert.deepEqual(box.calls('toil'), [], 'there was nothing to discard');

    // A failed run keeps its job store and says how to go on.
    const failed = failRun();
    assert.ok(fs.existsSync(jobStore));
    assert.match(
        failed.out,
        /The workflow did not finish: toil-cwl-runner ended with status 3 after [\s\S]*continue with:\n {2}bash run_workflow\.sh --restart\nA continued run keeps the inputs it was started with\. For changes to\nworkflows\/demo_job\.yml or to the workflow to take effect, start over:\n {2}bash run_workflow\.sh --fresh\n/,
    );
    assert.equal(box.state().outcome, 'failed');
    assert.equal(box.state().exit_status, '3');

    assert.match(
        box.run(['--status']).out,
        /FAILED after [\s\S]*After fixing the cause, continue with:\n {2}bash run_workflow\.sh --restart\n/,
    );

    // Job store present, no flag, nothing set: stop and explain both.
    run = attempt([]);
    assert.equal(run.status, 1);
    assert.match(
        run.out,
        /did not finish[\s\S]*bash run_workflow\.sh --restart[\s\S]*bash run_workflow\.sh --fresh[\s\S]*Nothing was started\./,
    );
    assert.deepEqual(box.calls(), [], 'nothing is set up or cleaned for it');
    assert.ok(fs.existsSync(jobStore));

    // --restart keeps the job store and tells Toil to continue.
    fs.writeFileSync(path.join(jobStore, 'kept'), '');
    box.runnerEndsWith(4);
    run = attempt(['--restart']);
    assert.equal(run.status, 4);
    let words = runnerCall(box);
    assert.deepEqual(words.slice(words.indexOf('--jobStore'), words.indexOf('--jobStore') + 3), [
        '--jobStore',
        jobStore,
        '--restart',
    ]);
    assert.ok(fs.existsSync(path.join(jobStore, 'kept')));
    assert.deepEqual(box.calls('toil'), []);
    assert.doesNotMatch(run.err, /Warning: the results folder/, 'a continued run adds to its own results');
    box.runnerEndsWith(0);

    // --fresh cleans it and starts a new run.
    run = attempt(['--fresh']);
    assert.equal(run.status, 0, run.all);
    assert.deepEqual(box.calls('toil'), [['clean', jobStore]]);
    assert.equal(runnerCall(box).includes('--restart'), false);
    assert.equal(fs.existsSync(jobStore), false, 'a run that succeeds leaves no job store');

    // The setting decides when no flag is given, and a flag decides over the setting.
    const resumes = box.crate('resumes', { settings: { onUnfinishedRun: 'restart' } });
    failRun(resumes);
    run = attempt([], resumes);
    assert.equal(run.status, 0, run.all);
    assert.ok(runnerCall(box).includes('--restart'));
    assert.match(run.out, /It is continued, as set for this workflow in\nniBuild/);
    failRun(resumes);
    run = attempt(['--fresh'], resumes);
    assert.equal(runnerCall(box).includes('--restart'), false);
    assert.deepEqual(box.calls('toil'), [['clean', path.join(resumes, '.toil_jobstore')]]);
    // With that setting and nothing to continue, the run is a new one.
    run = attempt([], resumes);
    assert.equal(run.status, 0, run.all);
    assert.equal(runnerCall(box).includes('--restart'), false);

    const startsOver = box.crate('starts_over', { settings: { onUnfinishedRun: 'fresh' } });
    failRun(startsOver);
    run = attempt([], startsOver);
    assert.equal(run.status, 0, run.all);
    assert.deepEqual(box.calls('toil'), [['clean', path.join(startsOver, '.toil_jobstore')]]);
    assert.equal(runnerCall(box).includes('--restart'), false);
    failRun(startsOver);
    run = attempt(['--restart'], startsOver);
    assert.ok(runnerCall(box).includes('--restart'));
    assert.deepEqual(box.calls('toil'), []);
});

test('a run that ended before Toil kept anything is started again, not continued', { skip: SKIP }, async (t) => {
    const box = sandbox(t);
    const jobStore = path.join(box.bundle, '.toil_jobstore');
    const keepsNothing = { STUB_KEEPS_NOTHING: '1' };

    box.runnerEndsWith(1);
    const failed = box.run(['--local'], { env: keepsNothing });
    assert.equal(failed.status, 1, failed.all);
    assert.equal(fs.existsSync(jobStore), false);
    assert.match(
        failed.out,
        /The workflow did not finish: toil-cwl-runner ended with status 1 after .*\n {2}What Toil reported: {2}.*\/logs\/leader\.log\nNothing of this run was kept to continue \(there is no \.toil_jobstore\)\. After\nfixing the cause, start the workflow again with:\n {2}bash run_workflow\.sh\n/,
    );
    assert.doesNotMatch(failed.out, /--restart|--fresh/, 'it does not offer what the script would refuse');
    assert.equal(box.state().outcome, 'failed');

    const status = box.run(['--status']);
    assert.match(
        status.out,
        /FAILED after .*\ntoil-cwl-runner ended with status 1 and kept nothing to continue\.\nAfter fixing the cause, start the workflow again with:\n {2}bash run_workflow\.sh\n/,
    );
    assert.doesNotMatch(status.out, /--restart/);

    // What the advice names is what works: --restart is refused, a plain run starts.
    const refused = box.run(['--local', '--restart']);
    assert.equal(refused.status, 1);
    assert.match(refused.err, /Error: there is nothing to continue/);
    box.runnerEndsWith(0);
    box.forgetCalls();
    const again = box.run(['--local']);
    assert.equal(again.status, 0, again.all);
    assert.equal(runnerCall(box).includes('--restart'), false);

    // The same for a run that was stopped that early, in the background ...
    box.holdRunner();
    assert.equal(box.run([], { env: keepsNothing }).status, 0);
    await runnerStarted(box, 2);
    const stopped = box.run(['--stop']);
    assert.equal(stopped.status, 0, stopped.all);
    assert.match(
        stopped.out,
        /The run has stopped\. It had kept nothing to continue\.\n[\s\S]*Start it again with: {2}bash run_workflow\.sh\n$/,
    );
    assert.doesNotMatch(stopped.out, /--restart|--fresh/);
    assert.equal(box.state().outcome, 'stopped');
    const stoppedStatus = box.run(['--status']).out;
    assert.match(
        stoppedStatus,
        /Stopped after .*\nIt had kept nothing to continue\. Start it again with: {2}bash run_workflow\.sh\n/,
    );
    assert.doesNotMatch(stoppedStatus, /--restart/);
    assert.match(
        fs.readFileSync(path.join(box.bundle, 'logs', 'leader.log'), 'utf8'),
        /The workflow was stopped after .*\. It had kept nothing to continue\.\nStart it again with: {2}bash run_workflow\.sh\n/,
    );

    // ... and for one whose leader was killed outright.
    box.forgetCalls();
    assert.equal(box.run([], { env: keepsNothing }).status, 0);
    await runnerStarted(box);
    const killed = box.state();
    process.kill(Number(killed.pid), 'SIGKILL');
    process.kill(Number(killed.runner_pid), 'SIGKILL');
    await waitFor('the processes to go', () => !fs.existsSync(`/proc/${killed.pid}`));
    const gone = box.run(['--status']).out;
    assert.match(
        gone,
        /Not running: its process is gone and it recorded no end \(it was killed, or the\nmachine was restarted\)\. It had kept nothing to continue\. Start it again with:\n {2}bash run_workflow\.sh\n/,
    );
    assert.doesNotMatch(gone, /--restart/);
});

test(
    'a continued run stays in the results folder and on the batch system it was started with',
    { skip: SKIP },
    async (t) => {
        const box = sandbox(t);
        box.runnerEndsWith(2);
        assert.equal(box.run(['--local', '--results', 'first place']).status, 2);
        box.runnerEndsWith(0);
        box.forgetCalls();
        const run = box.run(['--restart']);
        assert.equal(run.status, 0, run.all);
        const words = runnerCall(box);
        assert.equal(valueAfter(words, '--outdir'), path.join(box.bundle, 'first place'));
        assert.equal(valueAfter(words, '--batchSystem'), 'single_machine');
        assert.match(run.out, /stand-in runner: started/, 'and in the foreground, as a local run is');
    },
);

/* ── A run in the background ──────────────────────────────────── */

test(
    'a run on Slurm goes on in the background: status, a refused second run, the recorded end',
    { skip: SKIP },
    async (t) => {
        const box = sandbox(t);
        box.holdRunner();
        const started = box.run([]);
        assert.equal(started.status, 0, started.all);
        assert.match(
            started.out,
            /The workflow is running in the background on \S+ \(process \d+\)\.\nIt goes on after you log out\.\n {2}Results: {3}.*\/crate\/results\n {2}Log: {7}.*\/crate\/logs\/leader\.log\n {2}Job logs: {2}.*\/crate\/logs\/steps\n {2}Status: {4}bash run_workflow\.sh --status\n {2}Stop: {6}bash run_workflow\.sh --stop\n/,
        );
        assert.doesNotMatch(started.out, /stand-in runner/, 'what Toil reports goes to the log');

        const running = box.state();
        assert.equal(running.state, 'running');
        assert.equal(running.host, os.hostname());
        assert.equal(running.batch_system, 'slurm');
        assert.equal(running.results, path.join(box.bundle, 'results'));
        assert.equal(running.toil_version, TESTED_TOIL_VERSION);
        assert.equal(running.detached, '1');
        assert.match(running.started, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d [+-]\d{4}$/);
        await runnerStarted(box);
        // The background run is its own session, so it outlives the terminal that started it.
        const stat = fs.readFileSync(`/proc/${running.pid}/stat`, 'utf8').split(') ')[1].split(' ');
        assert.equal(stat[3], running.pid, 'it leads a session of its own');

        const status = box.run(['--status']);
        assert.equal(status.status, 0);
        assert.match(status.out, new RegExp(`Running for 0h 00m \\d\\ds \\(process ${running.pid}\\)\\.`));
        assert.match(status.out, /squeue -u "\$USER"/);
        assert.match(status.out, /The end of .*leader\.log:\n[\s\S]* {2}stand-in runner: started\n/);

        // A second run, and a setup that would pull the ground from under it, are refused.
        for (const args of [[], ['--restart'], ['--fresh'], ['--local']]) {
            const second = box.run(args);
            assert.equal(second.status, 1, args.join(' '));
            assert.match(
                second.err,
                new RegExp(`Error: this workflow is already running here \\(process ${running.pid}, `),
            );
        }
        for (const flag of ['--remove-runtime', '--remove-images']) {
            fs.mkdirSync(box.home, { recursive: true });
            fs.writeFileSync(path.join(box.home, '.nibuild-runtime'), '');
            assert.equal(box.run([flag]).status, 1, flag);
        }
        assert.equal(box.calls('toil-cwl-runner').length, 1);

        // On another login node the process cannot be checked: say so, and start nothing.
        const stateFile = path.join(box.bundle, '.nibuild_run');
        const recorded = fs.readFileSync(stateFile, 'utf8');
        fs.writeFileSync(stateFile, recorded.replace(/^host=.*$/m, 'host=login-elsewhere'));
        const elsewhere = box.run(['--status']);
        assert.match(
            elsewhere.out,
            /It was started on login-elsewhere and this is \S+,\nso its process cannot be checked from here/,
        );
        const blocked = box.run([]);
        assert.equal(blocked.status, 1);
        assert.match(
            blocked.err,
            /was started on login-elsewhere[\s\S]*delete\n.*\.nibuild_run and run this script again\./,
        );
        assert.equal(box.run(['--stop']).status, 1);
        fs.writeFileSync(stateFile, recorded);

        box.runnerEndsWith(5);
        box.release();
        const ended = await box.finished();
        assert.equal(ended.outcome, 'failed');
        assert.equal(ended.exit_status, '5');
        assert.equal(ended.run, running.run);
        assert.match(ended.ended, /^\d{4}-\d\d-\d\d /);
        const after = box.run(['--status']);
        assert.match(
            after.out,
            /Finished: the workflow FAILED after 0h 00m \d\ds[\s\S]*toil-cwl-runner ended with status 5\.[\s\S]*bash run_workflow\.sh --restart/,
        );
        assert.match(
            after.out,
            /The workflow did not finish: toil-cwl-runner ended with status 5/,
            'the log holds how it ended',
        );

        // Continuing it in the background, to a good end.
        box.runnerEndsWith(0);
        box.forgetCalls();
        assert.equal(box.run(['--restart']).status, 0);
        const good = await box.finished();
        assert.equal(good.outcome, 'succeeded');
        assert.equal(good.exit_status, '0');
        assert.equal(good.restarted, '1');
        assert.ok(runnerCall(box).includes('--restart'));
        assert.match(box.run(['--status']).out, /Finished: the workflow succeeded after/);
        assert.match(
            fs.readFileSync(path.join(box.bundle, 'logs', 'leader.log'), 'utf8'),
            /===== niBuild run [\s\S]*===== niBuild run [\s\S]*Continuing the previous run/,
        );
    },
);

test('--stop ends a background run through Toil and records that it was stopped', { skip: SKIP }, async (t) => {
    const box = sandbox(t);
    assert.match(box.run(['--stop']).out, /No run of this workflow is active/);
    assert.match(box.run(['--status']).out, /No run has been started in this folder\./);

    box.holdRunner();
    assert.equal(box.run([]).status, 0);
    await runnerStarted(box);
    const { pid, runner_pid: runnerPid } = box.state();

    const stopped = box.run(['--stop']);
    assert.equal(stopped.status, 0, stopped.all);
    assert.match(
        stopped.out,
        /The run has stopped\. What it had completed is kept\.[\s\S]*squeue -u "\$USER"[\s\S]*--restart/,
    );
    assert.deepEqual(
        box.calls('toil-cwl-runner-ended'),
        [['by-signal']],
        'Toil itself was told, so it can cancel its jobs',
    );
    for (const process_ of [pid, runnerPid]) assert.equal(fs.existsSync(`/proc/${process_}`), false);

    const state = box.state();
    assert.equal(state.state, 'finished');
    assert.equal(state.outcome, 'stopped');
    assert.equal(state.exit_status, '1');
    assert.ok(fs.existsSync(path.join(box.bundle, '.toil_jobstore')), 'the job store is kept');
    assert.match(box.run(['--status']).out, /Stopped after [\s\S]*--restart/);

    // A leader that was killed outright leaves a run that is neither active nor ended.
    box.forgetCalls();
    assert.equal(box.run(['--fresh']).status, 0);
    await runnerStarted(box);
    const killed = box.state();
    process.kill(Number(killed.pid), 'SIGKILL');
    process.kill(Number(killed.runner_pid), 'SIGKILL');
    await waitFor('the processes to go', () => !fs.existsSync(`/proc/${killed.pid}`));
    assert.match(box.run(['--status']).out, /Not running: its process is gone and it recorded no end/);
    const asks = box.run([]);
    assert.equal(asks.status, 1);
    assert.match(asks.out, /Nothing was started\./);
});

test('a run in the foreground ends cleanly on Ctrl-C and on a closed terminal', { skip: SKIP }, async (t) => {
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
        const box = sandbox(t);
        box.holdRunner();
        const run = box.start(['--local']);
        await runnerStarted(box);
        run.child.kill(signal);
        const status = await run.ended;
        assert.equal(status, 1, `${signal}: ${run.out}`);
        assert.deepEqual(box.calls('toil-cwl-runner-ended'), [['by-signal']], signal);
        assert.equal(box.state().outcome, 'stopped', signal);
        assert.match(run.out, /Stopping: Toil is told to end[\s\S]*The workflow was stopped after/, signal);
        assert.match(
            fs.readFileSync(path.join(box.bundle, 'logs', 'leader.log'), 'utf8'),
            /The workflow was stopped after/,
        );
    }
});

test('without setsid the background run still starts', { skip: SKIP }, async (t) => {
    const box = sandbox(t, { tools: SYSTEM_TOOLS.filter((tool) => tool !== 'setsid') });
    const run = box.run(['--detach', '--local']);
    assert.equal(run.status, 0, run.all);
    assert.match(run.out, /running in the background/);
    assert.doesNotMatch(run.out, /Job logs:/, 'which a run without Slurm does not have');
    assert.equal((await box.finished()).outcome, 'succeeded');
    assert.equal(box.state().batch_system, 'single_machine');
});

/* ── Help ─────────────────────────────────────────────────────── */

test('--help lists the options, the inputs and the folders in use, and starts nothing', { skip: SKIP }, async (t) => {
    const box = sandbox(t, { execution: { resultsDir: '$SCRATCH/out' }, programs: [] });
    for (const flag of ['--help', '-h']) {
        const help = box.run(['--local', flag]);
        assert.equal(help.status, 0, help.all);
        for (const option of [
            '--setup-only',
            '--restart',
            '--fresh',
            '--results DIR',
            '--local',
            '--foreground',
            '--detach',
            '--status',
            '--stop',
            '--remove-runtime',
            '--remove-images',
        ]) {
            assert.ok(help.out.includes(`  ${option} `), option);
        }
        assert.match(help.out, /bet_input {2}\(File\)/);
        assert.match(help.out, /Results folder: {13}\$SCRATCH\/out\n/);
        assert.ok(help.out.includes(`  ${box.home}\n`));
        assert.ok(help.out.includes(`  ${path.join(box.home, 'images')}\n`));
    }
    assert.match(
        box.run(['--help', '--results', '/elsewhere']).out,
        /Results folder: {13}\/elsewhere {2}\(from the command line\)/,
    );
    assert.deepEqual(box.calls(), []);
    assert.equal(fs.existsSync(box.home), false);
});
