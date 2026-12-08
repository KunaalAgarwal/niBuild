import { useId } from 'react';
import {
    branches,
    kind,
    fileKind,
    isFileBinding,
    initialValue,
    matchBranch,
    schemaName,
    numeric,
} from '../../utils/parameterSchema.js';

export default function FieldValue({ name, schema, value, onChange, def = {}, nested = false, id, helpId, errorId }) {
    const switchDescription = useId();
    const options = branches(schema),
        b = matchBranch(schema, value),
        k = kind(b);
    const props = {
        id,
        'aria-label': name,
        'aria-describedby': [helpId, errorId].filter(Boolean).join(' ') || undefined,
        'aria-invalid': errorId ? true : undefined,
    };
    const change = (e) => onChange(e.target.value === '' ? undefined : e.target.value);
    const record = k === 'record';
    const choose = options.length > 1;
    const chosen = record && value == null ? '' : options.indexOf(b);
    const selector = choose && (
        <select
            {...props}
            aria-label={name + ' type'}
            value={chosen}
            onChange={(e) =>
                onChange(e.target.value === '' ? undefined : initialValue(options[Number(e.target.value)]))
            }
        >
            {record && <option value="">Choose a record</option>}
            {options.map((o, i) => (
                <option key={i} value={i}>
                    {o.type === 'record' ? o.fields[o.name]?.label || o.name || 'Record' : schemaName(o)}
                </option>
            ))}
        </select>
    );
    let control;
    const defaultValue = def.hasDefault ? def.defaultValue : undefined;
    if (record) {
        const v =
            typeof value === 'string' ? { [value]: b.fields[value]?.type === 'boolean' ? true : undefined } : value;
        if (v != null || !choose)
            control = (
                <div className="pe-members">
                    {Object.entries(b.fields).map(([key, f]) => (
                        <label key={key}>
                            <span>{f.label || key}</span>
                            <FieldValue
                                name={name + ' / ' + key}
                                schema={f.type}
                                value={v?.[key]}
                                nested
                                onChange={(newVal) => onChange({ ...v, [key]: newVal })}
                            />
                        </label>
                    ))}
                </div>
            );
    } else if (!nested && value == null && options.length === 1 && isFileBinding(b)) {
        control = (
            <div className="pe-source">
                <span aria-hidden="true">○</span> Workflow input <small>· supplied at run time</small>
            </div>
        );
    } else if (k === 'array') {
        const list = Array.isArray(value) ? value : [];
        const move = (i, j) => {
            const next = [...list];
            [next[i], next[j]] = [next[j], next[i]];
            onChange(next);
        };
        control = (
            <div className="pe-list">
                {value != null && !Array.isArray(value) && <small>Saved legacy value · {String(value)}</small>}
                {list.map((v, i) => (
                    <div key={i} className="pe-list-item">
                        <div className="pe-list-head">
                            <span>Item {i + 1}</span>
                            <button
                                type="button"
                                disabled={!i}
                                aria-label={`Move ${name} item ${i + 1} up`}
                                onClick={() => move(i, i - 1)}
                            >
                                ↑
                            </button>
                            <button
                                type="button"
                                disabled={i === list.length - 1}
                                aria-label={`Move ${name} item ${i + 1} down`}
                                onClick={() => move(i, i + 1)}
                            >
                                ↓
                            </button>
                            <button
                                type="button"
                                aria-label={`Remove ${name} item ${i + 1}`}
                                onClick={() => onChange(list.filter((_, j) => j !== i))}
                            >
                                Remove
                            </button>
                        </div>
                        <FieldValue
                            name={name + ' item ' + (i + 1)}
                            schema={b.items}
                            nested
                            value={v}
                            onChange={(newVal) => onChange(list.map((e, j) => (j === i ? newVal : e)))}
                        />
                    </div>
                ))}
                <div className="pe-actions">
                    <button onClick={() => onChange([...list, initialValue(b.items)])}>Add item</button>
                    {(list.length > 0 || value == null) && <button onClick={() => onChange([])}>Empty list</button>}
                    {value != null && list.length === 0 && <small>Empty list</small>}
                </div>
            </div>
        );
    } else if (fileKind(b)) {
        control = (
            <input
                {...props}
                placeholder={'Run-time ' + k.toLowerCase() + ' path'}
                value={value?.path ?? value?.location ?? ''}
                onChange={(e) => onChange({ class: k, path: e.target.value })}
            />
        );
    } else if (k === 'boolean') {
        const effective = value ?? defaultValue;
        control = (
            <button
                type="button"
                {...props}
                role="switch"
                aria-label={name}
                aria-checked={effective === true}
                aria-describedby={[props['aria-describedby'], switchDescription].filter(Boolean).join(' ')}
                className="pe-switch"
                onClick={() => onChange(!effective)}
            >
                <i aria-hidden="true" />
                <span id={switchDescription}>
                    {value == null
                        ? defaultValue === undefined
                            ? 'Unset'
                            : 'Tool default · ' + String(defaultValue)
                        : value
                          ? 'On · true'
                          : 'Off · false'}
                </span>
            </button>
        );
    } else if (def.options || k === 'enum') {
        const opts = (def.options || b.symbols).filter((x) => x !== null);
        control = (
            <select
                {...props}
                value={value ?? ''}
                onChange={(e) =>
                    onChange(e.target.value === '' ? undefined : opts.find((x) => String(x) === e.target.value))
                }
            >
                <option value="">{def.hasDefault ? 'Tool default' : 'Choose a value'}</option>
                {opts.map((o) => (
                    <option key={o} value={o}>
                        {o}
                    </option>
                ))}
            </select>
        );
    } else if (numeric(b)) {
        control = (
            <div className="pe-number">
                <input
                    {...props}
                    type="text"
                    inputMode={['int', 'long'].includes(k) ? 'numeric' : 'decimal'}
                    value={value ?? ''}
                    onChange={change}
                    placeholder={defaultValue != null ? String(defaultValue) : 'Enter a number'}
                />
                {def.bounds && (
                    <input
                        className="pe-range"
                        aria-label={name + ' slider'}
                        type="range"
                        step={['int', 'long'].includes(k) ? 1 : 'any'}
                        min={def.bounds[0]}
                        max={def.bounds[1]}
                        value={
                            Number.isFinite(Number(value ?? defaultValue))
                                ? Number(value ?? defaultValue)
                                : def.bounds[0]
                        }
                        onChange={(e) => onChange(String(Number(Number(e.target.value).toPrecision(5))))}
                    />
                )}
            </div>
        );
    } else if (k === 'string') {
        control = (
            <input
                {...props}
                type="text"
                value={value ?? ''}
                placeholder={defaultValue != null ? String(defaultValue) : 'Enter text'}
                onChange={change}
            />
        );
    } else {
        control = <small>Unsupported type · existing value preserved</small>;
    }
    return (
        <div className="pe-value">
            {selector}
            {control}
        </div>
    );
}
