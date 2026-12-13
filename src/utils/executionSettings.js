/**
 * Execution settings: how an exported workflow is run.
 *
 * They are edited in the Execution tab of the utility bar and kept in two places:
 *  - a tool node's `data.resources`: the cores and memory that its step asks for,
 *    as { cores, memoryGB };
 *  - the workspace's `execution`: the defaults for all steps, the scheduler job
 *    settings, setup commands, environment variables and Toil options.
 * Both are saved with the workflow and built into the exported crate: the
 * resources go into the workflow's CWL (buildWorkflow.js), everything else into
 * run_workflow.sh and the scheduler scripts (workflowTemplates.js).
 *
 * Whatever reads the stored settings goes through `normalizeExecution` or
 * `normalizeResources` first. They keep the values that are valid and complete
 * and leave the rest out, so nothing else has to validate again.
 */
import catalogue from '../data/toilOptions.json' with { type: 'json' };

/* ── Toil option catalogue ────────────────────────────────────── */

/**
 * Every option of toil-cwl-runner that the Execution tab offers by name, as
 * { flag, group, type: 'switch' | 'choice' | 'value', choices?, metavar?,
 * multiple?, repeatable?, help }. `multiple` marks an option that takes several
 * words, `repeatable` one that may be given more than once. Written by
 * scripts/exportToilOptions.py.
 */
export const TOIL_OPTIONS = catalogue.options;

/** The Toil release that TOIL_OPTIONS was read from. */
export const TOIL_OPTIONS_VERSION = catalogue.toilVersion;

const TOIL_OPTION_BY_FLAG = new Map(TOIL_OPTIONS.map((option) => [option.flag, option]));

/** The catalogue entry of a flag, or null for a flag the catalogue does not list. */
export const findToilOption = (flag) => TOIL_OPTION_BY_FLAG.get(flag) || null;

/* ── Single values ────────────────────────────────────────────── */

const MAX_CORES = 1024;
const MAX_MEMORY_GB = 65536;
const MIB_PER_GB = 1024;

/** What a step gets when neither the workflow nor its tool asks for anything (the CWL defaults). */
export const CWL_DEFAULT_CORES = 1;
export const CWL_DEFAULT_RAM_MIB = 256;

/** A queue, partition, account, project or parallel environment: one word that needs no quoting. */
const SCHEDULER_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.@:,+/-]{0,63}$/;
const TIME_LIMIT = /^(\d{1,4}):([0-5]\d):([0-5]\d)$/;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const TOIL_FLAG = /^--[A-Za-z][A-Za-z0-9-]*$/;
/** Characters that would end the line a value is written on. */
const LINE_BREAK = /[\r\n\0]/;

const PARSERS = {
    cores(text) {
        const cores = Number(text);
        if (!/^\d+$/.test(text) || cores < 1 || cores > MAX_CORES) {
            return { error: `A whole number from 1 to ${MAX_CORES}.` };
        }
        return { value: cores };
    },
    memoryGB(text) {
        const gb = Number(text);
        if (!/^(\d+\.?\d*|\.\d+)$/.test(text) || gb * MIB_PER_GB < 1 || gb > MAX_MEMORY_GB) {
            return { error: 'A number of gigabytes, for example 4 or 0.5.' };
        }
        return { value: gb };
    },
    name(text) {
        if (!SCHEDULER_NAME.test(text)) {
            return { error: 'One name without spaces: letters, digits and . _ - , : @ + /' };
        }
        return { value: text };
    },
    time(text) {
        const parts = TIME_LIMIT.exec(text);
        if (!parts || parts.slice(1).every((part) => Number(part) === 0)) {
            return { error: 'Hours, minutes and seconds as HH:MM:SS, for example 12:00:00.' };
        }
        return { value: `${parts[1].padStart(2, '0')}:${parts[2]}:${parts[3]}` };
    },
};

