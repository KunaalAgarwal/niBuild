import { Fragment, useMemo, useState } from 'react';
import { computeWorkflowDiff } from '../utils/workflowDiff.js';
import '../styles/sidebarStagedChanges.css';

/**
 * The Changes tab of the left sidebar: what differs between the workspace and
 * the saved workflow / custom node it is bound to.
 *
 * Each binding shows the saved entry's name with Update and Revert beneath
 * it, then two collapsible sections, Nodes and Edges. Both list their entries
 * in the same order: added, removed, modified.
 *
 *  - Added and removed nodes are listed by name.
 *  - A modified node lists the settings that changed. A tool node shows each
 *    one as "old → new"; a BIDS node shows the data it selects now (subjects
 *    and outputs); an Output node shows the outputs it selects now, per node;
 *    otherwise I/O and template nodes have notes only. A rename shows in the
 *    node's name line.
 *  - An edge lists its mappings as "source field → destination field". A
 *    modified edge lists the mappings it gained (+) and lost (−).
 *
 * IDELayout renders this only while the tab is enabled, which is while a
 * bound entry has at least one change.
 */

/* ── Value formatting ─────────────────────────────────────────── */

const SCATTER_METHOD_LABELS = {
    dotproduct: 'Dot Product',
    flat_crossproduct: 'Flat Cross Product',
    nested_crossproduct: 'Nested Cross Product',
};

const MERGE_METHOD_LABELS = {
    merge_flattened: 'Merge Flattened',
    merge_nested: 'Merge Nested',
};

