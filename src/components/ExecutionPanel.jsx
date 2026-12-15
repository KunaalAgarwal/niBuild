/**
 * The Execution tab of the utility bar: how the exported workflow is run.
 *
 * Five sections: the cores and memory of each step, the Slurm settings of the
 * step jobs, where a run writes and what it does about an unfinished one, Toil
 * options, and setup commands with environment variables.
 * Everything set here is saved with the workflow and written into the exported
 * crate (see utils/executionSettings.js for the data and for where it goes).
 *
 * A field stores what was typed when it is left. A value that cannot be used is
 * kept and marked, and left out of the crate until it is corrected.
 */
import { useEffect, useMemo, useState } from 'react';
import { useAuxTabsContext } from '../context/AuxTabContext.jsx';
import { useLog } from '../context/LogContext.jsx';
import { useParameterService } from '../context/ParameterEditorContext.jsx';
import { getToolConfigSync } from '../utils/toolRegistry.js';
import {
    BASELINE_STEP_MEMORY_GB,
    CWL_DEFAULT_CORES,
    DEFAULT_RESULTS_DIR,
    EXECUTION_FIELDS,
    RESOURCE_FIELDS,
    TOIL_OPTIONS,
    TOIL_OPTIONS_VERSION,
    UNFINISHED_RUN_POLICIES,
    findToilOption,
    isArgumentLine,
    isEnvName,
    mibToGB,
    normalizeExecution,
    normalizeResources,
    parseSetting,
    stepResources,
    toilOptionValue,
    toolOwnRequest,
} from '../utils/executionSettings.js';
import '../styles/executionPanel.css';

const SECTIONS = [
    { id: 'resources', label: 'Resources' },
    { id: 'slurm', label: 'Slurm' },
    { id: 'run', label: 'Run' },
    { id: 'toil', label: 'Toil options' },
    { id: 'setup', label: 'Setup' },
];

/** The Slurm settings of the step jobs, in the order they are shown. */
const SLURM_FIELDS = [
    {
        key: 'partition',
        label: 'Partition',
        placeholder: "the cluster's default",
        hint: 'The Slurm partition that every step job is submitted to. To let Toil choose among several by the time a step needs, use the Toil option --slurmPartition.',
    },
    {
        key: 'account',
        label: 'Account',
        placeholder: 'your default account',
        hint: 'The Slurm account that every step job is charged to.',
    },
    {
        key: 'stepTime',
        label: 'Step time limit',
        placeholder: "the partition's default",
        hint: 'The longest that one step job may run, as HH:MM:SS.',
    },
];

/** What a run does about a previous one that did not finish, as the list offers it. */
const UNFINISHED_RUN_LABELS = {
    ask: 'Stop and ask',
    continue: 'Continue it',
    fresh: 'Discard it and start over',
};

/** Toil's option groups, the ones used most first. Others follow in the order they are found. */
const GROUP_ORDER = [
    'Core',
    'Batch system',
    'Cores and memory',
    'Retries and time limits',
    'Storage',
    'Logging',
    'Log management',
    'CWL runner',
    'Debugging',
    'Miscellaneous',
    'Autoscaling',
    'Provenance',
    'Container ID files',
    'General',
];

const KIND_OF = Object.fromEntries(EXECUTION_FIELDS.map(({ key, kind }) => [key, kind]));

const asText = (value) => (value === undefined || value === null ? '' : String(value));

/** What to store for a typed setting: its value when it can be used, the text as typed otherwise. */
function toStore(kind, text) {
    const { value, error } = parseSetting(kind, text);
    return error ? text.trim() : value;
}

/** A copy of `holder` with one of its `resources` set, or removed when `value` is undefined. */
function withResource(holder, key, value) {
    const { resources: previous, ...rest } = holder;
    const resources = { ...previous, [key]: value };
    if (value === undefined) delete resources[key];
    return Object.keys(resources).length > 0 ? { ...rest, resources } : rest;
}

/**
 * The workflow's steps, one row each: a tool node, or a tool inside a custom
 * workflow node (`stepId` names it there; null for a plain node).
 */