/**
 * Read one setting from what was typed or stored. Returns { value } when it is
 * valid, with `value` undefined for an empty field, and { error } otherwise.
 * `kind` is one of the keys of PARSERS.
 */
export function parseSetting(kind, input) {
    const text = input === undefined || input === null ? '' : String(input).trim();
    if (text === '') return { value: undefined };
    return PARSERS[kind](text);
}

/** The single-value settings of a workspace's `execution`, in the order the Changes tab lists them. */
export const EXECUTION_FIELDS = [
    { key: 'stepCores', kind: 'cores', label: 'Default Cores' },
    { key: 'stepMemoryGB', kind: 'memoryGB', label: 'Default Memory (GB)' },
    { key: 'partition', kind: 'name', label: 'Partition or Queue' },
    { key: 'account', kind: 'name', label: 'Account or Project' },
    { key: 'leaderTime', kind: 'time', label: 'Workflow Time Limit' },
    { key: 'leaderMemoryGB', kind: 'memoryGB', label: 'Workflow Job Memory (GB)' },
    { key: 'stepTime', kind: 'time', label: 'Step Time Limit' },
    { key: 'parallelEnv', kind: 'name', label: 'Parallel Environment' },
];

/** The settings of a node's `resources`. */
export const RESOURCE_FIELDS = [
    { key: 'cores', kind: 'cores', label: 'Cores' },
    { key: 'memoryGB', kind: 'memoryGB', label: 'Memory (GB)' },
];

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function validFields(fields, raw) {
    const valid = {};
    for (const { key, kind } of fields) {
        const { value } = parseSetting(kind, raw[key]);
        if (value !== undefined) valid[key] = value;
    }
    return valid;
}

/** The valid part of a node's `resources`: { cores?, memoryGB? }. */
export function normalizeResources(raw) {
    return isPlainObject(raw) ? validFields(RESOURCE_FIELDS, raw) : {};
}

/* ── Shell text ───────────────────────────────────────────────── */

/**
 * A word for bash in double quotes: what starts with "$" in it ($VARIABLE,
 * $(command)) is filled in when the script runs, every other character stands
 * for itself.
 */
const shDouble = (text) => `"${String(text).replace(/[\\"`]/g, '\\$&')}"`;

/** "~/logs" means the home folder to whoever types it, but bash leaves a quoted "~" alone. */
const expandTilde = (text) => text.replace(/^~(?=\/|$)/, '$HOME');

/**
 * Split a line of command-line arguments the way a shell does, without running
 * anything. Returns each argument as a double-quoted bash word in which
 * $VARIABLES are still filled in, unless the text had them in single quotes or
 * after a backslash. Returns null when a quote is left open or the line ends in
 * a backslash.
 */