const plural = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`;

/** How many of a BIDS dataset's subjects are selected: "all 24", "12 of 24". */
function describeSubjects({ all, count, total }) {
    if (all || (count !== null && count === total)) return total === null ? 'all' : `all ${total}`;
    if (count === null) return null;
    return total === null ? String(count) : `${count} of ${total}`;
}

/** The files one BIDS output group selects, as parts: func · bold · task-rest · events. */
function describeOutput(output) {
    return [
        output.datatype,
        output.suffix,
        output.task && `task-${output.task}`,
        output.run && `run-${output.run}`,
        output.events && 'events',
        output.sidecarParams.length > 0 && `sidecar: ${output.sidecarParams.join(', ')}`,
    ].filter(Boolean);
}

/**
 * Display text for a setting's value: a string, a list of parts to show
 * " · "-separated, or null when the setting is not set.
 */
function formatValue(property, value) {
    if (value === null || value === undefined || value === '') return null;
    if (property === 'scatterMethod') return SCATTER_METHOD_LABELS[value] || String(value);
    if (property === 'linkMergeOverrides') return MERGE_METHOD_LABELS[value] || String(value);
    if (property === 'bidsStructure') return [value.name || 'Unnamed dataset', plural(value.subjectCount, 'subject')];
    if (property === 'bidsSubjects') return describeSubjects(value);
    if (property === 'bidsSelections') return describeOutput(value);
    // An Output node's selection: the output names picked from one node.
    if (property === 'selectedOutputs') return value;
    // Setup commands: one part per line of the script.
    if (property === 'setup') return value;
    if (Array.isArray(value)) {
        if (value.length === 0) return null;
        return value.some((v) => v !== null && typeof v === 'object') ? JSON.stringify(value) : value.join(', ');
    }
    return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

/** Settings shown by their new value alone: prose reads badly as "old → new". */
const NEW_VALUE_ONLY = new Set(['notes', 'setup']);

/** Settings whose values run long, so the value sits on its own line under the label. */
const STACKED = new Set(['notes', 'whenExpression', 'expressions', 'setup', 'extraArgs']);

/** Names shown for the keys of a key-value setting, where the stored key is not one. */
const KEY_LABELS = {
    resources: { cores: 'Cores', memoryGB: 'Memory (GB)' },
};

/* ── Presentational primitives ────────────────────────────────── */

function Arrow() {
    return <span className="sc-arrow">&rarr;</span>;
}

/** Formatted text. A list of parts is joined with " · ", and a line only breaks between parts. */
function Text({ value }) {
    if (!Array.isArray(value)) return value;
    return value.map((part, i) => (
        <Fragment key={i}>
            {i > 0 && ' '}
            <span className="sc-part">
                {part}
                {i < value.length - 1 && ' ·'}
            </span>
        </Fragment>
    ));
}

/** A setting's value: "old → new", the new value alone when there was none, "old → none" when cleared. */
function ChangedValue({ property, saved, current }) {
    const before = NEW_VALUE_ONLY.has(property) ? null : formatValue(property, saved);
    const after = formatValue(property, current);
    // Notes are clamped to a few lines; the tooltip carries the full text.
    const prose = property === 'notes';
    return (
        <span
            className={`sc-row-value${prose ? ' sc-value-prose' : ''}`}
            title={prose ? (after ?? undefined) : undefined}
        >
            {before !== null && (
                <>
                    <span className="sc-value-old">
                        <Text value={before} />
                    </span>
                    <Arrow />
                </>
            )}
            {after !== null ? <Text value={after} /> : <span className="sc-value-none">none</span>}
        </span>
    );
}

/** One label / value line of a modified node. */
function Row({ label, stacked, children }) {
    return (
        <div className={`sc-row${stacked ? ' sc-row-stacked' : ''}`}>
            <span className="sc-row-label">{label}</span>
            {children}
        </div>
    );
}

/** One row of a modified node's diff (see `settingRows` in workflowDiff.js for the shapes). */
function SettingRow({ change }) {
    const { property, displayName } = change;
    const stacked = STACKED.has(property);

    // Key-value settings (parameters, expressions, merge methods, BIDS outputs): one line per key.
    if (change.subChanges) {
        return (
            <>
                <Row label={displayName} />
                <div className="sc-rows sc-rows-nested">
                    {change.subChanges.map((sub) => (
                        <Row key={sub.key} label={KEY_LABELS[property]?.[sub.key] ?? sub.key} stacked={stacked}>
                            <ChangedValue property={property} saved={sub.saved} current={sub.current} />
                        </Row>
                    ))}
                </div>
            </>
        );
    }

    return (
        <Row label={displayName} stacked={stacked}>
            <ChangedValue property={property} saved={change.saved} current={change.current} />
        </Row>
    );
}

/** One node or edge: its name, then any detail lines. */
function Item({ name, children }) {
    return (
        <div className="sc-item">
            <div className="sc-item-name">{name}</div>
            {children}
        </div>
    );
}

function ModifiedNode({ node }) {
    const name =
        node.savedLabel !== node.label ? (
            <>
                {node.savedLabel}
                <Arrow />
                {node.name}
            </>
        ) : (
            node.name
        );

    return (
        <Item name={name}>
            {node.changes.length > 0 && (
                <div className="sc-rows">
                    {node.changes.map((change) => (
                        <SettingRow key={change.property} change={change} />
                    ))}
                </div>
            )}
        </Item>
    );
}

/** An edge's mappings, one "source field → destination field" per line. */
function Mappings({ mappings, sign }) {
    return mappings.map((m, i) => (
        <div key={i} className="sc-mapping">
            {sign && <span className="sc-mapping-sign">{sign}</span>}
            {m.sourceOutput}
            <Arrow />
            {m.targetInput}
        </div>
    ));
}

function Edge({ edge, children }) {
    const name = (
        <>
            {edge.sourceName}
            <Arrow />
            {edge.targetName}
        </>
    );
    return (
        <Item name={name}>
            <div className="sc-rows">{children}</div>
        </Item>
    );
}

/* ── Sections and groups ──────────────────────────────────────── */

const GROUP_LABELS = { added: 'Added', removed: 'Removed', modified: 'Modified' };

const countsOf = ({ added, removed, modified }) => ({
    added: added.length,
    removed: removed.length,
    modified: modified.length,
});

/**
 * Collapsible Nodes / Edges / Execution section. Open whenever it has changes,
 * unless the user collapsed it; `children` are its Added / Removed / Modified
 * groups, or the rows of changed settings.
 */
function Section({ title, counts, children }) {
    const [collapsed, setCollapsed] = useState(false);
    const total = counts.added + counts.removed + counts.modified;
    const open = total > 0 && !collapsed;

    return (
        <div className="sc-section">
            <div
                className={`sc-section-header${total === 0 ? ' empty' : ''}`}
                onClick={total > 0 ? () => setCollapsed((c) => !c) : undefined}
            >
                <span className={`sc-chevron${open ? ' expanded' : ''}`}>
                    <svg
                        width="10"
                        height="10"
                        viewBox="0 0 16 16"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    >
                        <polyline points="6 4 10 8 6 12" />
                    </svg>
                </span>
                <span className="sc-section-title">{title}</span>
                {counts.added > 0 && <span className="sc-badge added">+{counts.added}</span>}
                {counts.removed > 0 && <span className="sc-badge removed">-{counts.removed}</span>}
                {counts.modified > 0 && <span className="sc-badge modified">~{counts.modified}</span>}
            </div>
            {open && <div className="sc-section-body">{children}</div>}
        </div>
    );
}

/** One of a section's three groups; renders nothing when it has no entries. */
function Group({ kind, count, children }) {
    if (count === 0) return null;
    return (
        <div className="sc-group">
            <div className={`sc-group-label ${kind}`}>
                {GROUP_LABELS[kind]} ({count})
            </div>
            {children}
        </div>
    );
}

/* ── Per-binding diff ─────────────────────────────────────────── */

// One binding's changes: the saved entry's name with Update + Revert beneath
// it, then the Nodes, Edges and Execution sections. Self-contained so the panel
// can stack two of these (workflow + custom node) without entangled state.
function BindingDiff({ workspace, savedWorkflow, kind, onUpdate, onRevert }) {
    const diff = useMemo(
        () => (workspace && savedWorkflow ? computeWorkflowDiff(savedWorkflow, workspace) : null),
        [workspace, savedWorkflow],
    );

    if (!diff || !diff.hasDifferences) return null;

    const { nodes, edges, execution } = diff;
    const kindLabel = kind === 'workflow' ? 'Workflow' : 'Custom Node';

    return (
        <div className="sc-binding">
            <div className="sc-binding-header">
                <div className="sc-binding-name" title={savedWorkflow.name}>
                    {savedWorkflow.name}
                </div>
                <div className="sc-binding-actions">
                    <button className="sc-action-btn sc-action-accept" onClick={onUpdate} title={`Accept ${kindLabel}`}>
                        Accept
                    </button>
                    <button
                        className="sc-action-btn sc-action-revert"
                        onClick={onRevert}
                        title={`Revert to last saved ${kindLabel.toLowerCase()}`}
                    >
                        Revert
                    </button>
                </div>
            </div>

            <div className="sc-binding-body">
                <Section title="Nodes" counts={countsOf(nodes)}>
                    <Group kind="added" count={nodes.added.length}>
                        {nodes.added.map((node) => (
                            <Item key={node.id} name={node.name}>
                                {node.changes?.length > 0 && (
                                    <div className="sc-rows">
                                        {node.changes.map((change) => (
                                            <SettingRow key={change.property} change={change} />
                                        ))}
                                    </div>
                                )}
                            </Item>
                        ))}
                    </Group>
                    <Group kind="removed" count={nodes.removed.length}>
                        {nodes.removed.map((node) => (
                            <Item key={node.id} name={node.name} />
                        ))}
                    </Group>
                    <Group kind="modified" count={nodes.modified.length}>
                        {nodes.modified.map((node) => (
                            <ModifiedNode key={node.id} node={node} />
                        ))}
                    </Group>
                </Section>

                <Section title="Edges" counts={countsOf(edges)}>
                    <Group kind="added" count={edges.added.length}>
                        {edges.added.map((edge) => (
                            <Edge key={edge.id} edge={edge}>
                                <Mappings mappings={edge.mappings} />
                            </Edge>
                        ))}
                    </Group>
                    <Group kind="removed" count={edges.removed.length}>
                        {edges.removed.map((edge) => (
                            <Edge key={edge.id} edge={edge}>
                                <Mappings mappings={edge.mappings} />
                            </Edge>
                        ))}
                    </Group>
                    <Group kind="modified" count={edges.modified.length}>
                        {edges.modified.map((edge) => (
                            <Edge key={edge.id} edge={edge}>
                                <Mappings mappings={edge.addedMappings} sign="+" />
                                <Mappings mappings={edge.removedMappings} sign={'−'} />
                            </Edge>
                        ))}
                    </Group>
                </Section>

                {/* The workflow's execution settings (Execution tab of the utility bar). */}
                <Section title="Execution" counts={{ added: 0, removed: 0, modified: execution.length }}>
                    <div className="sc-rows">
                        {execution.map((change) => (
                            <SettingRow key={change.property} change={change} />
                        ))}
                    </div>
                </Section>
            </div>
        </div>
    );
}

/* ── Top-level panel ─────────────────────────────────────────── */

function SidebarStagedChangesContent({
    workspace,
    boundWorkflow,
    boundCustomNode,
    onUpdateWorkflow,
    onUpdateCustomNode,
    onRevertToBinding,
}) {
    // Either binding may be null (passed only when it has diffs to show).
    // If both are null we render an empty-state placeholder; the sidebar tab
    // is normally disabled in that case but this is the defensive fallback.
    const hasAny = !!boundWorkflow || !!boundCustomNode;

    if (!workspace || !hasAny) {
        return (
            <div className="sc-panel sc-panel-empty">
                <p className="sc-empty-msg">No staged changes to review.</p>
                <p className="sc-empty-hint">
                    Bind this workspace to a saved workflow or custom node, then edit to see a diff here.
                </p>
            </div>
        );
    }

    return (
        <div className="sc-panel">
            <div className="sc-panel-body">
                {boundWorkflow && (
                    <BindingDiff
                        workspace={workspace}
                        savedWorkflow={boundWorkflow}
                        kind="workflow"
                        onUpdate={onUpdateWorkflow}
                        onRevert={() => onRevertToBinding?.('workflow')}
                    />
                )}
                {boundCustomNode && (
                    <BindingDiff
                        workspace={workspace}
                        savedWorkflow={boundCustomNode}
                        kind="custom-node"
                        onUpdate={onUpdateCustomNode}
                        onRevert={() => onRevertToBinding?.('custom-node')}
                    />
                )}
            </div>
        </div>
    );
}

export default SidebarStagedChangesContent;
