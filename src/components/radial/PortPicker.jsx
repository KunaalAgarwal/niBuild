import { useState, useRef, useLayoutEffect } from 'react';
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
    const rows = ports
        .map((p) => ({ port: p, result: check(end(node, side, p.name)) }))
        .filter(({ port }) => (port.name + ' ' + description(port)).toLowerCase().includes(query.trim().toLowerCase()))
        .sort((a, b) => Number(b.result.compatible) - Number(a.result.compatible));
    const w = Math.min(280, view.w - 8),
        h = Math.min(296, 52 + ports.length * 60, view.h - 8);
    useLayoutEffect(() => {
        if (keyboard) search.current?.focus({ preventScroll: true });
    }, [keyboard]);

    const title = side === 'inputs' ? 'inputs' : 'outputs';
    return (
        <section
            className="radial-popup radial-picker nodrag nopan nowheel"
            aria-label={`Pick ${title}`}
            data-rnode={node}
            data-side={side}
            style={popupPosition(bounds, w, h, side, view)}
            onWheel={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
                if (['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (e.key === 'Enter') {
                        if (rows[active]) choose(end(node, side, rows[active].port.name), true);
                    } else {
                        const next = Math.max(0, Math.min(rows.length - 1, active + (e.key === 'ArrowDown' ? 1 : -1)));
                        setActive(next);
                        list.current?.children[next]?.scrollIntoView({ block: 'nearest' });
                    }
                }
            }}
        >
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
                {rows.map(({ port, result }, i) => (
                    <div
                        role="option"
                        id={`radial-option-${i}`}
                        key={port.name}
                        aria-selected={active === i}
                        data-rnode={node}
                        data-side={side}
                        data-name={port.name}
                        data-port-row=""
                        className={result.compatible ? '' : 'incompatible'}
                        onPointerMove={(e) => {
                            if (e.pointerType === 'mouse') setActive(i);
                        }}
                        onClick={() => choose(end(node, side, port.name))}
                    >
                        <div>
                            <strong>{port.name}</strong>
                            <small>{portType(port)}</small>
                        </div>
                        {description(port) && <p>{description(port)}</p>}
                        {(connected?.has(port.name) || result.reason) && (
                            <p className="radial-hint">
                                {[connected?.has(port.name) && 'Connected', result.reason].filter(Boolean).join(' · ')}
                            </p>
                        )}
                    </div>
                ))}
                {!rows.length && <p className="radial-empty">No matching ports</p>}
            </div>
        </section>
    );
}
