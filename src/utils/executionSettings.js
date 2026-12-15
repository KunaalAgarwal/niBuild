/**
 * Execution settings: how an exported workflow is run.
 *
 * They are edited in the Execution tab of the utility bar and kept in two places:
 *  - a tool node's `data.resources`: the cores and memory that its step asks for,
 *    as { cores, memoryGB };
 *  - the workspace's `execution`: the defaults for all steps, the Slurm
 *    settings of the step jobs, the results folder, what to do about an
 *    unfinished run, setup commands, environment variables and Toil options.
 * Both are saved with the workflow and built into the exported crate: the
 * resources go into the workflow's CWL (buildWorkflow.js), everything else into
 * run_workflow.sh (workflowTemplates.js).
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

/** The cores a step gets when neither the workflow nor its tool asks for any (the CWL default). */
export const CWL_DEFAULT_CORES = 1;

/**
 * The memory a step gets when the step, its tool and the default for all steps
 * give none. CWL's own default of 256 MiB is too little for neuroimaging tools,
 * and a scheduler stops a job that goes over what it asked for.
 */
export const BASELINE_STEP_MEMORY_GB = 4;

/** Where an exported workflow writes its results when no folder is set: inside the bundle folder. */
export const DEFAULT_RESULTS_DIR = 'results';

/** What an exported workflow does when it finds a previous run that did not finish. */
export const UNFINISHED_RUN_POLICIES = ['ask', 'continue', 'fresh'];

/** A Slurm partition or account: one word that needs no quoting. */
const SCHEDULER_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.@:,+/-]{0,63}$/;
const TIME_LIMIT = /^(\d{1,4}):([0-5]\d):([0-5]\d)$/;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const TOIL_FLAG = /^--[A-Za-z][A-Za-z0-9-]*$/;
/** Characters that would end the line a value is written on. */
const LINE_BREAK = /[\r\n\0]/;

/**
 * What each kind of single value has to be, in words. It is the message for a
 * value that is not, and what callers are told to send (the authoring API).
 */
const EXPECTED = {
    cores: `A whole number from 1 to ${MAX_CORES}.`,
    memoryGB: 'A number of gigabytes, for example 4 or 0.5.',
    name: 'One name without spaces: letters, digits and . _ - , : @ + /',
    time: 'Hours, minutes and seconds as HH:MM:SS, for example 12:00:00.',
    path: 'One folder path on one line.',
    unfinishedRun: `One of: ${UNFINISHED_RUN_POLICIES.join(', ')}.`,
};

