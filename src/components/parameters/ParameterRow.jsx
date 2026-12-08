import { useId } from 'react';
import { branches, kind, takesArray } from '../../utils/parameterSchema.js';
import { FIXED_POSITION_PARAMS } from '../../utils/toolAnnotations.js';
import FieldValue from './FieldValue.jsx';
import { ExpressionField } from './ExecutionFields.jsx';

export default function ParameterRow({
    name,
    def,
    defs,
    tool,
    read,
    edit,
    context,
    changed,
    disclosed,
    onDisclose,
    error,
    onBlur,
    locate,
    manualScatter,
    pipeline,
}) {
    const id = useId(),
        desc = id + '-help',
        value = read('value', name),
        expr = read('expr', name),
        sources = context.wiredInputs.get(name) || [];
    const inherited = context.upstreamScatterInputs.has(name);
    const gather =
        takesArray(def.schema) &&
        sources.some((s) => context.scatteredNodeIds.has(s.sourceNodeId) && s.sourceOutput !== 'bids_directory');
    const scatter = read('scatter', name),
        record = branches(def.schema).every((b) => kind(b) === 'record');
    const order = read('order', ''),
        inOrder = order.includes(name);
    const affected = Object.entries(tool.outputs || {})
        .filter(([, d]) => d.requires === name)
        .map(([n]) => n);
    const unsupportedPipeline = pipeline && name === 'output_spaces';
    const isFileOperand =
        tool.orderSensitive &&
        def.flag &&
        ['File', 'Directory'].includes(def.type) &&
        !FIXED_POSITION_PARAMS.has(name) &&
        !sources.length;
    return (
        <article className={'pe-row' + (error ? ' pe-invalid' : '')} data-field={name} onBlur={onBlur}>
            <div className="pe-row-head">
                <div>
                    <label htmlFor={id}>{def.label || name}</label>
                    <div className="pe-meta">
                        <code>{name}</code>
                        {changed && <span>Edited</span>}
                    </div>
                </div>
                <button
                    className="pe-more"
                    aria-label={'Options for ' + name}
                    aria-expanded={disclosed}
                    onClick={onDisclose}
                >
                    •••
                </button>
            </div>
            {sources.length > 0 && (
                <div className="pe-sources">
                    {sources.map((s, i) => (
                        <button
                            className="pe-source"
                            key={i}
                            onClick={() => locate(s.sourceNodeId)}
                            title="Locate source"
                        >
                            <span aria-hidden="true">○</span> From {s.sourceNodeLabel} / {s.sourceOutput} ↗
                        </button>
                    ))}
                </div>
            )}
            {expr !== undefined ? (
                <ExpressionField
                    name={name}
                    value={expr}
                    onChange={(v) => edit('expr', name, v)}
                    defs={defs}
                    errorId={error ? id + '-error' : undefined}
                    scattered={scatter || inherited}
                    onLiteral={() => edit('expr', name, undefined)}
                />
            ) : (
                !sources.length && (
                    <FieldValue
                        id={id}
                        errorId={error ? id + '-error' : undefined}
                        helpId={desc}
                        name={name}
                        schema={def.schema || def.type}
                        value={value}
                        def={def}
                        onChange={(v) => edit('value', name, v)}
                    />
                )
            )}
            {unsupportedPipeline && (
                <small>Saved with the pipeline. Changing spaces does not yet change its generated steps.</small>
            )}
            <div id={desc} className="pe-hints">
                {def.bounds && <small>Range {def.bounds.join('–')}</small>}
                {def.hasDefault && <small>Tool default · {JSON.stringify(def.defaultValue)}</small>}
                {affected.length > 0 && <small>Enables {affected.join(', ')}</small>}
            </div>
            {(inherited || gather || scatter) && (
                <div className="pe-behavior">
                    {gather ? (
                        'Gather · receive the collection once'
                    ) : inherited ? (
                        'Inherited scatter · ' +
                        sources
                            .filter((s) => context.scatteredNodeIds.has(s.sourceNodeId))
                            .map((s) => s.sourceNodeLabel + ' / ' + s.sourceOutput)
                            .join(', ')
                    ) : (
                        <button onClick={() => edit('scatter', name, false)}>Run for each item · Remove</button>
                    )}
                </div>
            )}
            {sources.length > 1 && (
                <label className="pe-value">
                    Combine sources
                    <select
                        aria-label={'Merge sources for ' + name}
                        value={read('merge', name)}
                        onChange={(e) => edit('merge', name, e.target.value)}
                    >
                        <option value="merge_flattened">Flatten · one list [a, b]</option>
                        <option value="merge_nested">Nest · one list per source [[a], [b]]</option>
                    </select>
                </label>
            )}
            {disclosed && (
                <div className="pe-details">
                    <small>
                        {def.type}
                        {def.flag ? ' · ' + def.flag : ''}
                    </small>
                    {def.description && def.description !== def.label && <small>{def.description}</small>}
                    {def.acceptedExtensions && <small>Accepts {def.acceptedExtensions.join(', ')}</small>}
                    {def.secondaryFiles && <small>Companion files · {JSON.stringify(def.secondaryFiles)}</small>}
                    <div className="pe-actions">
                        {!pipeline && !record && expr === undefined && (
                            <button onClick={() => edit('expr', name, '')}>Use expression</button>
                        )}
                        {!pipeline && !record && !scatter && !gather && !inherited && manualScatter && (
                            <button onClick={() => edit('scatter', name, true)}>Run for each item</button>
                        )}
                        {def.type === 'boolean' && value == null && !sources.length && (
                            <button onClick={() => edit('value', name, false)}>Set false</button>
                        )}
                        {isFileOperand && (
                            <button
                                onClick={() =>
                                    edit('order', '', inOrder ? order.filter((n) => n !== name) : [...order, name])
                                }
                            >
                                {inOrder ? 'Remove from' : 'Include in'} operation order
                            </button>
                        )}
                        {value !== undefined && !sources.length && (
                            <button onClick={() => edit('value', name, undefined)}>Reset to default</button>
                        )}
                    </div>
                </div>
            )}
            {error && (
                <small id={id + '-error'} className="pe-error">
                    {error}
                </small>
            )}
        </article>
    );
}