function stepRows(nodes) {
    const rows = [];
    for (const node of nodes || []) {
        const data = node.data || {};
        if (data.isDummy) continue;
        const name = data.displayLabel || data.label;
        if (!data.isCustomWorkflow) {
            rows.push({
                id: node.id,
                nodeId: node.id,
                stepId: null,
                name,
                tool: data.label,
                resources: data.resources,
            });
            continue;
        }
        const inner = (data.internalNodes || []).filter((step) => !step.isDummy);
        const seen = new Map();
        for (const step of inner) {
            // The same tool twice inside one custom workflow: number them apart.
            const count = (seen.get(step.label) || 0) + 1;
            seen.set(step.label, count);
            const repeated = inner.filter((other) => other.label === step.label).length > 1;
            rows.push({
                id: `${node.id}/${step.id}`,
                nodeId: node.id,
                stepId: step.id,
                name: `${name} › ${step.label}${repeated ? ` (${count})` : ''}`,
                tool: step.label,
                resources: step.resources,
            });
        }
    }
    return rows;
}

/* ── Fields ───────────────────────────────────────────────────── */

/**
 * A text field that holds what is typed until it is left or Enter is pressed,
 * then hands the text to `onCommit`. Escape brings the stored value back.
 * `check` returns what is wrong with a text, if anything; the message is shown
 * under the field, unless `quiet` leaves it to the caller.
 *
 * A value that reaches the store a moment later (a step's resources travel
 * through the canvas) would let the old one show in between. For those,
 * `onCommit` returns the text to show until the stored value changes.
 */
function Field({ value, onCommit, check, quiet = false, multiline = false, className = '', ...rest }) {
    const [draft, setDraft] = useState(null);
    const [awaited, setAwaited] = useState(null);
    const stored = asText(value);
    useEffect(() => setAwaited(null), [stored]);
    const shown = draft ?? awaited ?? stored;
    const error = shown.trim() !== '' && check ? check(shown) : undefined;

    const commit = () => {
        if (draft === null) return;
        setDraft(null);
        if (draft !== stored) setAwaited(onCommit(draft) ?? null);
    };
    const Control = multiline ? 'textarea' : 'input';
    return (
        <span className={`exec-field ${className}`}>
            <Control
                {...(multiline ? {} : { type: 'text' })}
                className={`exec-input${error ? ' invalid' : ''}`}
                value={shown}
                spellCheck={false}
                autoComplete="off"
                aria-invalid={error ? true : undefined}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={commit}
                onKeyDown={(e) => {
                    if (e.key === 'Escape') setDraft(null);
                    else if (e.key === 'Enter' && !multiline) commit();
                }}
                {...rest}
            />
            {error && !quiet && <span className="exec-error">{error}</span>}
        </span>
    );
}

const settingError = (kind) => (text) => parseSetting(kind, text).error;

function RemoveButton({ label, onClick }) {
    return (
        <button type="button" className="exec-remove" aria-label={label} title={label} onClick={onClick}>
            &times;
        </button>
    );
}

/* ── Resources ────────────────────────────────────────────────── */

/** "1 core, 7.81 GB": what a tool's own CWL file asks for, or null when it asks for nothing. */
function describeToolRequest({ cores, ramMiB }) {
    const parts = [];
    if (typeof cores === 'number') parts.push(`${cores} ${cores === 1 ? 'core' : 'cores'}`);
    else if (cores !== undefined) parts.push('cores it works out itself');
    if (typeof ramMiB === 'number') parts.push(`${mibToGB(ramMiB)} GB`);
    else if (ramMiB !== undefined) parts.push('memory it works out itself');
    return parts.length > 0 ? parts.join(', ') : null;
}

/**
 * One line of the resources table: a name, the two fields and a note.
 * `values` holds what is stored for the two, `inEffect` what applies while a
 * field is empty, `describe` what the field is for (its accessible name).
 * A stored value that cannot be used is explained in place of the note.
 */
function ResourceRow({ name, values, inEffect, describe, note, onCommit, className = '' }) {
    const problems = RESOURCE_FIELDS.map(({ key, kind, label }) => {
        const { error } = parseSetting(kind, values?.[key]);
        return error && `${label}: ${error[0].toLowerCase()}${error.slice(1)}`;
    }).filter(Boolean);
    return (
        <div className={`exec-table-row ${className}`} role="row">
            <span className="exec-step-name" role="cell" title={name}>
                {name}
            </span>
            {RESOURCE_FIELDS.map(({ key, kind }) => (
                <span key={key} role="cell">
                    <Field
                        quiet
                        aria-label={describe[key]}
                        inputMode={key === 'cores' ? 'numeric' : 'decimal'}
                        value={values?.[key]}
                        placeholder={inEffect[key]}
                        check={settingError(kind)}
                        onCommit={(text) => onCommit(key, text)}
                    />
                </span>
            ))}
            <span className="exec-note" role="cell">
                {problems.length > 0 ? <span className="exec-error">{problems.join(' ')}</span> : note}
            </span>
        </div>
    );
}

