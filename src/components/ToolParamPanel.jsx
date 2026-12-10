import { flushSync } from 'react-dom';
import { useEffect, useRef, useLayoutEffect, useMemo, useState, useCallback } from 'react';
import { useParameterDraft, useParameterService, sessionKey } from '../context/ParameterEditorContext.jsx';
import { useSidebar } from '../context/SidebarContext.jsx';
import { useAuxTabsContext } from '../context/AuxTabContext.jsx';
import { useToolParamContext } from '../hooks/useNodeParamContext.js';
import { buildCWLWorkflowObject, buildJobTemplate, expandCustomWorkflowNodes } from '../hooks/buildWorkflow.js';
import { applyParameterEdits, editKey, normalizeEdit, readSetting, setEdit, toolFor } from '../utils/parameterDraft.js';
import { getToolDefinition } from '../utils/cwlParser.js';
import { invalidateMergeCache } from '../utils/toolRegistry.js';
import { topoSort } from '../utils/topoSort.js';
import { DOCKER_TAGS } from '../utils/toolAnnotations.js';
import { getLibraryFromDockerImage } from '../utils/cwlConstants.js';
import { getActiveOperations } from '../utils/getActiveOperations.js';
import { ConditionField } from './parameters/ExecutionFields.jsx';
import ParameterRow from './parameters/ParameterRow.jsx';
import OperationOrderPanel from './OperationOrderPanel.jsx';
import TagDropdown from './TagDropdown.jsx';
import '../styles/parameterEditor.css';

