import { branches, kind, numeric } from '../../utils/parameterSchema.js';
import { conditionCode } from '../../utils/parameterDraft.js';
export function ConditionField({ value, defs, onChange, codeMode, setCodeMode }) {
    let raw = typeof value === 'string' ? value : '';
    if (value && typeof value === 'object') {
        try {
            raw = conditionCode(value, defs);
        } catch {
            /* incomplete rule */
        }
    }
    // Reopen conditions produced by the builder in their typed controls. Leave all other code verbatim.
    if (typeof value === 'string') {
        const match = value.match(/^\$\(inputs\.(\w+) (==|!=|>=|<=|>|<) (.*)\)$/);
        if (match && Object.hasOwn(defs, match[1])) {
            try {
                const operand = JSON.parse(match[3]);
                if (operand === null || ['boolean', 'number', 'string'].includes(typeof operand))
                    value = {
                        key: match[1],
                        op: match[2],
                        type: operand === null ? 'null' : typeof operand,
                        operand: operand === null ? '' : String(operand),
                    };
            } catch {
                /* advanced expression */
            }
        }
    }
    const names = Object.keys(defs);
    const dataFor = (key) => {
        const b = branches(defs[key]?.schema)[0],
            k = kind(b);
        const type =
            k === 'boolean' ? 'boolean' : numeric(b) ? 'number' : k === 'string' || k === 'enum' ? 'string' : 'null';
        return { key, op: '==', type, operand: type === 'boolean' ? 'true' : '' };
    };
    const remove = (
        <button
            onClick={() => {
                onChange('');
                setCodeMode(false);
            }}
        >
            Remove condition
        </button>
    );
    if (codeMode || (typeof value === 'string' && value))
        return (
            <div className="pe-value">
                <textarea
                    aria-label="Condition code"
                    placeholder="$(inputs.mask == true)"
                    value={raw}
                    onChange={(e) => onChange(e.target.value || ' ')}
                />
                <small>Return true to run this step. When false, its outputs are null.</small>
                <div className="pe-actions">
                    {(!value || typeof value === 'object') && (
                        <button onClick={() => setCodeMode(false)}>Use rule builder</button>
                    )}
                    {remove}
                </div>
            </div>
        );
    if (!value)
        return (
            <div className="pe-actions">
                <small>Always run</small>
                <button onClick={() => onChange(dataFor(names[0]))} disabled={!names.length}>
                    Add condition
                </button>
                <button onClick={() => setCodeMode(true)}>Write condition code</button>
            </div>
        );
    const set = (p) => onChange({ ...value, ...p });
    let preview;
    try {
        preview = conditionCode(value, defs);
    } catch {
        /* incomplete condition */
    }
    const type = dataFor(value.key).type;
    return (
        <div className="pe-value">
            <div className="pe-condition">
                <select
                    aria-label="Condition input"
                    value={value.key || ''}
                    onChange={(e) => onChange(dataFor(e.target.value))}
                >
                    {names.map((n) => (
                        <option key={n}>{n}</option>
                    ))}
                </select>
                <select aria-label="Comparison" value={value.op} onChange={(e) => set({ op: e.target.value })}>
                    {(value.type === 'number' ? ['==', '!=', '>', '>=', '<', '<='] : ['==', '!=']).map((o) => (
                        <option key={o}>{o}</option>
                    ))}
                </select>
                {value.type === 'boolean' ? (
                    <select
                        aria-label="Comparison value"
                        value={value.operand}
                        onChange={(e) => set({ operand: e.target.value })}
                    >
                        <option>true</option>
                        <option>false</option>
                    </select>
                ) : value.type === 'null' ? (
                    <code>null</code>
                ) : (
                    <input
                        aria-label="Comparison value"
                        value={value.operand}
                        placeholder={value.type === 'number' ? 'Number' : 'Text'}
                        onChange={(e) => set({ operand: e.target.value })}
                    />
                )}
            </div>
            {type !== 'null' && (
                <label className="pe-check">
                    <input
                        type="checkbox"
                        checked={value.type === 'null'}
                        onChange={(e) =>
                            onChange(e.target.checked ? { ...value, type: 'null', op: '==' } : dataFor(value.key))
                        }
                    />{' '}
                    Compare with null
                </label>
            )}
            {preview && <code>{preview}</code>}
            <small>When false, this step is skipped and its outputs are null.</small>
            <div className="pe-actions">
                <button disabled={!preview} onClick={() => setCodeMode(true)}>
                    Edit as code
                </button>
                {remove}
            </div>
        </div>
    );
}
export function ExpressionField({ name, value, onChange, onLiteral, defs, scattered, errorId }) {
    const display = value?.startsWith('$(') && value.endsWith(')') ? value.slice(2, -1) : value || '';
    const stringResult = branches(defs[name]?.schema).includes('string');
    const ref = (n) => (/^[A-Za-z_$][\w$]*$/.test(n) ? 'inputs.' + n : 'inputs[' + JSON.stringify(n) + ']');
    return (
        <div className="pe-expression">
            <label>
                Expression · {defs[name]?.type}
                <textarea
                    aria-invalid={errorId ? true : undefined}
                    aria-describedby={errorId}
                    aria-label={'Expression for ' + name}
                    value={display}
                    spellCheck={false}
                    onChange={(e) => onChange(e.target.value)}
                />
            </label>
            <div className="pe-actions">
                <select
                    aria-label={'Insert input for ' + name}
                    value=""
                    onChange={(e) => onChange(display + e.target.value)}
                >
                    <option value="">Insert input…</option>
                    {Object.keys(defs).map((n) => (
                        <option key={n} value={ref(n)}>
                            {n}
                        </option>
                    ))}
                </select>
                {stringResult && (
                    <select aria-label="Expression templates" value="" onChange={(e) => onChange(e.target.value)}>
                        <option value="">Templates…</option>
                        {['toUpperCase()', 'toLowerCase()', 'split("_")[0]'].map((s) => (
                            <option key={s} value={'self.' + s}>
                                {s}
                            </option>
                        ))}
                        <option value={'self + "_suffix"'}>Append suffix</option>
                        {Object.keys(defs)
                            .filter((n) => defs[n].type === 'File')
                            .flatMap((n) =>
                                [
                                    'nameroot',
                                    'basename',
                                    'dirname',
                                    'nameroot.split("_")[0]',
                                    'nameroot + "_suffix"',
                                ].map((s) => (
                                    <option key={n + s} value={ref(n) + '.' + s}>
                                        {n} · {s}
                                    </option>
                                )),
                            )}
                    </select>
                )}
                <button onClick={onLiteral}>Use literal</button>
            </div>
            <small>
                {scattered ? 'self receives one scattered item. ' : 'self is the incoming value. '}Use this step’s
                inputs. Wire upstream results first. Templates need a non-null source.
            </small>
            {display.trim() && (
                <code>
                    valueFrom: {display.startsWith('$(') || display.startsWith('${') ? display : '$(' + display + ')'}
                </code>
            )}
        </div>
    );
}