function Resources({ rows, ready, settings, valid, onSetting, onStepResource }) {
    // What a step runs with while its own fields are empty, read the way the exported CWL is written.
    const shown = ({ value }, convert = (v) => v) =>
        typeof value === 'number' ? String(convert(value)) : 'set by the tool';

    return (
        <div className="exec-section">
            <p className="exec-intro">
                The cores and memory each step asks for. An empty field uses the value shown in grey.
            </p>
            <div className="exec-table" role="table" aria-label="Cores and memory of each step">
                <div className="exec-table-head" role="row">
                    <span role="columnheader">Step</span>
                    <span role="columnheader">Cores</span>
                    <span role="columnheader">Memory (GB)</span>
                    <span role="columnheader" />
                </div>
                <ResourceRow
                    className="exec-table-default"
                    name="All steps"
                    values={{ cores: settings.stepCores, memoryGB: settings.stepMemoryGB }}
                    inEffect={{ cores: String(CWL_DEFAULT_CORES), memoryGB: String(BASELINE_STEP_MEMORY_GB) }}
                    describe={{
                        cores: 'Default cores for all steps',
                        memoryGB: 'Default memory in gigabytes for all steps',
                    }}
                    note={`Each applies to the steps whose tool does not ask for it. Without a value they get ${CWL_DEFAULT_CORES} core and ${BASELINE_STEP_MEMORY_GB} GB.`}
                    onCommit={(key, text) => onSetting(key === 'cores' ? 'stepCores' : 'stepMemoryGB', text)}
                />
                {!ready ? (
                    <div className="exec-empty">Loading tool definitions…</div>
                ) : rows.length === 0 ? (
                    <div className="exec-empty">No tool steps on the canvas yet.</div>
                ) : (
                    rows.map((row) => {
                        const toolResources = getToolConfigSync(row.tool)?.resources;
                        const request = describeToolRequest(toolOwnRequest(toolResources));
                        const unset = stepResources(null, toolResources, valid);
                        return (
                            <ResourceRow
                                key={row.id}
                                name={row.name}
                                values={row.resources}
                                inEffect={{
                                    cores: shown(unset.cores),
                                    memoryGB: shown(unset.memoryMiB, mibToGB),
                                }}
                                describe={{
                                    cores: `Cores for ${row.name}`,
                                    memoryGB: `Memory in gigabytes for ${row.name}`,
                                }}
                                note={request && `${row.tool} asks for ${request}.`}
                                onCommit={(key, text) => onStepResource(row, key, text)}
                            />
                        );
                    })
                )}
            </div>
            <p className="exec-hint">
                A step that asks for more than the machine or the partition has cannot be started there.
            </p>
        </div>
    );
}

/* ── Slurm ────────────────────────────────────────────────────── */

function Slurm({ settings, onSetting }) {
    return (
        <div className="exec-section">
            <p className="exec-intro">
                run_workflow.sh submits each step as a Slurm job. These settings apply to those jobs. A run started with
                --local, on one machine without Slurm, does not use them.
            </p>
            <div className="exec-form">
                {SLURM_FIELDS.map(({ key, label, placeholder, hint }) => (
                    <label key={key} className="exec-form-field">
                        <span className="exec-label">{label}</span>
                        <Field
                            value={settings[key]}
                            placeholder={placeholder}
                            check={settingError(KIND_OF[key])}
                            onCommit={(text) => onSetting(key, text)}
                        />
                        <span className="exec-hint">{hint}</span>
                    </label>
                ))}
            </div>
        </div>
    );
}

/* ── Run ──────────────────────────────────────────────────────── */