export function shellWords(text) {
    const words = [];
    let word = null; // the word being read, already escaped for double quotes
    let quote = null; // the quote character the reader is inside of
    // `literal` characters stand for themselves; in the others a "$" still starts a variable.
    const add = (ch, literal) => {
        word = (word ?? '') + (/[\\"`]/.test(ch) || (literal && ch === '$') ? `\\${ch}` : ch);
    };
    for (let position = 0; position < text.length; position++) {
        const ch = text[position];
        if (quote === "'") {
            if (ch === "'") quote = null;
            else add(ch, true);
        } else if (quote === '"') {
            if (ch === '"') quote = null;
            else if (ch === '\\' && /[\\"$`]/.test(text[position + 1] ?? '')) add(text[++position], true);
            else add(ch, false);
        } else if (ch === "'" || ch === '"') {
            quote = ch;
            word ??= '';
        } else if (ch === '\\') {
            if (position + 1 >= text.length) return null;
            add(text[++position], true);
        } else if (/\s/.test(ch)) {
            if (word !== null) words.push(`"${word}"`);
            word = null;
        } else if (ch === '~' && word === null && /^(\/|\s|$)/.test(text.slice(position + 1))) {
            // "~/logs" at the start of a word is the home folder, which bash only fills in unquoted.
            word = '$HOME';
        } else {
            add(ch, false);
        }
    }
    if (quote) return null;
    if (word !== null) words.push(`"${word}"`);
    return words;
}

/* ── A workspace's execution settings ─────────────────────────── */

/** Setup commands as typed, without the blank lines around them and without trailing spaces. */
function cleanSetup(raw) {
    if (typeof raw !== 'string' || raw.includes('\0')) return '';
    const lines = raw.split(/\r?\n/).map((line) => line.trimEnd());
    while (lines.length > 0 && lines[0].trim() === '') lines.shift();
    while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop();
    return lines.join('\n');
}

/** True when `text` can be written as extra toil-cwl-runner arguments (see `shellWords`). */
export function isArgumentLine(text) {
    return typeof text === 'string' && !LINE_BREAK.test(text) && shellWords(text) !== null;
}

/** True when a name can be exported as an environment variable. */
export const isEnvName = (name) => typeof name === 'string' && ENV_NAME.test(name);

/** True when a value fits on the one line it is written on. */
export const isSingleLine = (value) => typeof value === 'string' && !LINE_BREAK.test(value);

/** The rows that are complete, one per key: a later row with the same key replaces the earlier one. */
function completeRows(raw, keyOf, valueOf) {
    const rows = new Map();
    for (const row of Array.isArray(raw) ? raw : []) {
        if (!isPlainObject(row)) continue;
        const key = keyOf(row);
        const value = key === undefined ? undefined : valueOf(row);
        if (value !== undefined) rows.set(key, value);
    }
    return rows;
}

/**
 * The value of a Toil option row in the form its option takes, or undefined
 * when the row cannot be passed on (yet): `true` for a switch, one of the
 * listed choices for a choice, a one-line text for the rest. A stored `true`
 * stands for "True" where the option takes a choice, which keeps a workflow
 * usable when a switch becomes a True/False option in a later Toil release.
 * A flag that the catalogue does not list keeps what it has, `true` or a text.
 */
export function toilOptionValue({ flag, value }) {
    const option = findToilOption(flag);
    const text = value === true ? 'True' : isSingleLine(value) ? value.trim() : '';
    if (option ? option.type === 'switch' : value === true) {
        return text.toLowerCase() === 'true' ? true : undefined;
    }
    if (option?.type === 'choice') {
        return option.choices.find((choice) => choice.toLowerCase() === text.toLowerCase());
    }
    return value !== true && text !== '' ? text : undefined;
}

/**
 * The valid and complete part of a workspace's `execution`. Unset settings are
 * absent, so two workspaces with the same effective settings normalize to
 * equal objects, and {} means "nothing set":
 *   {
 *     stepCores, stepMemoryGB,                       defaults for every step
 *     partition, account,                            leader and step jobs
 *     leaderTime, leaderMemoryGB,                    the job that runs Toil
 *     stepTime, parallelEnv,                         step jobs
 *     setup: 'line\nline',                           commands run before the workflow
 *     env: [{ name, value }],                        exported before the workflow
 *     toilOptions: [{ flag, value: string | true }], true marks a switch (see toilOptionValue)
 *     extraArgs: '--any other arguments',
 *   }
 * Rows still being filled in (no name, no value) are left out.
 */
export function normalizeExecution(raw) {
    if (!isPlainObject(raw)) return {};
    const settings = validFields(EXECUTION_FIELDS, raw);

    const setup = cleanSetup(raw.setup);
    if (setup) settings.setup = setup;

    const env = completeRows(
        raw.env,
        (row) => (isEnvName(row.name) ? row.name : undefined),
        (row) => (isSingleLine(row.value) ? row.value : undefined),
    );
    if (env.size > 0) settings.env = [...env].map(([name, value]) => ({ name, value }));

    const toilOptions = completeRows(
        raw.toilOptions,
        (row) => (typeof row.flag === 'string' && TOIL_FLAG.test(row.flag) ? row.flag : undefined),
        toilOptionValue,
    );
    if (toilOptions.size > 0) settings.toilOptions = [...toilOptions].map(([flag, value]) => ({ flag, value }));

    const extraArgs = typeof raw.extraArgs === 'string' ? raw.extraArgs.trim() : '';
    if (extraArgs && isArgumentLine(extraArgs)) settings.extraArgs = extraArgs;

    return settings;
}

/** Normalized settings ready to store with a saved workflow: undefined when nothing is set. */
export function executionToSave(raw) {
    const settings = normalizeExecution(raw);
    return Object.keys(settings).length > 0 ? settings : undefined;
}

/* ── Changes tab ──────────────────────────────────────────────── */

const NO_CHANGES = Object.freeze([]);

/** Rows of a list setting that differ, one per key: [{ key, saved, current }], null meaning "not set". */
function listChanges(saved = [], current = [], keyOf, valueOf) {
    const before = new Map(saved.map((row) => [keyOf(row), valueOf(row)]));
    const after = new Map(current.map((row) => [keyOf(row), valueOf(row)]));
    const rows = [];
    for (const key of new Set([...before.keys(), ...after.keys()])) {
        if (before.get(key) !== after.get(key)) {
            rows.push({ key, saved: before.get(key) ?? null, current: after.get(key) ?? null });
        }
    }
    return rows;
}

/**
 * What differs between the execution settings of a saved workflow and of a
 * workspace, as rows for the Changes tab (the shapes `settingRows` in
 * workflowDiff.js describes):
 *  - single value: { property, displayName, saved, current }
 *  - list:         { property, displayName, subChanges: [{ key, saved, current }] }
 * Empty when the two are set the same.
 */
export function executionChanges(savedRaw, currentRaw) {
    if (!savedRaw && !currentRaw) return NO_CHANGES;
    const saved = normalizeExecution(savedRaw);
    const current = normalizeExecution(currentRaw);
    const rows = [];

    for (const { key, label } of EXECUTION_FIELDS) {
        if (saved[key] !== current[key]) {
            rows.push({ property: key, displayName: label, saved: saved[key] ?? null, current: current[key] ?? null });
        }
    }
    if (saved.setup !== current.setup) {
        const lines = (text) => (text ? text.split('\n') : null);
        rows.push({
            property: 'setup',
            displayName: 'Setup Commands',
            saved: lines(saved.setup),
            current: lines(current.setup),
        });
    }
    const env = listChanges(
        saved.env,
        current.env,
        (row) => row.name,
        // An empty value is still a set variable.
        (row) => row.value || '(empty)',
    );
    if (env.length > 0) rows.push({ property: 'env', displayName: 'Environment', subChanges: env });

    const toilOptions = listChanges(
        saved.toilOptions,
        current.toilOptions,
        (row) => row.flag,
        (row) => (row.value === true ? 'on' : row.value),
    );
    if (toilOptions.length > 0) {
        rows.push({ property: 'toilOptions', displayName: 'Toil Options', subChanges: toilOptions });
    }
    if (saved.extraArgs !== current.extraArgs) {
        rows.push({
            property: 'extraArgs',
            displayName: 'Other Toil Arguments',
            saved: saved.extraArgs ?? null,
            current: current.extraArgs ?? null,
        });
    }
    return rows;
}

/* ── Step resources in CWL ────────────────────────────────────── */

export const gbToMiB = (gb) => Math.round(gb * MIB_PER_GB);

/** Mebibytes as gigabytes for display: 4096 is 4, 8000 is 7.81. */
export const mibToGB = (mib) => Number((mib / MIB_PER_GB).toFixed(2));

/**
 * What a tool's own ResourceRequirement asks for, as { cores, ramMiB }: a
 * number, a CWL expression (text), or undefined when it does not say. A request
 * that only names a maximum asks for that much.
 * `toolResources` is `resources` of the tool's definition (see `stepResourceRequirement`).
 */
export function toolOwnRequest(toolResources) {
    const own = toolResources?.requirement || {};
    return { cores: own.coresMin ?? own.coresMax, ramMiB: own.ramMin ?? own.ramMax };
}

/**
 * The `ResourceRequirement` to write on a workflow step, or null when the step
 * needs none of its own.
 *
 * Each of cores and memory comes from the first source that has it: the node's
 * own setting, the request in the tool's CWL file, the workspace's default for
 * all steps. CWL does not merge two ResourceRequirements field by field (the
 * step's replaces the tool's as a whole), so the result is complete: it
 * carries over whatever the tool's own request holds.
 *
 * @param {Object} nodeResources - the node's `resources`
 * @param {Object|null} toolResources - `resources` of the tool's definition:
 *        { requirement: <the tool file's ResourceRequirement>, strict }
 * @param {Object} execution - the workspace's `execution` (its step defaults are read)
 */
export function stepResourceRequirement(nodeResources, toolResources, execution) {
    const node = normalizeResources(nodeResources);
    const defaults = normalizeExecution(execution);
    const own = toolResources?.requirement || {};
    const asked = toolOwnRequest(toolResources);
    const requirement = { ...own };

    if (node.cores !== undefined) requirement.coresMin = node.cores;
    else if (asked.cores === undefined && defaults.stepCores !== undefined) requirement.coresMin = defaults.stepCores;

    if (node.memoryGB !== undefined) requirement.ramMin = gbToMiB(node.memoryGB);
    else if (asked.ramMiB === undefined && defaults.stepMemoryGB !== undefined) {
        requirement.ramMin = gbToMiB(defaults.stepMemoryGB);
    }

    // Nothing set in the Execution tab applies here: the tool's own request stands as it is.
    if (requirement.coresMin === own.coresMin && requirement.ramMin === own.ramMin) return null;

    // A maximum below the new minimum would make the request impossible to meet.
    for (const [min, max] of [
        ['coresMin', 'coresMax'],
        ['ramMin', 'ramMax'],
    ]) {
        if (typeof requirement[max] === 'number' && requirement[max] < requirement[min]) delete requirement[max];
    }
    return requirement;
}

/**
 * The cores a workflow step asks for: `stepRequirement` is the
 * ResourceRequirement written on the step, if any, which otherwise leaves it to
 * the tool's own. Infinity when a CWL expression decides it at run time.
 */
export function stepCores(stepRequirement, toolResources) {
    const cores = stepRequirement
        ? (stepRequirement.coresMin ?? stepRequirement.coresMax)
        : toolOwnRequest(toolResources).cores;
    if (cores === undefined) return CWL_DEFAULT_CORES;
    return typeof cores === 'number' ? cores : Infinity;
}

/**
 * In a tool's CWL document, move its ResourceRequirement from `requirements` to
 * `hints` (in place). A tool's `requirements` beat the ones on a workflow step,
 * its `hints` do not, so this is what lets a step's own request take effect.
 * The tool's request still applies to steps that state none.
 */
export function moveResourceRequirementToHints(cwlDoc) {
    const { requirements } = cwlDoc;
    let moved = null;
    if (Array.isArray(requirements)) {
        const index = requirements.findIndex((entry) => entry?.class === 'ResourceRequirement');
        if (index === -1) return;
        const { class: _class, ...fields } = requirements.splice(index, 1)[0];
        moved = fields;
    } else if (isPlainObject(requirements) && isPlainObject(requirements.ResourceRequirement)) {
        moved = requirements.ResourceRequirement;
        delete requirements.ResourceRequirement;
    } else {
        return;
    }
    if ((Array.isArray(requirements) ? requirements : Object.keys(requirements)).length === 0) {
        delete cwlDoc.requirements;
    }

    if (Array.isArray(cwlDoc.hints)) {
        cwlDoc.hints = cwlDoc.hints.filter((entry) => entry?.class !== 'ResourceRequirement');
        cwlDoc.hints.push({ class: 'ResourceRequirement', ...moved });
    } else {
        cwlDoc.hints = { ...cwlDoc.hints, ResourceRequirement: moved };
    }
}

/* ── Exported scripts ─────────────────────────────────────────── */

/** Gigabytes as a scheduler writes them: whole gigabytes, or megabytes when there is a fraction. */
const schedulerMemory = (gb, gigabyteUnit, megabyteUnit) =>
    Number.isInteger(gb) ? `${gb}${gigabyteUnit}` : `${gbToMiB(gb)}${megabyteUnit}`;

/**
 * What the scheduler scripts (slurm.sh, pbs.sh, sge.sh) take from the settings
 * for the job that runs Toil. Unset values are null, except `time` and the
 * memory amounts, which fall back to what the scripts have always asked for.
 */
export function leaderJobSettings(execution) {
    const settings = normalizeExecution(execution);
    const memoryGB = settings.leaderMemoryGB ?? 4;
    return {
        time: settings.leaderTime ?? '12:00:00',
        hasOwnTime: settings.leaderTime !== undefined,
        memory: {
            slurm: schedulerMemory(memoryGB, 'G', 'M'),
            pbs: schedulerMemory(memoryGB, 'gb', 'mb'),
            sge: schedulerMemory(memoryGB, 'G', 'M'),
        },
        partition: settings.partition ?? null,
        account: settings.account ?? null,
        parallelEnv: settings.parallelEnv ?? 'smp',
        hasSetup: settings.setup !== undefined,
    };
}

/** One Toil option as the bash words that pass it to toil-cwl-runner. */
function toilOptionWords({ flag, value }) {
    if (value === true) return [flag];
    // An option that takes several words: --preserve-environment VAR1 VAR2
    if (findToilOption(flag)?.multiple) return [flag, ...value.split(/\s+/).map(shDouble)];
    // "--flag=value" keeps a value that starts with "-" from being read as another option.
    return [shDouble(`${flag}=${expandTilde(value)}`)];
}

/**
 * The parts of run_workflow.sh that come from the execution settings, each as
 * script text ending in a blank line, or '' when the settings ask for nothing:
 *   { setup, toilOptions, schedulers }
 * `setup` runs early (setup commands, then environment variables). The other
 * two run just before Toil starts, in this order: `toilOptions` declares the
 * bash array `toil_options`, which `schedulers` reads.
 *
 * `maxStepCores` is the largest number of cores any step asks for: Grid Engine
 * needs a parallel environment as soon as it is more than one.
 */
export function runScriptSections(execution, { maxStepCores = 1 } = {}) {
    const settings = normalizeExecution(execution);
    const section = (lines) => (lines.length > 0 ? `${lines.join('\n')}\n\n` : '');

    const setup = [];
    if (settings.setup) {
        setup.push(
            "# ── Setup commands (set in niBuild's Execution tab) ──",
            '# They run without "set -eu", which module and activation scripts often do',
            '# not allow for.',
            'set +eu',
            ...settings.setup.split('\n'),
            'set -eu',
        );
    }
    if (settings.env) {
        if (setup.length > 0) setup.push('');
        setup.push(
            "# ── Environment variables (set in niBuild's Execution tab) ──",
            ...settings.env.map(({ name, value }) => `export ${name}=${shDouble(expandTilde(value))}`),
        );
    }

    // Toil takes scheduler settings for the step jobs from the environment. A
    // value that is already there, from the caller or from the lines above,
    // wins over the single values and is added to the argument lists.
    const { partition, account, stepTime } = settings;
    const explicitSlurmArgs = settings.toilOptions?.find((option) => option.flag === '--slurmArgs');
    const added = (name, separator = ' ') => `\${${name}:+${separator}$${name}}`;
    const fallback = (name, value) => `export ${name}="\${${name}:-${value}}"`;

    const slurm = [];
    if (partition) slurm.push(fallback('TOIL_SLURM_PARTITION', partition));
    if (stepTime) slurm.push(fallback('TOIL_SLURM_TIME', stepTime));
    // With --slurmArgs among the Toil options, the account travels in that option (see below).
    if (account && !explicitSlurmArgs) {
        slurm.push(`export TOIL_SLURM_ARGS="--account=${account}${added('TOIL_SLURM_ARGS')}"`);
    }

    const torque = [];
    const torqueArgs = [partition && `-q ${partition}`, account && `-A ${account}`].filter(Boolean);
    if (torqueArgs.length > 0) {
        torque.push(`export TOIL_TORQUE_ARGS="${torqueArgs.join(' ')}${added('TOIL_TORQUE_ARGS')}"`);
    }
    if (stepTime) torque.push(`export TOIL_TORQUE_REQS="walltime=${stepTime}${added('TOIL_TORQUE_REQS', ',')}"`);

    const gridEngine = [];
    const gridEngineArgs = [
        partition && `-q ${partition}`,
        account && `-P ${account}`,
        stepTime && `-l h_rt=${stepTime}`,
    ].filter(Boolean);
    if (gridEngineArgs.length > 0) {
        gridEngine.push(`export TOIL_GRIDENGINE_ARGS="${gridEngineArgs.join(' ')}${added('TOIL_GRIDENGINE_ARGS')}"`);
    }
    if (settings.parallelEnv || maxStepCores > 1) {
        gridEngine.push(fallback('TOIL_GRIDENGINE_PE', settings.parallelEnv ?? 'smp'));
    }

    const words = [];
    for (const option of settings.toilOptions || []) {
        if (option === explicitSlurmArgs && account) {
            words.push(...toilOptionWords({ flag: option.flag, value: `--account=${account} ${option.value}` }));
        } else {
            words.push(...toilOptionWords(option));
        }
    }
    if (settings.extraArgs) words.push(...shellWords(settings.extraArgs));
    const toilOptions = [];
    if (words.length > 0) {
        toilOptions.push(
            "# ── Toil options (set in niBuild's Execution tab) ──",
            "# They are passed after this script's own --workDir and --outdir and before",
            '# the options given on the command line. Where two name the same option, the',
            '# later one wins.',
            'toil_options=(',
            ...words.map((word) => `  ${word}`),
            ')',
        );
    }

    const schedulers = [];
    const cases = [
        ['slurm', slurm],
        ['torque', torque],
        ['grid_engine', gridEngine],
    ].filter(([, lines]) => lines.length > 0);
    if (cases.length > 0) {
        schedulers.push(
            "# ── Scheduler settings for the step jobs (set in niBuild's Execution tab) ──",
            '# Toil reads them from the environment. They depend on the batch system of',
            '# this run: single_machine unless --batchSystem names another one.',
            'batch_system=single_machine',
            'previous_arg=""',
            `for arg in ${words.length > 0 ? '"${toil_options[@]}" ' : ''}"$@"; do`,
            '  if [ "$previous_arg" = "--batchSystem" ]; then',
            '    batch_system="$arg"',
            '  fi',
            '  case "$arg" in',
            '    --batchSystem=*) batch_system="${arg#--batchSystem=}" ;;',
            '  esac',
            '  previous_arg="$arg"',
            'done',
            'case "$batch_system" in',
            ...cases.flatMap(([name, lines]) => [`  ${name})`, ...lines.map((line) => `    ${line}`), '    ;;']),
            'esac',
        );
    }

    return { setup: section(setup), toilOptions: section(toilOptions), schedulers: section(schedulers) };
}
