import { useEffect, useRef, useState } from 'react';

function identify(el) {
    const port = el?.closest('[data-rnode]'),
        node = el?.closest('.react-flow__node');
    const wire = el?.closest('[data-rgroup]');
    if (wire && port?.matches('.radial-label')) return { group: wire.dataset.rgroup, key: port.dataset.strand };
    return {
        node: port?.dataset.rnode || node?.dataset.id,
        side: port?.dataset.side,
        name: el?.closest('[data-port-dot],[data-port-detail]')?.dataset.name,
        group: wire?.dataset.rgroup,
        key: el?.closest('[data-strand]')?.dataset.strand,
    };
}
const empty = {};
const same = (a, b) => ['node', 'side', 'name', 'group', 'key'].every((k) => a[k] === b[k]);

// Canvas nodes live in React Flow's transformed viewport. The radial controls
// are siblings in screen space, so hover and keyboard focus span both trees.
export function useCanvasInspection(root, handlers) {
    const latest = useRef(handlers);
    latest.current = handlers;
    const [hover, setHover] = useState(empty),
        [focus, setFocus] = useState(empty),
        [touch, setTouch] = useState(null);
    const point = useRef({ x: 0, y: 0 });
    useEffect(() => {
        const canvas = root.current?.closest('.react-flow');
        if (!canvas) return;
        const hitPoint = root.current.querySelector('.radial-wires').createSVGPoint();
        let leave,
            close,
            frame,
            keyboard = true;
        const update = (setter, next) => setter((prev) => (same(prev, next) ? prev : next));
        let panePress = null,
            retainedGroup;
        let pointerWasLast = false,
            pointerInfo = {};
        function move(e) {
            pointerWasLast = true;
            const h = latest.current,
                el = document.elementFromPoint(e.clientX, e.clientY);
            const inside = canvas.contains(el),
                rect = canvas.getBoundingClientRect();
            const p = { x: e.clientX - rect.left, y: e.clientY - rect.top };
            point.current = p;
            if (h.wire && !frame)
                frame = requestAnimationFrame(() => {
                    frame = 0;
                    latest.current.moveWire(point.current);
                });
            const info = inside ? identify(el) : {};
            if (inside && !h.wire && !info.group) {
                const group = h.groups.get(retainedGroup);
                if (info.node && group && (info.node === group.source || info.node === group.target)) {
                    info.group = group.id;
                } else if (el.closest('.react-flow__pane')) {
                    // Hit-test the filled space without intercepting pane gestures or
                    // stealing clicks from a different visible strand crossing the fan.
                    hitPoint.x = p.x;
                    hitPoint.y = p.y;
                    for (const area of root.current.querySelectorAll('.radial-fan-area')) {
                        if (area.isPointInFill(hitPoint) || area.isPointInStroke(hitPoint)) {
                            const id = area.parentElement.dataset.rgroup;
                            if (!info.group || id === retainedGroup) info.group = id;
                            if (id === retainedGroup) break;
                        }
                    }
                }
            }
            if (
                inside &&
                !info.node &&
                (!info.group || h.wire) &&
                !el.closest('.react-flow__panel, .canvas-bottom-bar')
            ) {
                for (const [node, b] of h.bounds) {
                    if (((p.x - b.x) / (b.rx + 8)) ** 2 + ((p.y - b.y) / (b.ry + 8)) ** 2 <= 1) {
                        info.node = node;
                        break;
                    }
                }
            }
            if (inside && !info.node && h.picker) {
                const b = h.bounds.get(h.picker.node),
                    box = root.current.querySelector('.radial-picker')?.getBoundingClientRect();
                if (
                    b &&
                    box &&
                    Math.abs(p.y - b.y) < b.ry &&
                    e.clientY >= box.top &&
                    e.clientY <= box.bottom &&
                    p.x >= Math.min(b.x, box.right - rect.left) &&
                    p.x <= Math.max(b.x, box.left - rect.left)
                )
                    info.node = h.picker.node;
            }
            if (info.node && !info.side) {
                const b = h.bounds.get(info.node);
                if (b)
                    info.side =
                        Math.abs(p.x - b.x) < b.w * 0.18 && h.wire
                            ? h.wire.side === 'inputs'
                                ? 'outputs'
                                : 'inputs'
                            : p.x < b.x
                              ? 'inputs'
                              : 'outputs';
            }
            pointerInfo = info;
            if (info.node || info.group) {
                clearTimeout(leave);
                leave = null;
                retainedGroup = info.group;
                update(setHover, info);
            } else if (!leave)
                leave = setTimeout(
                    () => {
                        retainedGroup = undefined;
                        update(setHover, empty);
                        leave = null;
                    },
                    retainedGroup ? 350 : 250,
                );
            if (
                h.picker &&
                info.node !== h.picker.node &&
                !h.wire &&
                !canvas.querySelector('.radial-picker')?.contains(document.activeElement)
            ) {
                if (!close)
                    close = setTimeout(() => {
                        latest.current.closePicker();
                        close = null;
                    }, 250);
            } else {
                clearTimeout(close);
                close = null;
            }
        }
        function down(e) {
            retainedGroup = undefined;
            keyboard = false;
            panePress =
                canvas.contains(e.target) && e.target.classList.contains('react-flow__pane')
                    ? { x: e.clientX, y: e.clientY, id: e.pointerId }
                    : null;
            update(setFocus, empty);
            const isNode = canvas.contains(e.target) && e.target.closest('.react-flow__node');
            const touched = canvas.contains(e.target) && identify(e.target);
            setTouch(
                e.pointerType === 'touch' && touched
                    ? { node: touched.node, group: touched.group, body: Boolean(isNode) }
                    : null,
            );
            if (e.pointerType === 'touch') update(setHover, empty);
            if (!canvas.contains(e.target)) {
                setHover(empty);
                latest.current.closePicker();
            }
        }
        function up(e) {
            const target = document.elementFromPoint(e.clientX, e.clientY);
            if (
                panePress?.id === e.pointerId &&
                target?.classList.contains('react-flow__pane') &&
                Math.hypot(e.clientX - panePress.x, e.clientY - panePress.y) < 5
            ) {
                latest.current.clear();
                setFocus(empty);
                setHover(empty);
                setTouch(null);
            } else latest.current.release(e, target);
            panePress = null;
        }
        function key(e) {
            if (!canvas.getClientRects().length) return;
            keyboard = true;
            const el = e.target;
            // Keep native Tab order within the node, then visit its screen-space
            // side controls and dots before moving to the next node.
            if (e.key === 'Tab') {
                pointerWasLast = false;
                const f = identify(el),
                    wrapper = el.closest('.react-flow__node');
                if (f.node && canvas.contains(el)) {
                    const node = canvas.querySelector(`.react-flow__node[data-id="${CSS.escape(f.node)}"]`);
                    const actions = node ? [node, ...node.querySelectorAll('button:not([disabled])')] : [];
                    const controls = [
                        ...root.current.querySelectorAll(`button[data-rnode="${CSS.escape(f.node)}"]`),
                    ].filter((b) => b.matches('.radial-add,.radial-dot'));
                    let next;
                    if (wrapper && !e.shiftKey && el === actions.at(-1)) next = controls[0];
                    else if (controls.includes(el)) {
                        const i = controls.indexOf(el) + (e.shiftKey ? -1 : 1);
                        if (i < 0) next = actions.at(-1);
                        else if (i < controls.length) next = controls[i];
                        else {
                            const nodes = [...canvas.querySelectorAll('.react-flow__node')];
                            next =
                                nodes[nodes.indexOf(node) + 1] ||
                                root.current.querySelector('.radial-group') ||
                                canvas.querySelector('.canvas-bottom-btn');
                        }
                    }
                    if (next) {
                        e.preventDefault();
                        next.focus({ preventScroll: true });
                        return;
                    }
                }
            }
            if (
                !canvas.contains(el) &&
                el !== document.body &&
                (el.matches('input,textarea,select') || el.isContentEditable)
            )
                return;
            if (
                ['Backspace', 'Delete'].includes(e.key) &&
                (canvas.contains(el) || el === document.body) &&
                !el.matches('input,textarea,select') &&
                !el.isContentEditable &&
                latest.current.deleteSelected()
            ) {
                e.preventDefault();
                e.stopPropagation();
                return;
            }
            if (e.key === 'Escape') {
                if (latest.current.escape()) {
                    e.preventDefault();
                    e.stopPropagation();
                }
                return;
            }
            if (
                e.key.toLowerCase() !== 't' ||
                e.ctrlKey ||
                e.altKey ||
                e.metaKey ||
                el.matches('input,textarea,select') ||
                el.isContentEditable
            )
                return;
            const f = canvas.contains(el) ? identify(el) : {};
            // During pointer wiring the destination under the pointer takes priority
            // over the control that started the wire.
            const info = pointerWasLast && pointerInfo.node ? pointerInfo : f.node ? f : pointerInfo;
            if (info?.node) {
                e.preventDefault();
                latest.current.openPicker(
                    info.node,
                    info.side || (latest.current.wire?.side === 'outputs' ? 'inputs' : 'outputs'),
                    true,
                );
            }
        }
        function focusIn(e) {
            if (keyboard && canvas.contains(e.target)) update(setFocus, identify(e.target));
            else update(setFocus, empty);
        }
        function focusOut(e) {
            if (!canvas.contains(e.relatedTarget)) update(setFocus, empty);
        }
        function cancel() {
            latest.current.cancelDrag();
        }
        document.addEventListener('pointermove', move);
        document.addEventListener('pointerdown', down, true);
        document.addEventListener('pointerup', up, true);
        document.addEventListener('pointercancel', cancel);
        document.addEventListener('keydown', key, true);
        document.addEventListener('focusin', focusIn);
        document.addEventListener('focusout', focusOut);
        return () => {
            clearTimeout(leave);
            clearTimeout(close);
            cancelAnimationFrame(frame);
            document.removeEventListener('pointermove', move);
            document.removeEventListener('pointerdown', down, true);
            document.removeEventListener('pointerup', up, true);
            document.removeEventListener('pointercancel', cancel);
            document.removeEventListener('keydown', key, true);
            document.removeEventListener('focusin', focusIn);
            document.removeEventListener('focusout', focusOut);
        };
    }, [root]);
    return {
        hover,
        focus,
        touch: touch?.node,
        touchGroup: touch?.group,
        touchBody: touch?.body ? touch.node : null,
        point,
    };
}