function Run({ settings, onSetting }) {
    const stored = asText(settings.onUnfinishedRun).trim();
    const policy = stored === '' ? 'ask' : stored;
    const policyError = parseSetting('unfinishedRun', policy).error;
    return (
        <div className="exec-section">
            <div className="exec-form">
                <label className="exec-form-field">
                    <span className="exec-label">Results folder</span>
                    <Field
                        value={settings.resultsDir}
                        placeholder={DEFAULT_RESULTS_DIR}
                        check={settingError(KIND_OF.resultsDir)}
                        onCommit={(text) => onSetting('resultsDir', text)}
                    />
                    <span className="exec-hint">
                        Where the workflow writes its results. A path that does not start with / is inside the unpacked
                        crate folder. ~ and variables such as $SCRATCH are filled in when the script runs. For one run,
                        --outdir DIR on the command line names another folder.
                    </span>
                </label>
                <label className="exec-form-field">
                    <span className="exec-label">If a previous run did not finish</span>
                    <select
                        className={`exec-input exec-select${policyError ? ' invalid' : ''}`}
                        aria-invalid={policyError ? true : undefined}
                        value={policy}
                        onChange={(e) => onSetting('onUnfinishedRun', e.target.value)}
                    >
                        {policyError && <option value={policy}>{policy}</option>}
                        {UNFINISHED_RUN_POLICIES.map((choice) => (
                            <option key={choice} value={choice}>
                                {UNFINISHED_RUN_LABELS[choice]}
                            </option>
                        ))}
                    </select>
                    {policyError && <span className="exec-error">{policyError}</span>}
                    <span className="exec-hint">
                        What run_workflow.sh does when it finds a run that stopped before the end. Continuing keeps the
                        steps that finished and the inputs that run was started with. Starting over is what makes
                        changes to the inputs take effect. For one run, --continue and --fresh on the command line
                        decide.
                    </span>
                </label>
            </div>
        </div>
    );
}

/* ── Toil options ─────────────────────────────────────────────── */

/** The catalogue by group, in GROUP_ORDER. */
const OPTION_GROUPS = (() => {
    const groups = new Map(GROUP_ORDER.map((name) => [name, []]));
    for (const option of TOIL_OPTIONS) {
        if (!groups.has(option.group)) groups.set(option.group, []);
        groups.get(option.group).push(option);
    }
    return [...groups].filter(([, options]) => options.length > 0);
})();

/** How an option's value is written, for the list: "INT", "always | never", or nothing for a switch. */
function valueSyntax(option) {
    if (option.type === 'choice') return option.choices.join(' | ');
    if (option.type === 'value') return option.metavar || 'value';
    return '';
}

/** An option's help text, with how to give it several values where it takes them. */
function optionHint(option) {
    if (option.multiple) return `${option.help} Separate several values with spaces.`;
    if (option.repeatable) return `${option.help} To give it more than once, write the others under Other arguments.`;
    return option.help;
}

function OptionValue({ row, option, onChange }) {
    // A flag that the catalogue does not list is a switch when it is stored as one.
    if (option ? option.type === 'switch' : row.value === true) return <span className="exec-option-on">on</span>;
    const value = row.value === true ? 'True' : asText(row.value);
    if (option?.type === 'choice') {
        const known = option.choices.includes(value);
        return (
            <select
                className="exec-input exec-select"
                aria-label={`Value of ${row.flag}`}
                value={value}
                onChange={(e) => onChange(e.target.value)}
            >
                <option value="">Choose…</option>
                {!known && value !== '' && <option value={value}>{value}</option>}
                {option.choices.map((choice) => (
                    <option key={choice} value={choice}>
                        {choice}
                    </option>
                ))}
            </select>
        );
    }
    return (
        <Field
            aria-label={`Value of ${row.flag}`}
            value={value}
            placeholder={option?.metavar || 'value'}
            onCommit={(text) => onChange(text.trim())}
        />
    );
}