const PARSERS = {
    cores(text) {
        const cores = Number(text);
        if (!/^\d+$/.test(text) || cores < 1 || cores > MAX_CORES) return { error: EXPECTED.cores };
        return { value: cores };
    },
    memoryGB(text) {
        const gb = Number(text);
        if (!/^(\d+\.?\d*|\.\d+)$/.test(text) || gb * MIB_PER_GB < 1 || gb > MAX_MEMORY_GB) {
            return { error: EXPECTED.memoryGB };
        }
        return { value: gb };
    },
    name(text) {
        if (!SCHEDULER_NAME.test(text)) return { error: EXPECTED.name };
        return { value: text };
    },
    time(text) {
        const parts = TIME_LIMIT.exec(text);
        if (!parts || parts.slice(1).every((part) => Number(part) === 0)) return { error: EXPECTED.time };
        return { value: `${parts[1].padStart(2, '0')}:${parts[2]}:${parts[3]}` };
    },
    path(text) {
        if (LINE_BREAK.test(text)) return { error: EXPECTED.path };
        return { value: text };
    },
    unfinishedRun(text) {
        if (!UNFINISHED_RUN_POLICIES.includes(text)) return { error: EXPECTED.unfinishedRun };
        // "ask" is what happens with nothing set, so it is stored as nothing.
        return { value: text === 'ask' ? undefined : text };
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
    { key: 'partition', kind: 'name', label: 'Partition' },
    { key: 'account', kind: 'name', label: 'Account' },
    { key: 'stepTime', kind: 'time', label: 'Step Time Limit' },
    { key: 'resultsDir', kind: 'path', label: 'Results Folder' },
    { key: 'onUnfinishedRun', kind: 'unfinishedRun', label: 'Unfinished Run' },
];

/**
 * The other settings of a workspace's `execution`, a text or a list each, by
 * key: the name the Changes tab gives it, and what its value has to be.
 */
const OTHER_EXECUTION_FIELDS = {
    setup: {
        label: 'Setup Commands',
        expects: 'Shell lines as one text. They run before the workflow, on the machine that starts it.',
    },
    env: {
        label: 'Environment',
        expects: 'A list of { name, value }: the name of an environment variable, and a one-line text.',
    },
    toilOptions: {
        label: 'Toil Options',
        expects:
            'A list of { flag, value }: an option of toil-cwl-runner, and true for an option without a value, one of the choices of an option that has them, or a one-line text.',
    },
    extraArgs: {
        label: 'Other Toil Arguments',
        expects: 'More arguments for toil-cwl-runner on one line, quoted the way a shell reads them.',
    },
};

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
 *     partition, account, stepTime,                  the Slurm jobs of the steps
 *     resultsDir,                                    where the results go ("results" when unset)
 *     onUnfinishedRun: 'continue' | 'fresh',          unset means "ask"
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

/* ── Strict checks ────────────────────────────────────────────── */

/** A JSON Pointer to a value inside the object that is being checked. */
const pointer = (...keys) => keys.map((key) => `/${String(key).replace(/~/g, '~0').replace(/\//g, '~1')}`).join('');

const NOT_SET = 'Empty. Leave the setting out to clear it.';

/** Problems with the single values of `fields` that `raw` holds. */
function fieldProblems(fields, raw, problems) {
    for (const { key, kind } of fields) {
        if (!(key in raw)) continue;
        const given = raw[key];
        if (typeof given !== 'string' && typeof given !== 'number') {
            problems.push({ path: pointer(key), message: 'A text or a number.' });
        } else if (String(given).trim() === '') {
            problems.push({ path: pointer(key), message: NOT_SET });
        } else {
            const { error } = parseSetting(kind, given);
            if (error) problems.push({ path: pointer(key), message: error });
        }
    }
    return problems;
}

/** Problems with a list of rows: each row an object with exactly `keys`, and `nameKey` not repeated. */
function rowProblems(listKey, rows, keys, nameKey, checkRow, problems) {
    if (!Array.isArray(rows)) {
        problems.push({ path: pointer(listKey), message: 'A list.' });
        return;
    }
    const seen = new Set();
    rows.forEach((row, index) => {
        if (!isPlainObject(row)) {
            problems.push({ path: pointer(listKey, index), message: `An object with ${keys.join(' and ')}.` });
            return;
        }
        for (const key of Object.keys(row)) {
            if (!keys.includes(key))
                problems.push({ path: pointer(listKey, index, key), message: 'Not expected here.' });
        }
        const before = problems.length;
        checkRow(row, (key, message) => problems.push({ path: pointer(listKey, index, key), message }));
        if (problems.length > before) return;
        if (seen.has(row[nameKey])) {
            problems.push({
                path: pointer(listKey, index, nameKey),
                message: `${row[nameKey]} is given more than once.`,
            });
        }
        seen.add(row[nameKey]);
    });
}

/** What a Toil option takes, for the message about a value it cannot take. */
function expectedOptionValue(flag) {
    const option = findToilOption(flag);
    if (!option) return 'true for an option without a value, or a one-line text.';
    if (option.type === 'switch') return 'This option takes no value: true.';
    if (option.type === 'choice') return `One of: ${option.choices.join(', ')}.`;
    return 'A one-line text.';
}

/**
 * What is wrong with a node's raw `resources`, for callers that have to answer
 * with errors (the authoring API) where the Execution tab keeps an unusable
 * value and leaves it out. Each problem is { path, message }: `path` is a JSON
 * Pointer into the object, '' for the object itself. An empty list means that
 * `normalizeResources` keeps everything that was given.
 */
export function resourceProblems(raw) {
    if (!isPlainObject(raw)) return [{ path: '', message: 'An object with cores and memoryGB.' }];
    const problems = fieldProblems(RESOURCE_FIELDS, raw, []);
    for (const key of Object.keys(raw)) {
        if (!RESOURCE_FIELDS.some((field) => field.key === key)) {
            problems.push({ path: pointer(key), message: 'Not a resource setting: cores or memoryGB.' });
        }
    }
    return problems;
}

/**
 * What is wrong with a workspace's raw `execution`, in the form
 * `resourceProblems` describes. An empty list means that `normalizeExecution`
 * keeps everything that was given.
 */
export function executionProblems(raw) {
    if (!isPlainObject(raw)) return [{ path: '', message: 'An object of execution settings.' }];
    const problems = fieldProblems(EXECUTION_FIELDS, raw, []);
    for (const key of Object.keys(raw)) {
        if (!Object.hasOwn(OTHER_EXECUTION_FIELDS, key) && !EXECUTION_FIELDS.some((field) => field.key === key)) {
            problems.push({ path: pointer(key), message: 'Not an execution setting.' });
        }
    }

    if ('setup' in raw) {
        if (typeof raw.setup !== 'string' || raw.setup.includes('\0')) {
            problems.push({ path: pointer('setup'), message: 'Shell lines as one text.' });
        } else if (cleanSetup(raw.setup) === '') {
            problems.push({ path: pointer('setup'), message: NOT_SET });
        }
    }
    if ('env' in raw) {
        rowProblems(
            'env',
            raw.env,
            ['name', 'value'],
            'name',
            (row, problem) => {
                if (!isEnvName(row.name)) problem('name', 'Letters, digits and _, not starting with a digit.');
                if (!isSingleLine(row.value)) problem('value', 'A one-line text.');
            },
            problems,
        );
    }
    if ('toilOptions' in raw) {
        rowProblems(
            'toilOptions',
            raw.toilOptions,
            ['flag', 'value'],
            'flag',
            (row, problem) => {
                if (typeof row.flag !== 'string' || !TOIL_FLAG.test(row.flag)) {
                    problem('flag', 'An option name such as --retryCount.');
                } else if (toilOptionValue(row) === undefined) {
                    problem('value', expectedOptionValue(row.flag));
                }
            },
            problems,
        );
    }
    if ('extraArgs' in raw) {
        if (typeof raw.extraArgs !== 'string' || LINE_BREAK.test(raw.extraArgs)) {
            problems.push({ path: pointer('extraArgs'), message: 'Arguments on one line.' });
        } else if (raw.extraArgs.trim() === '') {
            problems.push({ path: pointer('extraArgs'), message: NOT_SET });
        } else if (!isArgumentLine(raw.extraArgs)) {
            problems.push({ path: pointer('extraArgs'), message: 'A quote is not closed.' });
        }
    }
    return problems;
}

/* ── What can be set ──────────────────────────────────────────── */

/**
 * Every setting there is, for a caller that has to be told what it can send
 * (the authoring API):
 *   {
 *     resources,  the settings of a node's `resources`
 *     execution,  the settings of a workspace's `execution`
 *     baseline,   { cores, memoryGB }: what a step runs with when the step,
 *                 its tool and the defaults for all steps give none
 *   }
 * A setting is { key, label, expects }, where `expects` says in words what
 * its value has to be. One with a fixed set of values lists them as `choices`,
 * and `default` is what applies while a setting is left out.
 */
export function describeSettings() {
    const extras = {
        resultsDir: { default: DEFAULT_RESULTS_DIR },
        onUnfinishedRun: { choices: UNFINISHED_RUN_POLICIES, default: 'ask' },
    };
    const single = ({ key, kind, label }) => ({ key, label, expects: EXPECTED[kind], ...extras[key] });
    return {
        resources: RESOURCE_FIELDS.map(single),
        execution: [
            ...EXECUTION_FIELDS.map(single),
            ...Object.entries(OTHER_EXECUTION_FIELDS).map(([key, field]) => ({ key, ...field })),
        ],
        baseline: { cores: CWL_DEFAULT_CORES, memoryGB: BASELINE_STEP_MEMORY_GB },
    };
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
            displayName: OTHER_EXECUTION_FIELDS.setup.label,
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
    if (env.length > 0) {
        rows.push({ property: 'env', displayName: OTHER_EXECUTION_FIELDS.env.label, subChanges: env });
    }

    const toilOptions = listChanges(
        saved.toilOptions,
        current.toilOptions,
        (row) => row.flag,
        (row) => (row.value === true ? 'on' : row.value),
    );
    if (toilOptions.length > 0) {
        rows.push({
            property: 'toilOptions',
            displayName: OTHER_EXECUTION_FIELDS.toilOptions.label,
            subChanges: toilOptions,
        });
    }
    if (saved.extraArgs !== current.extraArgs) {
        rows.push({
            property: 'extraArgs',
            displayName: OTHER_EXECUTION_FIELDS.extraArgs.label,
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
 * The cores and memory a workflow step runs with, and where each comes from:
 *   { cores: { value, source }, memoryMiB: { value, source } }
 * Each is taken from the first source that has it, named by `source`:
 *   'step'     the node's own setting
 *   'tool'     the request in the tool's CWL file (a number, or the text of a
 *              CWL expression that works it out at run time)
 *   'default'  the workspace's default for all steps
 *   'baseline' nothing gives one: CWL's default of one core, and
 *              BASELINE_STEP_MEMORY_GB of memory
 *
 * @param {Object} nodeResources - the node's `resources`
 * @param {Object|null} toolResources - `resources` of the tool's definition:
 *        { requirement: <the tool file's ResourceRequirement>, strict }
 * @param {Object} execution - the workspace's `execution` (its step defaults are read)
 */
export function stepResources(nodeResources, toolResources, execution) {
    const node = normalizeResources(nodeResources);
    const defaults = normalizeExecution(execution);
    const asked = toolOwnRequest(toolResources);
    const mib = (gb) => (gb === undefined ? undefined : gbToMiB(gb));
    const first = (candidates) => candidates.find(({ value }) => value !== undefined);
    return {
        cores: first([
            { value: node.cores, source: 'step' },
            { value: asked.cores, source: 'tool' },
            { value: defaults.stepCores, source: 'default' },
            { value: CWL_DEFAULT_CORES, source: 'baseline' },
        ]),
        memoryMiB: first([
            { value: mib(node.memoryGB), source: 'step' },
            { value: asked.ramMiB, source: 'tool' },
            { value: mib(defaults.stepMemoryGB), source: 'default' },
            { value: mib(BASELINE_STEP_MEMORY_GB), source: 'baseline' },
        ]),
    };
}

/**
 * The `ResourceRequirement` to write on a workflow step, or null when the step
 * needs none of its own. It states what `stepResources` finds, except what the
 * tool's own file already asks for and the one core that CWL gives anyway.
 *
 * CWL does not merge two ResourceRequirements field by field (the step's
 * replaces the tool's as a whole), so the result is complete: it carries over
 * whatever the tool's own request holds.
 *
 * The parameters are those of `stepResources`.
 */
export function stepResourceRequirement(nodeResources, toolResources, execution) {
    const own = toolResources?.requirement || {};
    const { cores, memoryMiB } = stepResources(nodeResources, toolResources, execution);
    const requirement = { ...own };

    if (cores.source === 'step' || cores.source === 'default') requirement.coresMin = cores.value;
    if (memoryMiB.source !== 'tool') requirement.ramMin = memoryMiB.value;

    // Nothing applies here that the tool's own request does not already say.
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

/** One Toil option as the bash words that pass it to toil-cwl-runner. */
function wordsOfToilOption({ flag, value }) {
    if (value === true) return [flag];
    // An option that takes several words: --preserve-environment VAR1 VAR2
    if (findToilOption(flag)?.multiple) return [flag, ...value.split(/\s+/).map(shDouble)];
    // "--flag=value" keeps a value that starts with "-" from being read as another option.
    return [shDouble(`${flag}=${expandTilde(value)}`)];
}

/**
 * What run_workflow.sh takes from the execution settings:
 *   {
 *     setup,            script text that runs first: the setup commands, then the
 *                       environment variables ('' when there are none)
 *     toilOptionWords,  the bash words that pass the Toil options and the other
 *                       arguments to toil-cwl-runner
 *     slurmExports,     script lines that hand the partition, account and step
 *                       time limit to Toil, for a run on Slurm
 *     resultsDir,       the results folder as a bash word (a relative path is
 *                       read from the bundle folder by the script)
 *     resultsDirText,   the results folder as it was typed, for text to read
 *     onUnfinishedRun,  'ask', 'continue' or 'fresh'
 *   }
 */
export function runScriptSections(execution) {
    const settings = normalizeExecution(execution);

    const setup = [];
    if (settings.setup) {
        setup.push(
            "# Setup commands (set in niBuild's Execution tab). They run without",
            '# "set -eu", which module and activation scripts often do not allow for.',
            'set +eu',
            ...settings.setup.split('\n'),
            'set -eu',
        );
    }
    if (settings.env) {
        if (setup.length > 0) setup.push('');
        setup.push(
            "# Environment variables (set in niBuild's Execution tab).",
            ...settings.env.map(({ name, value }) => `export ${name}=${shDouble(expandTilde(value))}`),
        );
    }

    // Toil takes the Slurm settings of the step jobs from the environment. A
    // value that is already there, from the caller or from the lines above,
    // wins over the single values and is added to the argument list.
    const { partition, account, stepTime } = settings;
    const explicitSlurmArgs = settings.toilOptions?.find((option) => option.flag === '--slurmArgs');
    const fallback = (name, value) => `export ${name}="\${${name}:-${value}}"`;

    const slurmExports = [];
    if (partition) slurmExports.push(fallback('TOIL_SLURM_PARTITION', partition));
    if (stepTime) slurmExports.push(fallback('TOIL_SLURM_TIME', stepTime));
    // With --slurmArgs among the Toil options, the account travels in that option (see below).
    if (account && !explicitSlurmArgs) {
        slurmExports.push(`export TOIL_SLURM_ARGS="--account=${account}\${TOIL_SLURM_ARGS:+ $TOIL_SLURM_ARGS}"`);
    }

    const toilOptionWords = [];
    for (const option of settings.toilOptions || []) {
        if (option === explicitSlurmArgs && account) {
            // Toil refuses an account given both in TOIL_SLURM_ARGS and in --slurmArgs.
            toilOptionWords.push(
                ...wordsOfToilOption({ flag: option.flag, value: `--account=${account} ${option.value}` }),
            );
        } else {
            toilOptionWords.push(...wordsOfToilOption(option));
        }
    }
    if (settings.extraArgs) toilOptionWords.push(...shellWords(settings.extraArgs));

    const resultsDir = settings.resultsDir ?? DEFAULT_RESULTS_DIR;
    return {
        setup: setup.join('\n'),
        toilOptionWords,
        slurmExports,
        resultsDir: shDouble(expandTilde(resultsDir)),
        resultsDirText: resultsDir,
        onUnfinishedRun: settings.onUnfinishedRun ?? 'ask',
    };
}
