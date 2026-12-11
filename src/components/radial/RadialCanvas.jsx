import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'reactflow';
import { checkTypeCompatibility, getToolIO } from '../../utils/edgeMappingUtils';
import {
    acceptsMultiple,
    editMappings,
    end,
    groupKey,
    indexMappings,
    portKey,
    strandKey,
} from '../../utils/radialMappings';
import { clamp, curve, midpoint, nodeBounds, placeLabel, popupPosition, portPositions } from './geometry';
import { useCanvasInspection } from './useCanvasInspection';
import PortPicker, { description, portType } from './PortPicker';
import ConnectionGroup from './ConnectionGroup';
import '../../styles/radialCanvas.css';

const sides = ['inputs', 'outputs'];
const pointStyle = (p) => ({ left: p.x, top: p.y });
const portOf = (el) => end(el.dataset.rnode, el.dataset.side, el.dataset.name);

export default function RadialCanvas({ nodes, edges, commit, scattered }) {
    const root = useRef(null),
        drag = useRef(null),
        suppressClick = useRef(null),
        flashTimer = useRef(null),
        noticeTimer = useRef(null);
    const transform = useStore((s) => s.transform),
        internals = useStore((s) => s.nodeInternals);
    const width = useStore((s) => s.width),
        height = useStore((s) => s.height),
        view = { w: width, h: height };
    const zoom = Math.max(transform[2], 0.5);
    const bounds = useMemo(
        () =>
            new Map(
                [...internals]
                    .filter(([, n]) => n.width && n.height)
                    .map(([id, n]) => [
                        id,
                        { ...nodeBounds(n, transform), label: n.data.displayLabel || n.data.label },
                    ]),
            ),
        [internals, transform],
    );
    const catalog = useMemo(
        () =>
            new Map(
                nodes.map((n) => {
                    const io = getToolIO(n.data);
                    if (io.isDummy) {
                        const sink = n.data.isOutputNode || n.data.label === 'Output';
                        return [n.id, { ...io, [sink ? 'outputs' : 'inputs']: [] }];
                    }
                    return [n.id, io];
                }),
            ),
        [nodes],
    );
    const previews = useMemo(() => {
        const result = new Map();
        // Prefer ports used to pass files, then keep required inputs and catalog order.
        const rank = (p) => (/^(File|Directory)/.test(p.type) ? 0 : 2) + (p.required ? 0 : 1);
        for (const [id, io] of catalog) {
            result.set(
                id,
                Object.fromEntries(
                    sides.map((side) => {
                        const available = io[side].filter((p) => !p.blocked);
                        if (side === 'inputs') available.sort((a, b) => rank(a) - rank(b));
                        return [side, available.slice(0, 3).map((p) => p.name)];
                    }),
                ),
            );
        }
        return result;
    }, [catalog]);
    const { groups, connected, incoming } = useMemo(() => indexMappings(edges, catalog), [edges, catalog]);
    const [pins, setPins] = useState([]),
        [selected, select] = useState(null),
        [flash, setFlash] = useState(null);
    const [wire, setWire] = useState(null),
        [tip, moveWire] = useState(null),
        [picker, setPicker] = useState(null);
    const [replacement, setReplacement] = useState(null),
        [message, setMessage] = useState('');
    const handlers = {
        groups,
        bounds,
        wire,
        picker,
        moveWire,
        openPicker,
        closePicker: () => setPicker(null),
        escape,
        clear,
        release,
        deleteSelected: () => {
            const target = chosen || hovered;
            if (!target) return false;
            disconnect(target);
            return true;
        },
        cancelDrag: () => {
            if (drag.current) stopWire();
        },
    };
    const { hover, focus, touch, touchGroup, touchBody, point } = useCanvasInspection(root, handlers);
    useEffect(
        () => () => {
            clearTimeout(flashTimer.current);
            clearTimeout(noticeTimer.current);
        },
        [],
    );
    useEffect(() => {
        const el =
            touchBody &&
            root.current?.parentElement.querySelector(`.react-flow__node[data-id="${CSS.escape(touchBody)}"]`);
        if (el) {
            el.dataset.touchReveal = '';
            return () => delete el.dataset.touchReveal;
        }
    }, [touchBody]);
    const nearbyRef = useRef(new Set());
    useEffect(() => {
        const container = root.current?.parentElement;
        if (!container) return;
        const prev = nearbyRef.current;
        for (const id of prev) {
            if (!nearby.has(id)) {
                const el = container.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`);
                if (el) delete el.dataset.nearby;
            }
        }
        for (const id of nearby) {
            if (!prev.has(id)) {
                const el = container.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`);
                if (el) el.dataset.nearby = '';
            }
        }
        nearbyRef.current = new Set(nearby);
    });
    const info = (p) => catalog.get(p.node)?.[p.side]?.find((port) => port.name === p.name);
    const caption = (p, full = false) => {
        const meta = info(p);
        return full && meta?.stepId ? `${meta.stepName} · ${meta.shortName}` : meta?.displayName || p.name;
    };
    const pinned = pins.filter((id) => groups.has(id));
    const chosen = groups.get(selected?.group)?.strands.get(selected?.key);
    const hovered = !chosen && hover.key ? groups.get(hover.group)?.strands.get(hover.key) : null;
    const direct = hover.name ? hover : focus.name ? focus : null;
    const nearby = new Set(
        [hover.node, focus.node, touch, picker?.node, wire?.node, replacement?.add.to.node].filter(Boolean),
    );
    const expanded = new Set([...pinned, hover.group, focus.group, flash?.group].filter(Boolean));
    if (direct)
        for (const g of groups.values()) {
            if ([...g.strands.values()].some((m) => [m.from, m.to].some((p) => portKey(p) === portKey(direct))))
                expanded.add(g.id);
        }
    function notify(text) {
        setMessage(text);
        clearTimeout(noticeTimer.current);
        noticeTimer.current = setTimeout(() => setMessage(''), 4200);
    }
    function restore(node) {
        requestAnimationFrame(() =>
            root.current?.parentElement
                .querySelector(`.react-flow__node[data-id="${CSS.escape(node)}"]`)
                ?.focus({ preventScroll: true }),
        );
    }
    function openPicker(node, side, keyboard = false) {
        if (!catalog.get(node)?.[side]?.length) side = side === 'inputs' ? 'outputs' : 'inputs';
        if (!catalog.get(node)?.[side]?.length || replacement) return;
        setPicker({ node, side, keyboard });
    }
    function stopWire() {
        drag.current = null;
        setWire(null);
        setPicker(null);
        setReplacement(null);
        moveWire(null);
    }
    function clear() {
        stopWire();
        select(null);
        setPins([]);
        setFlash(null);
        setMessage('');
    }
    function unpin(id) {
        setPins((prev) => prev.filter((k) => k !== id));
        if (selected?.group === id) select(null);
    }
    function toggle(id) {
        if (pinned.includes(id)) unpin(id);
        else setPins((prev) => [...prev.filter((k) => k !== id), id]);
    }
    function activate(m) {
        if (!pinned.includes(m.group)) {
            toggle(m.group);
            return;
        }
        if (chosen?.group === m.group && chosen.key === m.key) {
            unpin(m.group);
            return;
        }
        select(m);
    }
    function cycle(g, step) {
        const arr = [...g.strands.values()];
        if (!arr.length) return;
        const index = arr.findIndex((m) => chosen?.group === g.id && chosen.key === m.key);
        select(arr[index < 0 ? (step > 0 ? 0 : arr.length - 1) : (index + step + arr.length) % arr.length]);
    }
    function disconnect(m) {
        commit(editMappings(edges, catalog, [m], null));
        select(null);
        if (groups.get(m.group)?.strands.size === 1) {
            unpin(m.group);
            restore(m.to.node);
        } else
            requestAnimationFrame(() =>
                root.current
                    ?.querySelector(`.radial-group[data-rgroup="${CSS.escape(m.group)}"]`)
                    ?.focus({ preventScroll: true }),
            );
        notify(`Disconnected ${caption(m.from, true)} → ${caption(m.to, true)}`);
    }
    function escape() {
        if (wire) {
            restore(wire.node);
            stopWire();
            setMessage('');
            return true;
        }
        if (picker) {
            restore(picker.node);
            setPicker(null);
            return true;
        }
        if (chosen) {
            select(null);
            return true;
        }
        const id = pinned.includes(focus.group) ? focus.group : pinned.at(-1);
        if (id) {
            unpin(id);
            return true;
        }
        return false;
    }
    function check(p) {
        if (info(p)?.blocked) return { compatible: false, reason: info(p).blocked };
        if (!wire) return { compatible: true };
        if (wire.node === p.node) return { compatible: false, reason: 'Choose a port on another node.' };
        if (wire.side === p.side) return { compatible: false, reason: 'Connect an output to an input.' };
        const [from, to] = wire.side === 'outputs' ? [wire, p] : [p, wire];
        const out = info(from),
            input = info(to);
        if (!out || !input) return { compatible: false, reason: 'This port is no longer available.' };
        if (input.blocked) return { compatible: false, reason: input.blocked };
        return checkTypeCompatibility(
            out.type,
            input.type,
            out.extensions,
            input.acceptedExtensions,
            out.scattered ??
                (scattered.has(from.node) && !(catalog.get(from.node)?.isBIDS && from.name === 'bids_directory')),
        );
    }
    function highlight(m) {
        setFlash(m);
        clearTimeout(flashTimer.current);
        flashTimer.current = setTimeout(() => setFlash(null), 1000);
    }
    function save(add, remove = [], reason) {
        commit(editMappings(edges, catalog, remove, add));
        stopWire();
        highlight(add);
        notify(`Connected ${caption(add.from, true)} → ${caption(add.to, true)}${reason ? ' · ' + reason : ''}`);
    }
    function choose(p, keyboard = false) {
        if (replacement) return;
        if (!wire) {
            if (!info(p)) {
                notify('This saved port is no longer available.');
                return;
            }
            if (info(p).blocked) {
                notify(info(p).blocked);
                return;
            }
            setMessage('');
            select(null);
            setWire(p);
            setPicker(null);
            moveWire(keyboard ? null : point.current);
            if (keyboard) restore(p.node);
            return;
        }
        const [from, to] = wire.side === 'outputs' ? [wire, p] : [p, wire];
        const group = groupKey(from.node, to.node),
            key = strandKey(from.name, to.name);
        const add = { group, key, from, to };
        if (from.side !== to.side && groups.get(group)?.strands.has(key)) {
            stopWire();
            highlight(add);
            notify(`Already connected: ${caption(from, true)} → ${caption(to, true)}`);
            if (keyboard) restore(p.node);
            return;
        }
        const result = check(p);
        if (!result.compatible) {
            notify(result.reason);
            return;
        }
        const old = incoming.get(portKey(to)) || [];
        if (old.length && !info(to)?.multiple && !acceptsMultiple(info(to), internals.get(to.node)?.data, old)) {
            setPicker(null);
            setReplacement({ add, old, reason: result.reason, keyboard });
            return;
        }
        save(add, [], result.reason);
        if (keyboard) restore(p.node);
    }

    function release(e, el) {
        const started = drag.current;
        drag.current = null;
        if (!wire || !el || !root.current?.contains(el)) return;
        const dot = el.closest('[data-port-dot]'),
            row = el.closest('[data-port-row]');
        if (!dot && !(row && started)) return;
        const p = portOf(dot || row);
        if (started && portKey(started) === portKey(p)) return;
        if (row) suppressClick.current = { id: portKey(p), time: e.timeStamp };
        choose(p);
    }
    const positions = useMemo(() => {
        const points = new Map();
        for (const [node, b] of bounds) {
            for (const side of sides) {
                const names = [
                    ...new Set([...(previews.get(node)?.[side] || []), ...(connected.get(node)?.[side] || [])]),
                ];
                const temp = wire?.node === node && wire.side === side ? wire.name : undefined;
                for (const [name, xy] of portPositions(b, names, temp, side)) {
                    const p = end(node, side, name);
                    points.set(portKey(p), { ...p, ...xy });
                }
            }
        }
        return points;
    }, [bounds, connected, previews, wire]);
    const spot = (p) => p && positions.get(portKey(p));
    const hoveredGroup = groups.get(hover.group),
        focusedGroup = groups.get(focus.group);
    const single = (g) => (g?.strands.size === 1 ? g.strands.values().next().value : null);
    const inspectedStrand =
        hoveredGroup?.strands.get(hover.key) ||
        single(hoveredGroup) ||
        chosen ||
        groups.get(flash?.group)?.strands.get(flash?.key) ||
        single(focusedGroup);
    const activeFor = (g) => (inspectedStrand?.group === g.id ? inspectedStrand : null);
    const labels = new Map();
    const emphasis = new Set();
    function label(p, strand = null, detail = false, group = strand?.group) {
        const key = portKey(p);
        if (!labels.has(key) && positions.has(key))
            labels.set(key, { dot: positions.get(key), strand, detail, group, slope: 0 });
        return labels.get(key);
    }
    if (direct) label(direct, null, !wire, hover.group);
    if (wire) label(wire);
    if (!direct && !wire && inspectedStrand) {
        label(inspectedStrand.from, inspectedStrand);
        label(inspectedStrand.to, inspectedStrand);
    }
    for (const key of labels.keys()) emphasis.add(key);
    // Shared endpoints appear once. Insert the directly inspected endpoints
    // first so they keep priority when labels would collide on a small canvas.
    const reading = hoveredGroup || focusedGroup || (pinned.includes(touchGroup) && groups.get(touchGroup));
    if (!wire && reading)
        for (const m of reading.strands.values()) {
            label(m.from, null, false, reading.id);
            label(m.to, m);
        }
    // Saved endpoints remain readable after the wire gesture, hover or pin ends.
    for (const g of groups.values()) {
        for (const m of g.strands.values()) {
            const source = label(m.from, null, false, g.id);
            const target = label(m.to, m);
            if (!source || !target) continue;
            // Put text on the side away from the connected curves. Backwards
            // connections loop above both endpoints.
            const backwards = target.dot.x < source.dot.x;
            const direction = Math.sign(target.dot.y - source.dot.y);
            source.slope += backwards ? -1 : direction;
            target.slope += backwards ? -1 : -direction;
        }
    }
    for (const id of nearby)
        for (const side of sides) for (const name of previews.get(id)?.[side] || []) label(end(id, side, name));
    const obstacles = [...bounds.values()].map((b) => ({ x: b.x - b.w / 2, y: b.y - b.h / 2, w: b.w, h: b.h }));
    // Text should never cover the visible dots, including a neighbor’s opposite port.
    for (const p of positions.values()) obstacles.push({ x: p.x - 6, y: p.y - 6, w: 12, h: 12 });
    const pickerBounds = picker && bounds.get(picker.node),
        confirm = replacement?.add;
    const anchor = wire && spot(wire);
    const candidate = direct && spot(direct);
    const cursor = wire && (candidate && candidate.node !== wire.node ? candidate : tip);
    const disconnectTarget = chosen || hovered;
    const actionA = disconnectTarget && spot(disconnectTarget.from),
        actionB = disconnectTarget && spot(disconnectTarget.to);
    const action =
        actionA &&
        actionB &&
        midpoint(
            actionA,
            actionB,
            Math.max(bounds.get(disconnectTarget.from.node).ry, bounds.get(disconnectTarget.to.node).ry) + 18,
        );
    return (
        <div className="radial-layer" ref={root}>
            <svg className="radial-wires" aria-label="Workflow connections">
                {[...groups.values()].map((g) => (
                    <ConnectionGroup
                        key={g.id}
                        group={g}
                        bounds={bounds}
                        expanded={expanded.has(g.id)}
                        pinned={pinned.includes(g.id)}
                        active={activeFor(g)}
                        inspected={direct}
                        selected={chosen?.group === g.id ? chosen : null}
                        caption={caption}
                        spot={spot}
                        activate={activate}
                        toggle={toggle}
                        cycle={cycle}
                    />
                ))}
                {[...bounds].map(([id, b]) => (
                    <ellipse key={id} data-node-id={id} className="radial-ring" cx={b.x} cy={b.y} rx={b.rx} ry={b.ry} />
                ))}
                {anchor && cursor && !replacement && (
                    <path
                        className="radial-preview"
                        d={wire.side === 'outputs' ? curve(anchor, cursor) : curve(cursor, anchor)}
                    />
                )}
            </svg>
            {[...nearby].map((node) => {
                const b = bounds.get(node);
                if (!b) return null;
                const available = sides.filter((side) => catalog.get(node)?.[side]?.length);
                if (!available.length) return null;
                return (
                    <div
                        key={node}
                        className="radial-add-row"
                        data-rnode={node}
                        style={{ left: b.x, top: b.y + b.ry + 8, transform: `translateX(-50%) scale(${zoom})` }}
                    >
                        {available.map((side) => (
                            <button
                                key={side}
                                data-rnode={node}
                                data-side={side}
                                className="radial-add nodrag nopan"
                                aria-keyshortcuts="T"
                                title={`Choose ${side} for ${b.label} (T)`}
                                onClick={(e) => openPicker(node, side, e.detail === 0)}
                            >
                                + {side === 'inputs' ? 'Input' : 'Output'}
                            </button>
                        ))}
                    </div>
                );
            })}
            {[...positions].map(([key, p]) => {
                const lit = emphasis.has(key);
                const saved = connected.get(p.node)?.[p.side]?.has(p.name);
                return (
                    <button
                        key={key}
                        className={`radial-dot nodrag nopan ${saved ? 'connected' : 'available'} ${lit ? 'lit' : ''}`}
                        style={pointStyle(p)}
                        aria-label={`${bounds.get(p.node)?.label} ${p.side === 'inputs' ? 'input' : 'output'} ${caption(p, true)}`}
                        aria-describedby={
                            direct && key === portKey(direct) && !wire ? 'radial-port-description' : undefined
                        }
                        data-port-dot=""
                        data-rnode={p.node}
                        data-side={p.side}
                        data-name={p.name}
                        onPointerDown={(e) => {
                            if (e.button === 0 && !wire) {
                                drag.current = p;
                                choose(p);
                            }
                        }}
                        onClick={(e) => {
                            if (e.detail === 0) choose(p, true);
                        }}
                    />
                );
            })}
            {[...labels].map(([key, { dot, strand, detail, group, slope }]) => {
                const meta = detail ? info(dot) || {} : null;
                const text = caption(dot, detail);
                const w = detail ? Math.min(200, width - 8) : Math.ceil(text.length * 7.3) + 2,
                    h = detail ? 74 : 16;
                const box = placeLabel(dot, dot.side, w, h, view, obstacles, { persistent: !detail, below: slope < 0 });
                if (!box && !detail) return null;
                const x = box?.x ?? clamp(dot.side === 'inputs' ? dot.x - w - 10 : dot.x + 10, 3, width - w - 3);
                const y = box?.y ?? clamp(dot.y - h - 4, 3, height - h - 3);
                const labelWidth = box?.w ?? w;
                obstacles.push({ x, y, w: labelWidth, h });
                const selectable =
                    strand && dot.side === 'inputs' && pinned.includes(strand.group) && incoming.get(key)?.length === 1;
                const Tag = selectable ? 'button' : 'div';
                return (
                    <Tag
                        key={key}
                        className={detail ? 'radial-detail' : 'radial-label' + (emphasis.has(key) ? ' lit' : '')}
                        data-rnode={dot.node}
                        data-side={dot.side}
                        data-name={dot.name}
                        data-rgroup={group}
                        data-strand={strand?.key}
                        data-port-detail={detail ? '' : undefined}
                        style={{
                            left: x,
                            top: y,
                            width: labelWidth,
                            textAlign: dot.side === 'inputs' ? 'right' : 'left',
                        }}
                        onClick={
                            selectable
                                ? () => activate(strand)
                                : !detail && group && !pinned.includes(group)
                                  ? () => toggle(group)
                                  : undefined
                        }
                    >
                        <span>{text}</span>
                        {detail && (
                            <>
                                <span id="radial-port-description">
                                    <small>{portType(meta)}</small>
                                    <span className="radial-description">{description(meta)}</span>
                                </span>
                            </>
                        )}
                    </Tag>
                );
            })}
            {disconnectTarget && actionA && actionB && (
                <button
                    className="radial-disconnect"
                    data-rgroup={disconnectTarget.group}
                    data-strand={disconnectTarget.key}
                    style={{
                        left: clamp(action.x, 50, width - 50),
                        top: clamp(action.y + 14, 10, height - 16),
                        transform: `translate(-50%, -50%) scale(${zoom})`,
                    }}
                    aria-label={`Disconnect ${caption(disconnectTarget.from, true)} from ${caption(disconnectTarget.to, true)}`}
                    onClick={() => disconnect(disconnectTarget)}
                >
                    Disconnect
                </button>
            )}
            {pickerBounds && (
                <PortPicker
                    key={JSON.stringify([picker.node, picker.side])}
                    picker={picker}
                    bounds={pickerBounds}
                    view={view}
                    ports={catalog.get(picker.node)?.[picker.side] || []}
                    connected={connected.get(picker.node)?.[picker.side]}
                    check={check}
                    choose={(p, k) => {
                        if (
                            !k &&
                            suppressClick.current?.id === portKey(p) &&
                            performance.now() - suppressClick.current.time < 350
                        ) {
                            suppressClick.current = null;
                            return;
                        }
                        choose(p, k);
                    }}
                />
            )}
            {confirm && bounds.has(confirm.to.node) && (
                <div
                    className="radial-popup radial-confirm"
                    role="group"
                    aria-label="Replace input source"
                    data-rnode={confirm.to.node}
                    style={popupPosition(bounds.get(confirm.to.node), Math.min(244, width - 8), 108, 'inputs', view)}
                >
                    <strong>Replace source for {caption(confirm.to, true)}?</strong>
                    <p>
                        {replacement.old
                            .map((m) => bounds.get(m.from.node)?.label + '.' + caption(m.from, true))
                            .join(', ')}{' '}
                        → {bounds.get(confirm.from.node)?.label}.{caption(confirm.from, true)}
                    </p>
                    <button
                        autoFocus={replacement.keyboard}
                        onClick={() => {
                            save(confirm, replacement.old, replacement.reason);
                            if (replacement.keyboard) restore(confirm.to.node);
                        }}
                    >
                        Replace
                    </button>
                    <button
                        onClick={() => {
                            stopWire();
                            if (replacement.keyboard) restore(confirm.to.node);
                        }}
                    >
                        Keep existing
                    </button>
                </div>
            )}
            <div role="status" className={'radial-status' + (message ? ' shown' : '')}>
                {message}
            </div>
        </div>
    );
}