const groupNames = ['Required', 'Optional', 'Execution', 'Runtime'];
const uniqueCount = (edits) => new Set(edits.map(({ id, kind, key }) => JSON.stringify([id, key || kind]))).size;
export default function ToolParamPanel({ workspace, nodeId, tab, onDirtyChange }) {
    const { commit, ready } = useParameterService();
    const { openAuxTab, closeAuxTab, setActiveTabKey } = useAuxTabsContext();
    const { setSelectedNode, setActiveTab } = useSidebar();
    const [draft, update, position] = useParameterDraft(sessionKey(workspace.id, nodeId));
    const { edits, ui, error } = draft,
        allEdits = Object.values(edits),
        count = uniqueCount(allEdits);
    const host = useRef(null),
        body = useRef(null);
    const node = workspace.nodes.find((n) => n.id === nodeId);
    const root = node?.data,
        custom = root?.isCustomWorkflow,
        pipeline = root?.isPipeline;
    const steps = custom ? (root.internalNodes || []).filter((n) => !n.isDummy) : [];
    const step = custom ? steps.find((n) => n.id === ui.step) || steps[0] : root;
    const id = custom ? step?.id : nodeId,
        tool = step && toolFor(step),
        defs = { ...tool?.requiredInputs, ...tool?.optionalInputs };
    const stepEdits = allEdits.filter((e) => e.id === id);
    const graph = useMemo(() => {
        const g = custom ? expandCustomWorkflowNodes(workspace) : workspace;
        const scatterEdits = Object.values(edits).filter((e) => e.kind === 'scatter');
        if (!scatterEdits.length) return g;
        return {
            ...g,
            nodes: g.nodes.map((n) => {
                const changes = scatterEdits.filter((e) => (custom ? nodeId + '__' + e.id : e.id) === n.id);
                if (!changes.length) return n;
                const names = new Set(n.data.scatterInputs);
                for (const e of changes) {
                    if (e.value) names.add(e.key);
                    else names.delete(e.key);
                }
                return { ...n, data: { ...n.data, scatterInputs: [...names] } };
            }),
        };
    }, [custom, workspace, edits, nodeId]);
    const ctx = useToolParamContext(graph, custom ? nodeId + '__' + id : id);
    const [activeGroup, setActiveGroup] = useState('Required');
    const rootStep = useMemo(() => {
        if (!custom) return null;
        const ns = (root.internalNodes || []).filter((n) => !n.isDummy),
            ids = new Set(ns.map((n) => n.id));
        try {
            return topoSort(
                ns,
                (root.internalEdges || []).filter((e) => ids.has(e.source) && ids.has(e.target)),
            )[0];
        } catch {
            return ns[0]?.id;
        }
    }, [custom, root]);
    const changeUi = useCallback((p) => update((d) => ({ ...d, ui: { ...d.ui, ...p } })), [update]);
    function read(k, n = '') {
        const e = edits[editKey(id, k, n)];
        return e ? e.value : readSetting(step, k, n);
    }
    function edit(k, n, v) {
        if (draft.saving) return;
        update((d) => ({
            ...d,
            baseSyncVersion: Object.keys(d.edits).length ? d.baseSyncVersion : workspace.syncVersion || 0,
            edits: setEdit(d.edits, step, id, k, n, v),
            error: null,
            saved: false,
        }));
    }
    const focusField = (name) =>
        requestAnimationFrame(() => {
            const row = Array.from(host.current?.querySelectorAll('[data-field]') || []).find(
                (el) => el.dataset.field === name,
            );
            row?.scrollIntoView({ block: 'nearest' });
            (row?.querySelector('textarea,input:not([type=range]),select') || row?.querySelector('button'))?.focus({
                preventScroll: true,
            });
        });
    const navigate = (idx) => {
        if (steps[idx]) changeUi({ step: steps[idx].id, options: null });
    };
    useEffect(() => {
        onDirtyChange?.(count > 0);
    }, [count, onDirtyChange]);
    useLayoutEffect(() => {
        if (body.current) {
            body.current.scrollTop = position.scroll || 0;
            const anchor = [...body.current.querySelectorAll('[data-field]')].find(
                (el) => el.dataset.field === position.anchor,
            );
            if (anchor)
                body.current.scrollTop +=
                    anchor.getBoundingClientRect().top -
                    body.current.getBoundingClientRect().top -
                    (position.offset || 0);
        }
        if (position.focus) {
            const match = Array.from(host.current?.querySelectorAll('input,textarea,select,button') || []).find(
                (el) => el.getAttribute('aria-label') === position.focus,
            );
            match?.focus({ preventScroll: true });
        }
    }, [position]);
    function openCanvas(source) {
        if (custom && source.startsWith(nodeId + '__')) {
            const target = source.slice(nodeId.length + 2);
            if (steps.some((n) => n.id === target)) {
                changeUi({ step: target });
                return;
            }
        }
        setActiveTab('menu');
        setActiveTabKey('ws-' + workspace.id);
        requestAnimationFrame(() =>
            window.dispatchEvent(
                new CustomEvent('parameter-locate', { detail: { workspaceId: workspace.id, id: source } }),
            ),
        );
    }
    function move() {
        if (tab) {
            closeAuxTab(tab.id);
            setSelectedNode(workspace.id, nodeId);
            setActiveTabKey('ws-' + workspace.id);
            setActiveTab('params');
            window.dispatchEvent(new Event('parameter-return'));
        } else {
            setActiveTab('menu');
            openAuxTab({ workspaceId: workspace.id, nodeId, type: custom ? 'param-modal' : 'tool-param-modal' });
        }
    }
    function close() {
        if (tab) closeAuxTab(tab.id);
        requestAnimationFrame(() =>
            window.dispatchEvent(
                new CustomEvent('parameter-locate', { detail: { workspaceId: workspace.id, id: nodeId } }),
            ),
        );
    }
    const savePending = useRef(false);
    async function save(afterClose = false) {
        if (!count || draft.saving || savePending.current) return;
        savePending.current = true;
        flushSync(() => update((d) => ({ ...d, saving: true })));
        try {
            if (draft.baseSyncVersion !== (workspace.syncVersion || 0)) {
                update((d) => ({ ...d, baseSyncVersion: workspace.syncVersion || 0 }));
                throw Error(
                    'The canvas changed while these settings were open. Review the latest values before saving again.',
                );
            }
            const invalid = [];
            for (const edit of allEdits) {
                const target = custom ? steps.find((s) => s.id === edit.id) : root;
                if (!target) continue;
                try {
                    normalizeEdit(edit, target);
                } catch (e) {
                    e.edit = edit;
                    invalid.push(e);
                }
            }
            if (invalid.length) {
                invalid[0].fields = uniqueCount(invalid.map((e) => e.edit));
                throw invalid[0];
            }
            for (const e of allEdits) {
                if (
                    e.kind !== 'expr' ||
                    !e.value ||
                    !String(e.value).includes('self') ||
                    String(e.value).includes('self.flat(')
                )
                    continue;
                const target = custom ? nodeId + '__' + e.id : nodeId;
                const arrays = graph.edges.some(
                    (edge) =>
                        edge.target === target &&
                        ctx.scatteredNodeIds.has(edge.source) &&
                        edge.data?.mappings?.some(
                            (m) =>
                                m.targetInput === e.key &&
                                toolFor(graph.nodes.find((n) => n.id === edge.source)?.data || {})
                                    ?.outputs?.[m.sourceOutput]?.type?.replace(/\?$/, '')
                                    .endsWith('[]'),
                        ),
                );
                if (arrays) {
                    const err = Error(
                        'This source produces nested arrays. Apply self.flat() before transforming the incoming list.',
                    );
                    err.edit = e;
                    throw err;
                }
            }
            const data = applyParameterEdits(node, edits);
            const candidate = {
                nodes: workspace.nodes.map((n) => (n.id === nodeId ? { ...n, data } : n)),
                edges: workspace.edges,
            };
            const { wf, jobDefaults, cwlDefaultKeys } = buildCWLWorkflowObject(candidate);
            buildJobTemplate(wf, jobDefaults, cwlDefaultKeys);
            await commit(workspace, node, data);
            const savedFields = stepEdits.map((e) => e.key || e.kind);
            update((d) => ({ ...d, edits: {}, error: null, saved: true, saving: false, savedFields, closing: false }));
            if (afterClose) close();
        } catch (e) {
            const bad = e.edit;
            update((d) => ({
                ...d,
                error: { message: e.message, edit: bad, fields: e.fields },
                saving: false,
                closing: false,
                ui: {
                    ...d.ui,
                    ...(bad
                        ? {
                              step: bad.id,
                              query: '',
                              changed: false,
                              open: { Required: true, Optional: true, Execution: true, Runtime: true },
                          }
                        : {}),
                },
            }));
            if (bad) focusField(bad.key || bad.kind);
        } finally {
            savePending.current = false;
        }
    }
    function discard() {
        update((d) => ({ ...d, edits: {}, closing: false, saved: false, error: null }));
        close();
    }
    function showOutput(type) {
        openAuxTab({
            workspaceId: workspace.id,
            type,
            initialState: { nodeId: custom ? nodeId + '__' + id : nodeId, setting: draft.savedFields?.[0] },
        });
    }
    function blurCheck(name, e) {
        if (e.currentTarget.contains(e.relatedTarget)) return;
        const changed = stepEdits.filter((x) => x.key === name);
        for (const x of changed) {
            try {
                normalizeEdit(x, step);
            } catch (err) {
                update((d) => ({ ...d, error: { message: err.message, edit: x } }));
                break;
            }
        }
    }
    const vals = Object.fromEntries(Object.keys(defs).map((n) => [n, read('value', n)]));
    const allParams = Object.entries(defs).map(([name, d]) => ({ name, ...d }));
    const order = step ? read('order') : [];
    const scatters = Object.keys(defs).filter((n) => read('scatter', n) || ctx.upstreamScatterInputs.has(n));
    const hasOrder = tool?.orderSensitive && getActiveOperations(allParams, vals, ctx.wiredInputs, order).length >= 2;
    const sections = {
        Required: Object.keys(tool?.requiredInputs || {}),
        Optional: Object.keys(tool?.optionalInputs || {}),
        Execution: pipeline ? [] : ['when', ...(scatters.length ? ['scatter'] : []), ...(hasOrder ? ['order'] : [])],
        Runtime: tool?.dockerImage ? ['docker'] : [],
    };
    const pretty = {
        when: 'Run this step when',
        scatter: 'Scatter inputs and method',
        order: 'Operation order',
        docker: 'Docker image tag',
    };
    const changedField = (n) =>
        stepEdits.some(
            (e) =>
                e.key === n || (!e.key && e.kind === n) || (n === 'scatter' && ['method', 'scatter'].includes(e.kind)),
        );
    const query = ui.query.trim().toLowerCase(),
        filtered = ui.changed || !!query;
    const matches = (n) =>
        (!ui.changed || changedField(n)) &&
        (!query ||
            [n, defs[n]?.label, defs[n]?.description, pretty[n], n === 'when' ? 'conditional execution' : '']
                .filter(Boolean)
                .join(' ')
                .toLowerCase()
                .includes(query));
    const visible = Object.fromEntries(groupNames.map((g) => [g, sections[g].filter(matches)]));
    const noResults = groupNames.every((g) => !visible[g].length);
    function jump(g, n) {
        changeUi({ open: { ...ui.open, [g]: true } });
        setActiveGroup(g);
        if (n) focusField(n);
        else
            requestAnimationFrame(() =>
                host.current?.querySelector('[data-group="' + g + '"]')?.scrollIntoView({ block: 'start' }),
            );
    }
    function renderSetting(n) {
        const errorMsg = error?.edit?.id === id && (error.edit.key || error.edit.kind) === n ? error.message : null;
        if (defs[n])
            return (
                <ParameterRow
                    key={n}
                    name={n}
                    def={defs[n]}
                    defs={defs}
                    tool={tool}
                    read={read}
                    edit={edit}
                    context={ctx}
                    changed={changedField(n)}
                    disclosed={ui.options === n}
                    onDisclose={() => changeUi({ options: ui.options === n ? null : n })}
                    error={errorMsg}
                    onBlur={(e) => blurCheck(n, e)}
                    locate={openCanvas}
                    manualScatter={!custom || id === rootStep}
                    pipeline={pipeline}
                />
            );
        return (
            <div className="pe-row" data-field={n} key={n}>
                <div className="pe-row-head">
                    <strong>{pretty[n]}</strong>
                </div>
                {n === 'when' && (
                    <ConditionField
                        codeMode={ui.conditionCode?.[id]}
                        setCodeMode={(v) => changeUi({ conditionCode: { ...ui.conditionCode, [id]: v } })}
                        defs={defs}
                        value={read('when')}
                        onChange={(v) => edit('when', '', v)}
                    />
                )}
                {n === 'scatter' && (
                    <div className="pe-value">
                        <small>Run for each item · {scatters.join(', ')}</small>
                        {scatters.length > 1 && (
                            <select
                                aria-label="Scatter method"
                                value={read('method')}
                                onChange={(e) => edit('method', '', e.target.value)}
                            >
                                <option value="dotproduct">Pair by position · equal lengths</option>
                                <option value="flat_crossproduct">All combinations · flat list</option>
                                <option value="nested_crossproduct">All combinations · nested lists</option>
                            </select>
                        )}
                    </div>
                )}
                {n === 'order' && (
                    <OperationOrderPanel
                        allParams={allParams}
                        paramValues={vals}
                        wiredInputs={ctx.wiredInputs}
                        operationOrder={order}
                        onOrderChange={(v) => edit('order', '', v)}
                    />
                )}
                {n === 'docker' && (
                    <TagDropdown
                        value={read('docker')}
                        onChange={(v) => edit('docker', '', v)}
                        tags={DOCKER_TAGS[getLibraryFromDockerImage(tool.dockerImage)] || ['latest']}
                        prefix={tool.dockerImage + ':'}
                        placeholder="latest"
                    />
                )}
                {n === 'docker' &&
                    !(DOCKER_TAGS[getLibraryFromDockerImage(tool.dockerImage)] || ['latest']).includes(
                        read('docker'),
                    ) && <small>{read('docker') ? 'Custom tag' : 'Will use latest'}</small>}
                {errorMsg && <small className="pe-error">{errorMsg}</small>}
            </div>
        );
    }
    const unavailable = !ready || !step || step._gap || !tool?.schemaLoaded;
    const nodeLabel = root?.displayLabel || root?.label || nodeId;
    return (
        <section
            ref={host}
            className={'pe-editor ' + (tab ? 'pe-expanded' : 'pe-sidebar')}
            aria-label={'Parameters for ' + nodeLabel}
            onFocusCapture={(e) => {
                const name = e.target.getAttribute('aria-label');
                if (name && !e.target.closest('.pe-header,.pe-footer')) position.focus = name;
            }}
            onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                    e.preventDefault();
                    e.stopPropagation();
                    save();
                }
            }}
        >
            <header className="pe-header">
                <div>
                    <small>{workspace.name || 'Workspace'}</small>
                    <h2>
                        <i
                            style={{
                                background: custom ? 'var(--color-custom)' : pipeline ? 'var(--color-info)' : undefined,
                            }}
                        />
                        {nodeLabel}
                    </h2>
                    <span>
                        {tool?.fullName || step?.label || 'Parameters'}
                        {tool?.cwlPath ? ' · ' + tool.cwlPath.split('/')[1].toUpperCase() : ''}
                    </span>
                </div>
                <button disabled={draft.saving} onClick={move}>
                    {tab ? 'Return to sidebar' : pipeline ? 'Open in tab' : 'Expand'}
                </button>
            </header>
            {custom && (
                <div className="pe-step">
                    <button
                        aria-label="Previous step"
                        disabled={steps.indexOf(step) <= 0}
                        onClick={() => navigate(steps.indexOf(step) - 1)}
                    >
                        ←
                    </button>
                    <span>
                        {step?.label} · {Math.max(0, steps.indexOf(step) + 1)} of {steps.length}
                    </span>
                    <button
                        aria-label="Next step"
                        disabled={steps.indexOf(step) >= steps.length - 1}
                        onClick={() => navigate(steps.indexOf(step) + 1)}
                    >
                        →
                    </button>
                </div>
            )}
            {unavailable ? (
                <div className="pe-empty">
                    {!ready
                        ? 'Loading tool definitions…'
                        : !step
                          ? 'No editable steps.'
                          : step?._gap
                            ? 'This pipeline step has no tool definition.'
                            : 'Tool definition unavailable.'}
                    {ready && tool?.cwlPath && (
                        <button
                            onClick={async () => {
                                try {
                                    await getToolDefinition(tool.cwlPath);
                                    invalidateMergeCache();
                                    update((d) => ({ ...d, error: null }));
                                } catch (e) {
                                    update((d) => ({ ...d, error: { message: e.message } }));
                                }
                            }}
                        >
                            Retry
                        </button>
                    )}
                </div>
            ) : (
                <div className="pe-layout">
                    <nav aria-label="Parameter sections">
                        <small>Sections</small>
                        {groupNames
                            .filter((g) => sections[g].length)
                            .map((g) => (
                                <div key={g}>
                                    <button
                                        aria-current={activeGroup === g ? 'location' : undefined}
                                        disabled={!visible[g].length}
                                        onClick={() => jump(g)}
                                    >
                                        {g}
                                        <span>{visible[g].length}</span>
                                    </button>
                                    {activeGroup === g && ui.open[g] && (
                                        <details>
                                            <summary>Fields</summary>
                                            {visible[g].map((n) => (
                                                <button key={n} onClick={() => jump(g, n)}>
                                                    {n}
                                                </button>
                                            ))}
                                        </details>
                                    )}
                                </div>
                            ))}
                    </nav>
                    <div
                        ref={body}
                        className="pe-scroll"
                        onScroll={(e) => {
                            position.scroll = e.currentTarget.scrollTop;
                            const viewTop = e.currentTarget.getBoundingClientRect().top;
                            const anchor = [...e.currentTarget.querySelectorAll('[data-field]')].find(
                                (el) => el.getBoundingClientRect().bottom > viewTop,
                            );
                            position.anchor = anchor?.dataset.field;
                            position.offset = anchor ? anchor.getBoundingClientRect().top - viewTop : 0;
                            const top = e.currentTarget.getBoundingClientRect().top;
                            const groups = [...e.currentTarget.querySelectorAll('[data-group]')];
                            setActiveGroup(
                                (groups.find((g) => g.getBoundingClientRect().bottom > top + 70) || groups.at(-1))
                                    ?.dataset.group,
                            );
                        }}
                    >
                        <div className="pe-form">
                            <div className="pe-search">
                                <input
                                    type="search"
                                    aria-label="Find a setting"
                                    placeholder="Find a setting"
                                    value={ui.query}
                                    onChange={(e) => changeUi({ query: e.target.value })}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                            const g = groupNames.find((g) => visible[g].length);
                                            if (g) jump(g, visible[g][0]);
                                        }
                                    }}
                                />
                                <div className="pe-filter">
                                    {[false, true].map((c) => (
                                        <button
                                            key={String(c)}
                                            aria-pressed={ui.changed === c}
                                            onClick={() => changeUi({ changed: c })}
                                        >
                                            {c ? 'Changed' + (count ? ' (' + count + ')' : '') : 'All'}
                                        </button>
                                    ))}
                                </div>
                            </div>
                            {groupNames
                                .filter((g) => visible[g].length)
                                .map((g) => {
                                    const open = ui.open[g] || filtered;
                                    const n = visible[g].filter(changedField).length;
                                    const hint = n
                                        ? n + ' edited'
                                        : g === 'Runtime'
                                          ? tool.dockerImage + ':' + (read('docker') || 'latest')
                                          : g === 'Execution'
                                            ? [
                                                  read('when') ? 'Conditional' : 'Always run',
                                                  scatters.length
                                                      ? 'Scatter · ' + scatters.join(', ')
                                                      : ctx.isGatherNode
                                                        ? 'Gather'
                                                        : '',
                                              ]
                                                  .filter(Boolean)
                                                  .join(' · ')
                                            : String(visible[g].length);
                                    return (
                                        <section key={g} data-group={g}>
                                            <button
                                                className="pe-heading"
                                                aria-expanded={!!open}
                                                onClick={() => changeUi({ open: { ...ui.open, [g]: !open } })}
                                            >
                                                <span aria-hidden="true">{open ? '⌄' : '›'}</span>
                                                {g}
                                                <small>{hint}</small>
                                            </button>
                                            {open && visible[g].map(renderSetting)}
                                        </section>
                                    );
                                })}
                            {noResults && (
                                <div className="pe-empty">
                                    {ui.changed && !query
                                        ? count
                                            ? 'No edits on this step'
                                            : 'All changes saved'
                                        : 'No matching settings'}
                                    <button onClick={() => changeUi({ query: '', changed: false })}>
                                        {query ? 'Clear search' : 'Show all settings'}
                                    </button>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}
            <footer className="pe-footer">
                {error && (
                    <div className="pe-error" role="alert">
                        {error.fields
                            ? error.fields === 1
                                ? '1 setting needs attention. '
                                : error.fields + ' settings need attention. '
                            : ''}
                        {error.message}
                        {error.edit && (
                            <button
                                onClick={() =>
                                    update((d) => {
                                        const next = { ...d.edits };
                                        delete next[editKey(error.edit.id, error.edit.kind, error.edit.key)];
                                        return { ...d, edits: next, error: null };
                                    })
                                }
                            >
                                Discard this field edit
                            </button>
                        )}
                    </div>
                )}
                {draft.closing ? (
                    <div className="pe-close">
                        <strong>Save your changes before closing?</strong>
                        <div className="pe-actions">
                            <button disabled={draft.saving} onClick={() => save(true)}>
                                Save and close
                            </button>
                            <button onClick={discard}>Discard changes</button>
                            <button onClick={() => update((d) => ({ ...d, closing: false }))}>Keep editing</button>
                        </div>
                    </div>
                ) : (
                    <>
                        <div role="status">
                            <strong>
                                {draft.saving
                                    ? 'Saving…'
                                    : count
                                      ? count + ' unsaved change' + (count === 1 ? '' : 's')
                                      : draft.saved
                                        ? 'Saved to workflow'
                                        : 'Up to date'}
                            </strong>
                            {count > 0 && <small>Preview shows saved values</small>}
                            {draft.saved && !count && (
                                <div className="pe-actions">
                                    <button onClick={() => showOutput('cwl')}>View in CWL</button>
                                    <button onClick={() => showOutput('yml')}>View job values</button>
                                </div>
                            )}
                        </div>
                        <button
                            className="pe-save"
                            disabled={!count || unavailable || draft.saving}
                            onClick={() => save()}
                        >
                            Save to workflow
                        </button>
                    </>
                )}
            </footer>
        </section>
    );
}
