import test from 'node:test';
import assert from 'node:assert/strict';
import {
    indexMappings,
    editMappings,
    groupKey,
    strandKey,
    end,
    portKey,
    acceptsMultiple,
} from '../../src/utils/radialMappings.js';
import { insideRing, portPositions, placeLabel, popupPosition } from '../../src/components/radial/geometry.js';

const edge = (id, source, target, pairs) => ({
    id,
    source,
    target,
    data: { comment: id, mappings: pairs.map(([sourceOutput, targetInput]) => ({ sourceOutput, targetInput })) },
});
const catalog = new Map([['dummy', { isDummy: true }]]);
test('legacy parallel edges group by direction and distinct pair without rewriting saved edges', () => {
    const edges = [
        edge('1', 'dummy', 'b', [['output', 'input']]),
        edge('2', 'dummy', 'b', [
            ['data', 'input'],
            ['data', 'mas'],
        ]),
        edge('3', 'b', 'dummy', [['other', 'input']]),
    ];
    const old = structuredClone(edges);
    const { groups, connected, incoming } = indexMappings(edges, catalog);
    assert.equal(groups.size, 2);
    const g = groups.get(groupKey('dummy', 'b'));
    assert.equal(g.strands.size, 2);
    assert.equal(connected.get('dummy').outputs.size, 1);
    assert.equal(incoming.get(portKey(end('b', 'inputs', 'input'))).length, 1);
    const result = editMappings(edges, catalog, [g.strands.get(strandKey('data', 'input'))], null);
    assert.deepEqual(
        result.map((e) => e.id),
        ['2', '3'],
    );
    assert.deepEqual(result[0].data, { comment: '2', mappings: [{ sourceOutput: 'data', targetInput: 'mas' }] });
    assert.equal(result[1], edges[2]);
    assert.deepEqual(edges, old);
});
test('one edit replaces a single source and keeps other strands and legacy edge metadata', () => {
    const edges = [
        edge('1', 'a', 'b', [
            ['image', 'input'],
            ['mask', 'mas'],
        ]),
        edge('2', 'c', 'b', [['brain', 'ref']]),
    ];
    const old = indexMappings(edges, catalog).incoming.get(portKey(end('b', 'inputs', 'input')));
    const add = { from: end('c', 'outputs', 'brain'), to: end('b', 'inputs', 'input'), group: groupKey('c', 'b') };
    const result = editMappings(edges, catalog, old, add);
    assert.deepEqual(
        result.map((e) => [e.id, e.data.comment, e.data.mappings.length]),
        [
            ['1', '1', 1],
            ['2', '2', 2],
        ],
    );
    assert.equal(result[0].data.mappings[0], edges[0].data.mappings[1]);
    assert.equal(result[1].data.mappings[0], edges[1].data.mappings[0]);
});
test('array, scatter, explicitly merged, generic and historically multi-source inputs can retain sources', () => {
    for (const [type, node, existing, expected] of [
        ['File', {}, [{}], false],
        ['File[]', {}, [{}], true],
        ['File', { scatterInputs: ['in'] }, [], true],
        ['File', { linkMergeOverrides: { in: 'merge_nested' } }, [], true],
        ['any', {}, [], true],
        ['File', {}, [{}, {}], true],
    ]) {
        assert.equal(Boolean(acceptsMultiple({ name: 'in', type }, node, existing)), expected);
    }
});
test('temporary ports preserve saved dot positions on either half', () => {
    for (const side of ['inputs', 'outputs']) {
        const bounds = { x: 100, y: 70, rx: 54, ry: 54 },
            names = ['one', 'two', 'three'];
        const before = portPositions(bounds, names, null, side),
            after = portPositions(bounds, names, 'pending', side);
        for (const [key, p] of before) assert.deepEqual(after.get(key), p);
        assert.equal(after.size, 4);
        assert.equal(new Set([...after.values()].map((p) => p.y)).size, 4);
    }
});
test('labels flip vertically, then suppress on collision. Narrow pickers stay on the canvas', () => {
    const p = { x: 120, y: 60 },
        v = { w: 300, h: 380 };
    const first = placeLabel(p, 'inputs', 64, 16, v, []);
    assert.equal(first.x + 64, p.x - 10);
    const second = placeLabel(p, 'inputs', 64, 16, v, [first]);
    assert.ok(second.y > p.y);
    assert.equal(placeLabel(p, 'inputs', 64, 16, v, [first, second]), null);
    const box = popupPosition({ ...p, rx: 54, ry: 54 }, 280, 296, 'outputs', v);
    assert.ok(box.left >= 0 && box.left + box.width <= v.w && box.top >= p.y + 54 && box.top + box.height <= v.h);
});

