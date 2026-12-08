import { useState, useRef, useLayoutEffect, useEffect } from 'react';
import { formatTypeHint } from '../../utils/edgeMappingUtils';
import { end } from '../../utils/radialMappings';
import { popupPosition } from './geometry';

export function description(port) {
    return [port.description, port.label].find((text) => text && text !== port.name) || '';
}

export function portType(port) {
    if (!port.type) return 'Unknown type';
    const hint = formatTypeHint(port.type, port.extensions || port.acceptedExtensions);
    return port.type && hint !== port.type ? `${port.type} · ${hint}` : hint;
}
export default function PortPicker({ picker, bounds, view, ports, connected, check, choose }) {
    const [query, setQuery] = useState(''),
        [active, setActive] = useState(0);
    const search = useRef(null),
        list = useRef(null);
    const { node, side, keyboard } = picker;
    const [step, setStep] = useState(null);
    const timer = useRef(null);
    useEffect(() => () => clearTimeout(timer.current), []);
    const steps = new Map(ports.filter((p) => p.stepId).map((p) => [p.stepId, p.stepName]));
    const browsing = steps.size > 0 && !step;
    function navigate(id, focusSearch = false) {
        clearTimeout(timer.current);
        setStep(id);
        setQuery('');
        setActive(0);
        if (list.current) list.current.scrollTop = 0;
        if (focusSearch) search.current?.focus();
    }
    const matches = (text) => text.toLowerCase().includes(query.trim().toLowerCase());
    const rows = browsing
        ? [...steps].filter(([, name]) => matches(name)).map(([id, name]) => ({ id, name }))
        : ports
              .filter((p) => !step || p.stepId === step)
              .filter((p) => matches((p.shortName || p.name) + ' ' + description(p)))
              .map((port) => ({
                  id: port.name,
                  name: port.shortName || port.name,
                  port,
                  result: check(end(node, side, port.name)),
              }))
              .sort((a, b) => Number(b.result.compatible) - Number(a.result.compatible));
    function select(row, keyboard) {
        if (browsing) navigate(row.id, keyboard);
        else choose(end(node, side, row.id), keyboard);
    }
    const w = Math.min(280, view.w - 8),
        h = Math.min(296, (step ? 82 : 52) + (browsing ? steps.size : ports.length) * 60, view.h - 8);
    useLayoutEffect(() => {
        if (keyboard) search.current?.focus({ preventScroll: true });
    }, [keyboard]);

    const title = browsing ? 'steps' : side;
    return (
        <section
            className="radial-popup radial-picker nodrag nopan nowheel"
            aria-label={`Pick ${title}`}
            data-rnode={node}
            data-side={side}
            style={popupPosition(bounds, w, h, side, view)}
            onWheel={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
                if (e.target.closest('button')) return;
                if (['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (e.key === 'Enter') {
                        if (rows[active]) select(rows[active], true);
                    } else {
                        const next = Math.max(0, Math.min(rows.length - 1, active + (e.key === 'ArrowDown' ? 1 : -1)));
                        setActive(next);
                        list.current?.children[next]?.scrollIntoView({ block: 'nearest' });
                    }
                }
            }}
        >
            {step && (
                <div className="radial-step-header">
                    <button type="button" onClick={() => navigate(null, true)}>
                        ← Back
                    </button>
                    <strong>{steps.get(step)}</strong>
                </div>
            )}
            <input
                ref={search}
                role="combobox"
                aria-label={`Search ${title}`}
                aria-expanded="true"
                aria-controls="radial-port-options"
                aria-activedescendant={rows.length ? `radial-option-${active}` : undefined}
                placeholder={`Search ${title}…`}
                value={query}
                onChange={(e) => {
                    setQuery(e.target.value);
                    setActive(0);
                }}
            />
            <div ref={list} role="listbox" id="radial-port-options" aria-label={title} className="radial-options">
                {rows.map((row, i) => (
                    <div
                        role="option"
                        id={`radial-option-${i}`}
                        key={(browsing ? 'step-' : 'port-') + row.id}
                        aria-selected={active === i}
                        data-rnode={node}
                        data-side={side}
                        data-name={row.id}
                        data-step-row={browsing ? '' : undefined}
                        data-port-row={browsing ? undefined : ''}
                        className={row.result?.compatible === false ? 'incompatible' : ''}
                        onPointerEnter={(e) => {
                            if (browsing && e.buttons === 1) {
                                clearTimeout(timer.current);
                                timer.current = setTimeout(() => navigate(row.id), 300);
                            }
                        }}
                        onPointerLeave={() => clearTimeout(timer.current)}
                        onPointerMove={(e) => {
                            if (e.pointerType === 'mouse') setActive(i);
                        }}
                        onClick={() => select(row, false)}
                    >
                        <div>
                            <strong>{row.name}</strong>
                            <small>{browsing ? '›' : portType(row.port)}</small>
                        </div>
                        {row.port && description(row.port) && <p>{description(row.port)}</p>}
                        {(connected?.has(row.id) || row.result?.reason || row.port?.internallyWired) && (
                            <p className="radial-hint">
                                {[
                                    connected?.has(row.id) && 'Connected',
                                    row.result?.reason || (row.port?.internallyWired && 'Connected inside'),
                                ]
                                    .filter(Boolean)
                                    .join(' · ')}
                            </p>
                        )}
                    </div>
                ))}
                {!rows.length && <p className="radial-empty">No matching {title}</p>}
            </div>
        </section>
    );
}
