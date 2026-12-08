// All coordinates here are canvas-local CSS pixels, including label gaps and hit targets.
export function nodeBounds(node, [tx, ty, zoom]) {
    const pos = node.positionAbsolute || node.position;
    const w = node.width * zoom,
        h = node.height * zoom;
    return {
        x: tx + pos.x * zoom + w / 2,
        y: ty + pos.y * zoom + h / 2,
        w,
        h,
        rx: w / 2 + 10 * zoom,
        ry: h / 2 + 10 * zoom,
    };
}
export function insideRing(point, bounds, pad = 0) {
    const dx = (point.x - bounds.x) / (bounds.rx + pad);
    const dy = (point.y - bounds.y) / (bounds.ry + pad);
    return dx * dx + dy * dy <= 1 + 1e-12;
}
export function portPositions(bounds, names, extra, side) {
    const spots = new Map();
    // Divide each semicircle into equal intervals, including the gaps at the poles.
    const angles = names.map((_, i) => Math.PI * ((i + 1) / (names.length + 1) - 0.5));
    if (extra && !names.includes(extra)) {
        const limits = [-Math.PI / 2, ...angles, Math.PI / 2];
        const gaps = limits.slice(1).map((v, i) => v - limits[i]);
        const i = gaps.indexOf(Math.max(...gaps));
        angles.push((limits[i] + limits[i + 1]) / 2);
        names = [...names, extra];
    }
    names.forEach((name, i) => {
        spots.set(name, {
            x: bounds.x + (side === 'inputs' ? -1 : 1) * Math.cos(angles[i]) * bounds.rx,
            y: bounds.y + Math.sin(angles[i]) * bounds.ry,
        });
    });
    return spots;
}
// Route a backwards edge around its endpoints. A single horizontal cubic
// would double back through both bodies when the nodes share a row.
export function midpoint(a, b, clearance = 56) {
    return { x: (a.x + b.x) / 2, y: b.x < a.x ? Math.min(a.y, b.y) - clearance : (a.y + b.y) / 2 };
}
// Explicit cubic segments let the visible strand and its hover area share the
// exact same geometry, including curves that loop back to an upstream node.
function segments(a, b, clearance) {
    const bend = Math.max(28, Math.abs(b.x - a.x) * 0.42);
    if (b.x >= a.x) return [[a, { x: a.x + bend, y: a.y }, { x: b.x - bend, y: b.y }, b]];
    const m = midpoint(a, b, clearance),
        dx = Math.min(80, bend);
    return [
        [a, { x: a.x + dx, y: a.y }, { x: a.x + dx, y: m.y }, m],
        [m, { x: 2 * m.x - a.x - dx, y: m.y }, { x: b.x - dx, y: b.y }, b],
    ];
}
const xy = (p) => `${p.x} ${p.y}`;
const commands = (parts) => parts.map(([, c, d, end]) => `C ${xy(c)}, ${xy(d)}, ${xy(end)}`).join(' ');
export function curve(a, b, clearance = 56) {
    return `M ${xy(a)} ${commands(segments(a, b, clearance))}`;
}
export function fanArea(a, b, start, finish, clearance) {
    const back = segments(start, finish, clearance)
        .reverse()
        .map((segment) => segment.reverse());
    return `${curve(a, b, clearance)} L ${xy(finish)} ${commands(back)} Z`;
}

// Anchor each label at its dot. Try full width above and below the wire,
// then use the available width with an ellipsis before moving farther away.
export function placeLabel(dot, side, desired, h, view, obstacles, { persistent = false, below = false } = {}) {
    const right = side === 'outputs';
    if (dot.x < 0 || dot.x > view.w || dot.y < 0 || dot.y > view.h) return null;
    const minWidth = Math.min(desired, 40, view.w - 2);
    const ideal = dot.x + (right ? 10 : -10);
    // At the viewport boundary keep a readable label near its port, clearing
    // the node vertically if there is no outward space.
    const anchor = persistent
        ? clamp(ideal, right ? 1 : 1 + minWidth, right ? view.w - 1 - minWidth : view.w - 1)
        : ideal;
    const room = right ? view.w - 1 - anchor : anchor - 1;
    if (room <= 0 || anchor < 0 || anchor > view.w) return null;
    function slot(y) {
        if (y < 1 || y + h > view.h - 1) return null;
        let w = Math.min(room, desired);
        for (const o of obstacles) {
            if (y >= o.y + o.h || y + h <= o.y) continue;
            if (right && o.x + o.w > anchor) w = Math.min(w, o.x - anchor - 2);
            if (!right && o.x < anchor) w = Math.min(w, anchor - o.x - o.w - 2);
        }
        return w > 0 ? { x: right ? anchor : anchor - w, y, w, h } : null;
    }
    const lanes = persistent ? Math.ceil(view.h / (h + 2)) : 1;
    for (let i = 0; i < lanes; i++) {
        const offset = i * (h + 2);
        const slots = [slot(dot.y - h - 3 - offset), slot(dot.y + 3 + offset)].filter(Boolean);
        if (below) slots.reverse();
        const full = slots.find((s) => s.w === desired);
        if (full) return full;
        if (persistent) {
            const best = slots.sort((a, b) => b.w - a.w)[0];
            if (best?.w >= Math.min(desired, 32)) return best;
        }
    }
    return null;
}
export const clamp = (x, min, max) => Math.max(min, Math.min(x, max));
export function popupPosition(b, w, h, side, view) {
    const right = b.x + b.rx + 12,
        left = b.x - b.rx - 12;
    // Reserve space for the centered action rows above and below the ring.
    const gap = 38,
        above = b.y - b.ry - gap - 4,
        below = view.h - b.y - b.ry - gap - 4;
    const vertical = (onTop, height) => ({
        left: clamp(b.x - w / 2, 4, view.w - w - 4),
        top: onTop ? b.y - b.ry - gap - height : b.y + b.ry + gap,
        width: w,
        height,
    });
    if (side === 'above') {
        if (above >= h) return vertical(true, h);
        if (below >= h) return vertical(false, h);
    }
    const preferred = side === 'inputs' ? 'inputs' : 'outputs';
    for (const dir of [preferred, preferred === 'outputs' ? 'inputs' : 'outputs']) {
        const x = dir === 'outputs' ? right : left - w;
        if (x >= 4 && x + w <= view.w - 4)
            return { left: x, top: clamp(b.y - h / 2, 4, view.h - h - 4), width: w, height: h };
    }
    const height = Math.min(h, Math.max(above, below));
    if (height >= 80) return vertical(above > below, height);
    const room = Math.max(left - 4, view.w - right - 4);
    const width = Math.min(w, Math.max(90, room));
    return {
        left: clamp(left - 4 >= view.w - right - 4 ? left - width : right, 4, view.w - width - 4),
        top: clamp(b.y - h / 2, 4, view.h - h - 4),
        width,
        height: h,
    };
}