function ToilOptions({ settings, onChange }) {
    const [query, setQuery] = useState('');
    const rows = Array.isArray(settings.toilOptions) ? settings.toilOptions : [];
    const inUse = new Set(rows.map((row) => row.flag));
    const setRows = (next) => onChange({ toilOptions: next.length > 0 ? next : undefined });

    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    const matches = (option) => {
        const text = `${option.flag} ${option.group} ${option.help}`.toLowerCase();
        return terms.every((term) => text.includes(term));
    };
    const groups = OPTION_GROUPS.map(([name, options]) => [name, options.filter(matches)]).filter(
        ([, options]) => options.length > 0,
    );

    return (
        <div className="exec-split">
            <div className="exec-split-pane">
                <p className="exec-intro">
                    Passed to toil-cwl-runner by run_workflow.sh. An option given on the command line replaces the same
                    option here.
                </p>
                {rows.length === 0 && <div className="exec-empty">No options added. Pick them from the list.</div>}
                {rows.map((row, index) => {
                    const option = findToilOption(row.flag);
                    const pending = toilOptionValue(row) === undefined;
                    return (
                        <div key={row.flag} className="exec-option">
                            <div className="exec-option-line">
                                <code className="exec-flag">{row.flag}</code>
                                <OptionValue
                                    row={row}
                                    option={option}
                                    onChange={(value) =>
                                        setRows(rows.map((other, i) => (i === index ? { ...other, value } : other)))
                                    }
                                />
                                <RemoveButton
                                    label={`Remove ${row.flag}`}
                                    onClick={() => setRows(rows.filter((_, i) => i !== index))}
                                />
                            </div>
                            {pending && <span className="exec-pending">Left out until it has a value.</span>}
                            <span className="exec-hint">
                                {option ? optionHint(option) : `Not among the options of Toil ${TOIL_OPTIONS_VERSION}.`}
                            </span>
                        </div>
                    );
                })}
                <label className="exec-form-field exec-other">
                    <span className="exec-label">Other arguments</span>
                    <Field
                        value={settings.extraArgs}
                        placeholder="--anyOption value"
                        check={(text) => (isArgumentLine(text) ? undefined : 'A quote is not closed.')}
                        onCommit={(text) => onChange({ extraArgs: text.trim() || undefined })}
                    />
                    <span className="exec-hint">
                        Anything else for toil-cwl-runner, written as on a command line and added after the options
                        above. The job store, the results folder and the container engine stay with the script.
                    </span>
                </label>
            </div>
            <div className="exec-split-pane exec-catalogue">
                <div className="exec-catalogue-search">
                    <input
                        type="text"
                        className="exec-input"
                        aria-label={`Search the options of Toil ${TOIL_OPTIONS_VERSION}`}
                        placeholder={`Search the ${TOIL_OPTIONS.length} options of Toil ${TOIL_OPTIONS_VERSION}`}
                        spellCheck={false}
                        autoComplete="off"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                    />
                </div>
                {groups.length === 0 && (
                    <div className="exec-empty">
                        No option matches. One that is not listed can go under Other arguments.
                    </div>
                )}
                {groups.map(([name, options]) => (
                    <div key={name} className="exec-catalogue-group">
                        <div className="exec-catalogue-heading">{name}</div>
                        {options.map((option) => (
                            <button
                                key={option.flag}
                                type="button"
                                className="exec-catalogue-item"
                                disabled={inUse.has(option.flag)}
                                title={option.help}
                                onClick={() =>
                                    setRows([
                                        ...rows,
                                        { flag: option.flag, value: option.type === 'switch' ? true : '' },
                                    ])
                                }
                            >
                                <span className="exec-catalogue-flag">
                                    <code>{option.flag}</code>
                                    <span className="exec-syntax">{valueSyntax(option)}</span>
                                    {inUse.has(option.flag) && <span className="exec-added">added</span>}
                                </span>
                                <span className="exec-catalogue-help">{option.help}</span>
                            </button>
                        ))}
                    </div>
                ))}
            </div>
        </div>
    );
}

/* ── Setup ────────────────────────────────────────────────────── */

function Setup({ settings, onChange }) {
    const rows = Array.isArray(settings.env) ? settings.env : [];
    const setRows = (next) => onChange({ env: next.length > 0 ? next : undefined });
    const setRow = (index, patch) => setRows(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));

    return (
        <div className="exec-section exec-columns">
            <label className="exec-form-field">
                <span className="exec-label">Setup commands</span>
                <Field
                    multiline
                    rows={4}
                    value={settings.setup}
                    placeholder={'module load apptainer'}
                    onCommit={(text) => onChange({ setup: text.trim() === '' ? undefined : text })}
                />
                <span className="exec-hint">
                    Shell lines that run_workflow.sh runs first, for what the site needs: for example, module load
                    apptainer where Singularity or Apptainer is a module. Python and Toil need no line here: the script
                    installs them itself, into ~/niBuild, the first time it runs.
                </span>
            </label>
            <div className="exec-form-field">
                <span className="exec-label">Environment variables</span>
                {rows.map((row, index) => (
                    <div key={index} className="exec-env-row">
                        <Field
                            aria-label="Variable name"
                            value={row.name}
                            placeholder="NAME"
                            check={(text) =>
                                isEnvName(text.trim()) ? undefined : 'Letters, digits and _, not starting with a digit.'
                            }
                            onCommit={(text) => setRow(index, { name: text.trim() })}
                        />
                        <span className="exec-equals">=</span>
                        <Field
                            aria-label={`Value of ${row.name || 'the variable'}`}
                            value={row.value}
                            placeholder="value"
                            onCommit={(text) => setRow(index, { value: text })}
                        />
                        <RemoveButton
                            label={`Remove ${row.name || 'this variable'}`}
                            onClick={() => setRows(rows.filter((_, i) => i !== index))}
                        />
                    </div>
                ))}
                <button type="button" className="exec-add" onClick={() => setRows([...rows, { name: '', value: '' }])}>
                    Add variable
                </button>
                <span className="exec-hint">
                    Exported by run_workflow.sh after the setup commands, for Toil and Singularity. A value may use
                    other variables, such as /scratch/$USER. The tools only see them with the Toil option
                    --preserve-entire-environment.
                </span>
            </div>
        </div>
    );
}

