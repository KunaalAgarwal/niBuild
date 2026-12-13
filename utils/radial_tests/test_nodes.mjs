import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { closeTestBrowser, setup, clickEmptyCanvas } from './browser.mjs';
import { mixed, extras, links } from './nodeFixture.mjs';

const opts = { viewport: { width: 2440, height: 1040 } };
const longName = 'wb_command_surface_sphere_project_unproject';
const count = (p, selector, n) =>
    p.waitForFunction(([s, n]) => document.querySelectorAll(s).length === n, [selector, n]);
const node = (p, id) => p.locator(`.react-flow__node[data-id="${id}"]`);
async function pick(p, id, side, name) {
    await node(p, id).hover();
    await p.locator(`.radial-add[data-rnode="${id}"][data-side="${side}"]`).click();
    if (id === 'custom') await p.locator(`[data-step-row][data-name="${name.split('/')[0]}"]`).click();
    await p.getByRole('combobox').fill(name.split('/').at(-1));
    await p.locator(`[data-port-row][data-name="${name}"]`).click();
}
async function readCWL(p) {
    await p.waitForFunction(() => document.querySelector('.cwl-code')?.textContent.includes('reference: T1w'));
    return p.locator('.cwl-code').first().innerText();
}
const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
try {
    const reference = await setup(mixed, opts);
    const expected = await readCWL(reference.p);
    if (process.env.PREVIOUS_CWL) assert.equal(expected, await readFile(process.env.PREVIOUS_CWL, 'utf8'));
    await reference.ctx.close();
    const { p, ctx } = await setup({ ...mixed, edges: [] }, opts);
    const errors = [];
    p.on('pageerror', (err) => errors.push(err.message));
    await count(p, '.radial-ring', 6);
    assert.equal(await p.locator('.radial-dot.connected').count(), 0);
    assert.equal(await p.locator('.radial-dot.available[data-rnode=bet]').count(), 6);
    await node(p, 'bet').hover();
    await count(p, '.radial-label[data-rnode=bet]', 6);
    await p.mouse.move(3, 3);
    await count(p, '.radial-label', 0);
    for (const [from, out, to, input] of links) {
        await pick(p, from, 'outputs', out);
        await pick(p, to, 'inputs', input);
        await p
            .locator('.radial-group')
            .filter({ has: p.locator(`[data-strand='${JSON.stringify([out, input])}']`) })
            .waitFor({ state: 'attached' });
    }
    await clickEmptyCanvas(p);
    await p.mouse.move(3, 3);
    await count(p, '.radial-add-row', 0);
    await count(p, '.radial-label', 10);
    assert.equal(await readCWL(p), expected);
    console.log('Passed mixed-node wiring and byte-for-byte CWL comparison.');
    // Close the preview for a canvas wide enough to see the full chain at 100%.
    await p.locator('.ide-cwl-preview [title="Collapse panel"]').click();
    await p.waitForFunction(
        () => Math.round(document.querySelector('.react-flow__node').getBoundingClientRect().width) === 104,
    );
    const labels = await p.locator('.radial-label').evaluateAll((es) =>
        es.map((el) => ({
            name: el.dataset.name,
            node: el.dataset.rnode,
            side: el.dataset.side,
            box: el.getBoundingClientRect().toJSON(),
            readable: el.scrollWidth <= el.clientWidth,
        })),
    );
    const bodies = await p
        .locator('.react-flow__node')
        .evaluateAll((es) => es.map((el) => el.getBoundingClientRect().toJSON()));
    const pane = await p.locator('.react-flow').boundingBox();
    for (const [from, out, to, input] of links) {
        for (const [id, name, side] of [
            [from, out, 'outputs'],
            [to, input, 'inputs'],
        ]) {
            const l = labels.find((l) => l.node === id && l.name === name && l.side === side);
            assert.ok(l?.readable, 'Full endpoint name fits at rest: ' + name);
            assert.ok(
                !labels.some((other) => other !== l && overlap(l.box, other.box)) &&
                    !bodies.some((b) => overlap(l.box, b)),
                'Clear space for ' + name,
            );
            assert.ok(
                l.box.x >= pane.x &&
                    l.box.x + l.box.width <= pane.x + pane.width &&
                    l.box.y >= pane.y &&
                    l.box.y + l.box.height <= pane.y + pane.height,
            );
        }
    }
    assert.equal(Math.round(bodies[0].width), 104, 'Default zoom');
    console.log('Passed five-node linear path with all endpoint labels visible at default zoom.');
    const f = node(p, 'flirt'),
        title = await f.locator('.node-label').boundingBox();
    const flags = await Promise.all(
        ['Scatter', 'Conditional'].map((name) => f.locator(`[aria-label="${name}"]`).boundingBox()),
    );
    assert.ok(flags.every((b) => b && b.y >= title.y + title.height && !labels.some((l) => overlap(l.box, b))));
    assert.ok(!overlap(...flags));
    const dots = await p.locator('.radial-dot').evaluateAll((es) => es.map((e) => e.getBoundingClientRect().toJSON()));
    assert.ok(flags.every((b) => !dots.some((d) => overlap(b, d))));
    console.log('Passed both badges below the title and clear of ports and labels.');
    if (process.env.NODE_SCREENSHOT) {
        const a = await node(p, 'in').boundingBox(),
            z = await node(p, 'out').boundingBox(),
            b = await node(p, 'bids').boundingBox();
        await p.screenshot({
            path: process.env.NODE_SCREENSHOT,
            clip: {
                x: Math.floor(a.x - 18),
                y: Math.floor(a.y - 40),
                width: Math.ceil(z.x + z.width - a.x + 36),
                height: Math.ceil(b.y + b.height - a.y + 62),
            },
        });
    }
    // Click an existing output followed by an existing input. Repeating the
    // mapping must leave exactly one history entry for the preceding real edit.
    await p.locator('.radial-dot[data-rnode="bet"][data-name="brain_extraction"]').click();
    await p.locator('.radial-dot[data-rnode="custom"][data-name="math/input"]').click();
    await p.getByRole('status').filter({ hasText: 'Already connected' }).waitFor();
    await count(p, '.radial-strand', 5);
    await p.keyboard.press('Control+z');
    await count(p, '.radial-strand', 4);
    await p.keyboard.press('Control+Shift+z');
    await count(p, '.radial-strand', 5);
    await p.locator('.ide-cwl-preview .ide-collapsed-strip').click();
    assert.equal(await readCWL(p), expected);
    const search = p.getByPlaceholder('Search tools');
    await search.fill(longName);
    const item = p.locator('.workflow-menu-item').filter({ hasText: longName }).first();
    await item.dragTo(p.locator('.react-flow__pane'), { targetPosition: { x: 240, y: 100 } });
    const added = p.locator('.react-flow__node').filter({ has: p.locator('.node-label', { hasText: longName }) });
    await added.waitFor();
    await added.hover();
    const l = added.locator('.node-label');
    assert.ok(
        await l.evaluate(
            (el) =>
                el.scrollWidth > el.clientWidth &&
                getComputedStyle(el).textOverflow === 'ellipsis' &&
                getComputedStyle(el).whiteSpace === 'nowrap',
        ),
    );
    const tooltip = added.getByRole('tooltip');
    assert.equal(await tooltip.innerText(), longName);
    const card = await tooltip.boundingBox(),
        frame = await p.locator('.react-flow').boundingBox();
    assert.ok(
        card.x >= frame.x &&
            card.y >= frame.y &&
            card.x + card.width <= frame.x + frame.width &&
            card.y + card.height <= frame.y + frame.height,
    );
    await clickEmptyCanvas(p);
    await p.keyboard.press('Control+z');
    await added.waitFor({ state: 'detached' });
    await p.keyboard.press('Control+Shift+z');
    await added.waitFor();
    await count(p, '.radial-strand', 5);
    console.log('Passed long tool title, hover reveal, node and edge undo/redo.');
    assert.deepEqual(errors, []);
    await ctx.close();
    const colors = await setup({ ...mixed, nodes: [...mixed.nodes, ...extras] }, opts);
    await count(colors.p, '.radial-ring', 8);
    const palette = await colors.p.locator('.react-flow__node').evaluateAll((ns) =>
        Object.fromEntries(
            ns.map((n) => {
                const s = getComputedStyle(n);
                if (
                    !n.querySelector('.radial-node') ||
                    n.offsetWidth !== n.offsetHeight ||
                    s.borderTopLeftRadius !== '50%'
                )
                    throw new Error('Unexpected node shape ' + n.dataset.id);
                return [n.dataset.id, [s.backgroundColor, s.backgroundImage, s.borderTopColor]];
            }),
        ),
    );
    assert.deepEqual(palette.in, palette.out);
    assert.deepEqual(palette.in, palette.bids);
    assert.deepEqual(palette.in, palette.template);
    assert.equal(new Set(['in', 'bet', 'custom'].map((k) => palette[k][1])).size, 3);
    assert.equal(new Set(['in', 'bet', 'custom'].map((k) => palette[k][2])).size, 3);
    // fMRIPrep is a tool node like any other.
    assert.deepEqual(palette.fmriprep, palette.bet);
    if (process.env.PREVIOUS_COLORS)
        assert.deepEqual(palette, JSON.parse(await readFile(process.env.PREVIOUS_COLORS, 'utf8')));
    // Test against every surface stop so either light or dark text is covered.
    const contrasts = await colors.p.locator('.radial-node').evaluateAll((nodes) => {
        const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
        function luminance(color) {
            ctx.fillStyle = color;
            ctx.fillRect(0, 0, 1, 1);
            const [r, g, b] = [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3).map((byte) => {
                const c = byte / 255;
                return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
            });
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        }
        return nodes.flatMap((node) => {
            const probe = document.createElement('span');
            node.append(probe);
            const stops = ['--radial-top', '--radial-mid', '--radial-base'].map((token) => {
                probe.style.color = `var(${token})`;
                return luminance(getComputedStyle(probe).color);
            });
            probe.remove();
            return [
                ...node.querySelectorAll('.node-label,.radial-version,.radial-node-summary,.radial-node-badges > span'),
            ].map((el) => {
                const style = getComputedStyle(el);
                const fg = luminance(style.color);
                const backgrounds = el.closest('.radial-node-badges') ? [luminance(style.backgroundColor)] : stops;
                const ratios = backgrounds.map((bg) => (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05));
                return [el.textContent, Math.min(...ratios)];
            });
        });
    });
    for (const [label, ratio] of contrasts) assert.ok(ratio >= 4.5, `${label} contrast is ${ratio.toFixed(2)}:1`);
    const bet = node(colors.p, 'bet');
    await bet.click();
    assert.ok(await bet.evaluate((el) => el.matches('.selected') && getComputedStyle(el).outlineStyle === 'solid'));
    await clickEmptyCanvas(colors.p);
    await colors.p.keyboard.press('Tab');
    await bet.focus();
    assert.ok(
        await bet.evaluate((el) => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle === 'solid'),
    );
    console.log(
        'Passed node color families, selection and keyboard focus, and text contrast (minimum ' +
            Math.min(...contrasts.map(([, ratio]) => ratio)).toFixed(2) +
            ':1).',
    );
    await colors.ctx.close();
} finally {
    await closeTestBrowser();
}
