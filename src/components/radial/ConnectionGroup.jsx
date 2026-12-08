import { curve, fanArea } from './geometry';

function Wire({ a, b, className, clearance, ...props }) {
    const d = curve(a, b, clearance);
    return (
        <g className={className} {...props}>
            <path className="radial-stroke" d={d} />
            <path className="radial-hit" d={d} />
        </g>
    );
}

export default function ConnectionGroup({
    group,
    bounds,
    expanded,
    pinned,
    active,
    inspected,
    selected,
    spot,
    caption,
    activate,
    toggle,
    cycle,
}) {
    const s = bounds.get(group.source),
        t = bounds.get(group.target);
    if (!s || !t) return null;
    const a = { x: s.x + s.w / 2, y: s.y },
        b = { x: t.x - t.w / 2, y: t.y };
    const strands = [...group.strands.values()];
    const clearance = Math.max(s.ry, t.ry) + 18;
    const summary =
        s.label + ' to ' + t.label + ', ' + strands.length + (strands.length === 1 ? ' mapping' : ' mappings');
    const announced = selected || (strands.length === 1 ? strands[0] : null);
    return (
        <g
            tabIndex={0}
            role="button"
            data-rgroup={group.id}
            className="radial-group"
            aria-pressed={pinned}
            aria-label={
                summary + (announced ? `, ${caption(announced.from, true)} to ${caption(announced.to, true)}` : '')
            }
            aria-keyshortcuts="Enter Space ArrowUp ArrowDown Delete Escape"
            onKeyDown={(e) => {
                if (['Enter', ' '].includes(e.key)) {
                    e.preventDefault();
                    toggle(group.id);
                } else if (pinned && ['ArrowDown', 'ArrowUp'].includes(e.key)) {
                    e.preventDefault();
                    cycle(group, e.key === 'ArrowDown' ? 1 : -1);
                } else return;
                e.stopPropagation();
            }}
        >
            {expanded &&
                strands.map((m) => {
                    const start = spot(m.from),
                        finish = spot(m.to);
                    return (
                        start &&
                        finish && (
                            <path
                                key={m.key}
                                className="radial-fan-area"
                                aria-hidden="true"
                                d={fanArea(a, b, start, finish, clearance)}
                            />
                        )
                    );
                })}
            {!strands.length && (
                <Wire a={a} clearance={clearance} b={b} className="radial-backbone" onClick={() => toggle(group.id)} />
            )}
            {strands.map((m) => {
                const start = spot(m.from),
                    finish = spot(m.to);
                if (!start || !finish) return null;
                const direct =
                    inspected &&
                    [m.from, m.to].some(
                        (p) => p.node === inspected.node && p.side === inspected.side && p.name === inspected.name,
                    );
                const lit = inspected ? direct : active?.key === m.key;
                return (
                    <Wire
                        key={m.key}
                        clearance={clearance}
                        a={start}
                        b={finish}
                        data-strand={m.key}
                        className={`radial-strand ${lit ? 'lit' : active || inspected ? 'soft' : ''}`}
                        onClick={() => activate(m)}
                    />
                );
            })}
        </g>
    );
}