/* ── Panel ────────────────────────────────────────────────────── */

/**
 * @param {Object} workspace - the workspace in view: { nodes, execution }
 * @param {Function} onChange - called with the workspace's new `execution` (undefined when nothing is left)
 * @param {string} section - the section in view, one of SECTIONS
 * @param {Function} onSectionChange
 */
function ExecutionPanel({ workspace, onChange, section, onSectionChange }) {
    const { ready } = useParameterService();
    const { invokeSaveHandler } = useAuxTabsContext();
    const { showWarning } = useLog();

    const settings = workspace.execution || {};
    const valid = useMemo(() => normalizeExecution(workspace.execution), [workspace.execution]);
    const rows = useMemo(() => stepRows(workspace.nodes), [workspace.nodes]);

    /** Merge `patch` into the settings; a key set to undefined is removed. */
    const change = (patch) => {
        const next = { ...settings, ...patch };
        for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key];
        onChange(Object.keys(next).length > 0 ? next : undefined);
    };
    const setSetting = (key, text) => change({ [key]: toStore(KIND_OF[key], text) });

    // A step's resources live on its node, so they are written the way parameters are: through the
    // canvas. Returns the text the field shows until the workspace has the value.
    const setStepResource = (row, key, text) => {
        const value = toStore(key, text);
        const saved = invokeSaveHandler('tool-params', row.nodeId, (data) =>
            row.stepId === null
                ? withResource(data, key, value)
                : {
                      ...data,
                      internalNodes: (data.internalNodes || []).map((step) =>
                          step.id === row.stepId ? withResource(step, key, value) : step,
                      ),
                  },
        );
        if (!saved) showWarning(`Could not set ${key === 'cores' ? 'the cores' : 'the memory'} of ${row.name}.`);
        return saved ? asText(value) : undefined;
    };

    // How many settings of each section are in use.
    const counts = {
        resources:
            ['stepCores', 'stepMemoryGB'].filter((key) => key in valid).length +
            rows.reduce((sum, row) => sum + Object.keys(normalizeResources(row.resources)).length, 0),
        slurm: SLURM_FIELDS.filter(({ key }) => key in valid).length,
        run: ['resultsDir', 'onUnfinishedRun'].filter((key) => key in valid).length,
        toil: (valid.toilOptions?.length || 0) + (valid.extraArgs ? 1 : 0),
        setup: (valid.setup ? 1 : 0) + (valid.env?.length || 0),
    };
    const active = SECTIONS.some(({ id }) => id === section) ? section : SECTIONS[0].id;

    return (
        <div className="exec-panel">
            <nav className="exec-nav" aria-label="Execution settings">
                {SECTIONS.map(({ id, label }) => (
                    <button
                        key={id}
                        type="button"
                        className={`exec-nav-item${id === active ? ' active' : ''}`}
                        aria-current={id === active ? 'true' : undefined}
                        onClick={() => onSectionChange(id)}
                    >
                        {label}
                        {counts[id] > 0 && <span className="exec-count">{counts[id]}</span>}
                    </button>
                ))}
            </nav>
            <div className={`exec-body${active === 'toil' ? ' exec-body-split' : ''}`}>
                {active === 'resources' && (
                    <Resources
                        rows={rows}
                        ready={ready}
                        settings={settings}
                        valid={valid}
                        onSetting={setSetting}
                        onStepResource={setStepResource}
                    />
                )}
                {active === 'slurm' && <Slurm settings={settings} onSetting={setSetting} />}
                {active === 'run' && <Run settings={settings} onSetting={setSetting} />}
                {active === 'toil' && <ToilOptions settings={settings} onChange={change} />}
                {active === 'setup' && <Setup settings={settings} onChange={change} />}
            </div>
        </div>
    );
}

export default ExecutionPanel;