test('removing the last strand also clears an empty parallel edge from older files', () => {
    const mapped = edge('one', 'a', 'b', [['out', 'in']]),
        empty = edge('two', 'a', 'b', []),
        other = edge('three', 'b', 'c', []);
    const saved = [empty, mapped, other],
        { groups } = indexMappings(saved, catalog);
    const strands = [...groups.get(groupKey('a', 'b')).strands.values()];
    assert.deepEqual(editMappings(saved, catalog, strands, null), [other]);
});

test('saved ports mirror across the centerline with equal angular spacing on both halves', () => {
    const b = { x: 100, y: 80, rx: 55, ry: 55 };
    for (const n of [1, 2, 3, 4, 7, 32]) {
        const names = Array.from({ length: n }, (_, i) => String(i));
        const left = portPositions(b, names, null, 'inputs'),
            right = portPositions(b, names, null, 'outputs');
        for (const [i, name] of names.entries()) {
            const l = left.get(name),
                r = right.get(name);
            assert.ok(Math.abs(l.x + r.x - 2 * b.x) < 1e-10 && l.y === r.y);
            assert.ok(Math.abs(r.y + right.get(names[n - 1 - i]).y - 2 * b.y) < 1e-10);
            assert.ok(
                Math.abs(Math.atan2(r.y - b.y, r.x - b.x) - (((i + 1) * Math.PI) / (n + 1) - Math.PI / 2)) < 1e-10,
            );
        }
    }
});

test('port anchors lie on the same contour used for circular hover detection', () => {
    for (const zoom of [0.5, 1, 1.5]) {
        const b = { x: 10, y: 12, rx: 62 * zoom, ry: 62 * zoom };
        for (const side of ['inputs', 'outputs']) {
            const ports = portPositions(
                b,
                Array.from({ length: 12 }, (_, i) => String(i)),
                'extra',
                side,
            );
            for (const p of ports.values()) {
                assert.ok(insideRing(p, b));
                assert.equal(insideRing({ x: b.x + (p.x - b.x) * 1.001, y: b.y + (p.y - b.y) * 1.001 }, b), false);
            }
        }
    }
});

test('persistent labels avoid sloping wires, use short spaces and stay visible at the viewport edge', () => {
    const view = { w: 320, h: 240 },
        dot = { x: 120, y: 90 };
    const options = { persistent: true, below: true };
    const below = placeLabel(dot, 'outputs', 100, 16, view, [], options);
    assert.ok(below.y > dot.y);
    const neighbor = { x: 196, y: 50, w: 100, h: 100 };
    const shortened = placeLabel(dot, 'outputs', 100, 16, view, [neighbor], options);
    assert.ok(shortened.w < 100 && shortened.x + shortened.w < neighbor.x);
    for (const [side, x] of [
        ['inputs', 3],
        ['outputs', 318],
    ]) {
        const atEdge = placeLabel({ x, y: 100 }, side, 100, 16, view, [{ x: 0, y: 80, w: view.w, h: 40 }], options);
        assert.ok(atEdge && atEdge.x >= 0 && atEdge.x + atEdge.w <= view.w);
        assert.ok(atEdge.y >= 120 || atEdge.y + 16 <= 80);
    }
});
