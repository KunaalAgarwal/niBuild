// Run against a local Vite server. Each browser context has its own disposable workspace.
import assert from 'node:assert/strict';
import { closeTestBrowser, node, setup, clickEmptyCanvas } from './browser.mjs';
const fixture = {
    id: 'radial-test',
    name: 'Radial test',
    nodes: [node('a', 'bet', 100, 100), node('b', 'fslmaths', 490, 100), node('c', 'flirt', 490, 325)],
    edges: [
        {
            id: 'legacy-a-b',
            source: 'a',
            target: 'b',
            data: { mappings: [{ sourceOutput: 'brain_extraction', targetInput: 'input' }] },
        },
    ],
};
async function assertControlAlignment(page, id) {
    const bottomRow = page.locator(`.radial-add-row[data-rnode="${id}"]`);
    await bottomRow.waitFor();
    // Read all three bounds in one layout frame, including while zoom is animating.
    const [body, top, bottom] = await bottomRow.evaluate((row) => {
        const node = row.closest('.react-flow').querySelector(`.react-flow__node[data-id="${row.dataset.rnode}"]`);
        return [node, node.querySelector('.radial-tool-actions'), row].map((el) => el.getBoundingClientRect().toJSON());
    });
    const cx = (r) => r.x + r.width / 2;
    assert.ok(
        Math.abs(cx(top) - cx(body)) < 1 && Math.abs(cx(bottom) - cx(body)) < 1,
        `Both action rows center on the node (${cx(top)}, ${cx(body)}, ${cx(bottom)})`,
    );
    assert.ok(
        Math.abs(top.width - bottom.width) < 1 && Math.abs(top.height - bottom.height) < 1,
        'Rows use equal sizes',
    );
    assert.ok(
        Math.abs(body.y - top.y - top.height - (bottom.y - body.y - body.height)) < 1.5,
        'Rows have equal clearance',
    );
}
const errors = [];
let testingPage;
try {
    const { p, ctx } = await setup(fixture);
    testingPage = p;
    p.on('pageerror', (e) => errors.push(e.message));
    const body = (id) => p.locator(`.react-flow__node[data-id="${id}"]`);
    const dot = (id, side, name) =>
        p.locator(`.radial-dot[data-rnode="${id}"][data-side="${side}"][data-name="${name}"]`);
    const row = (name) => p.locator(`[data-port-row][data-name="${name}"]`);
    const group = p.locator('.radial-group').first();
    const mappings = async (n) =>
        p.waitForFunction(
            (n) =>
                document
                    .querySelector('.radial-group')
                    ?.getAttribute('aria-label')
                    ?.includes(n + ' mapping'),
            n,
        );
    const rest = async () => {
        await p.mouse.move(5, 5);
        await p.locator('.radial-add-row').first().waitFor({ state: 'detached' });
    };
    const atPath = async (loc, f = 0.5) => {
        const pos = await loc.evaluate((e, t) => {
            const pt = e.getPointAtLength(e.getTotalLength() * t).matrixTransform(e.getScreenCTM());
            return [pt.x, pt.y];
        }, f);
        await p.mouse.move(...pos);
    };
    const open = async (id, side, viaT = false) => {
        const b = await body(id).boundingBox();
        await p.mouse.move(b.x + b.width * (side === 'inputs' ? 0.23 : 0.77), b.y + b.height / 2);
        if (viaT) await p.keyboard.press('t');
        else await p.locator(`.radial-add[data-rnode="${id}"][data-side="${side}"]`).click();
    };
    async function pick(id, side, name, viaT = false) {
        await open(id, side, viaT);
        await p.getByRole('combobox').fill(name);
        await row(name).click();
    }
    async function addMask(to) {
        await pick('a', 'outputs', 'brain_mask');
        await pick('b', 'inputs', to, true);
    }
    await rest();
    assert.equal(await body('a').locator('.radial-version').isVisible(), false);
    await body('a').hover();
    await assertControlAlignment(p, 'a');
    assert.equal(await body('a').locator('.radial-version').innerText(), ':latest');
    await rest();
    await atPath(group.locator('.radial-strand path').first());
    await p.locator('.radial-label').first().waitFor();
    assert.deepEqual((await p.locator('.radial-label').allTextContents()).sort(), ['brain_extraction', 'input']);
    assert.equal(await body('a').locator('.radial-version').isVisible(), false);
    await addMask('mas');
    await mappings(2);
    await body('a').hover();
    const mask = dot('a', 'outputs', 'brain_mask');
    await mask.hover();
    await p.mouse.down();
    await open('b', 'inputs', true);
    await p.getByRole('combobox').fill('mul_file');
    await row('mul_file').hover();
    await p.mouse.up();
    await mappings(3);
    await rest();
    assert.equal(await group.locator('.radial-strand').count(), 3);
    await atPath(group.locator('.radial-strand path').first());
    await p.locator('.radial-strand').first().waitFor({ state: 'attached' });
    assert.equal(await p.locator('.radial-strand').count(), 3);
    assert.equal(await p.locator('.radial-dot.connected[data-rnode="a"]').count(), 2);
    assert.equal(await p.locator('.radial-dot.connected[data-rnode="b"]').count(), 3);
    const maskPaths = await p
        .locator('.radial-strand')
        .evaluateAll((es) =>
            es
                .filter((e) => JSON.parse(e.dataset.strand)[0] === 'brain_mask')
                .map((e) => e.firstChild.getAttribute('d').split(' C')[0]),
        );
    assert.equal(maskPaths.length, 2);
    assert.equal(maskPaths[0], maskPaths[1]);
    const groupNames = ['brain_extraction', 'brain_mask', 'input', 'mas', 'mul_file'];
    const labels = () =>
        p
            .locator('.radial-label')
            .allTextContents()
            .then((x) => x.sort());
    assert.deepEqual(await labels(), groupNames);
    // A stationary pointer in blank space between curves keeps the whole group open.
    const gap = await group.evaluate((g) => {
        const paths = [...g.querySelectorAll('.radial-fan-area')],
            svg = g.ownerSVGElement,
            rect = svg.getBoundingClientRect();
        const area = g.getBBox(),
            probe = svg.createSVGPoint();
        for (let x = Math.ceil(area.x + area.width * 0.3); x < area.x + area.width * 0.7; x += 2)
            for (let y = Math.ceil(area.y); y < area.y + area.height; y += 2) {
                probe.x = x;
                probe.y = y;
                if (
                    paths.some((p) => p.isPointInFill(probe)) &&
                    document.elementFromPoint(rect.x + x, rect.y + y)?.classList.contains('react-flow__pane')
                )
                    return [rect.x + x, rect.y + y];
            }
    });
    assert.ok(gap, 'Interior space between strands');
    await p.mouse.move(...gap);
    await p.waitForTimeout(650);
    assert.equal(await group.locator('.radial-strand').count(), 3);
    assert.deepEqual(await labels(), groupNames);
    const mas = group.locator('.radial-strand');
    const wire = mas.nth(1).locator('path').first();
    await atPath(wire, 0.78);
    assert.deepEqual(await labels(), groupNames);
    assert.deepEqual((await p.locator('.radial-label.lit').allTextContents()).sort(), ['brain_mask', 'mas']);
    if (process.env.RADIAL_SCREENSHOT) {
        await p.locator('.radial-status.shown').waitFor({ state: 'detached' });
        const a = await body('a').boundingBox(),
            b = await body('b').boundingBox();
        await p.screenshot({
            path: process.env.RADIAL_SCREENSHOT,
            clip: {
                x: Math.floor(a.x - 20),
                y: Math.floor(Math.min(a.y, b.y) - 28),
                width: Math.ceil(b.x + b.width - a.x + 40),
                height: Math.ceil(Math.max(a.height, b.height) + 56),
            },
        });
    }
    if (process.env.RADIAL_CONTROLS_SCREENSHOT) {
        await body('a').hover();
        await assertControlAlignment(p, 'a');
        const b = await body('a').boundingBox(),
            clip = {
                x: Math.floor(b.x - 26),
                y: Math.floor(b.y - 56),
                width: Math.ceil(b.width + 52),
                height: Math.ceil(b.height + 112),
            };
        await p.screenshot({ path: process.env.RADIAL_CONTROLS_SCREENSHOT, clip });
    }
    await addMask('mul_file');
    await p.getByRole('status').filter({ hasText: 'Already connected' }).waitFor();
    await mappings(3);
    await p.keyboard.press('Control+z');
    await mappings(2);
    await p.keyboard.press('Control+Shift+z');
    await mappings(3);
    await rest();
    await atPath(group.locator('.radial-strand path').first());
    await p.mouse.down();
    await p.mouse.up();
    assert.equal(await group.getAttribute('aria-pressed'), 'true');
    await group.focus();
    await p.keyboard.press('ArrowUp');
    await p.getByRole('button', { name: 'Disconnect brain_mask from mul_file' }).waitFor();
    await p.keyboard.press('Delete');
    await mappings(2);
    await p.keyboard.press('Control+z');
    await mappings(3);
    await p.waitForFunction(() => JSON.parse(localStorage.workspaces)[0].edges[0].data.mappings.length === 3);
    assert.equal(await p.evaluate(() => JSON.parse(localStorage.workspaces)[0].edges[0].id), 'legacy-a-b');
    const before = await p.locator('.cwl-code').first().innerText();
    await p.reload();
    await mappings(3);
    assert.equal(await p.locator('.cwl-code').first().innerText(), before);
    assert.match(before, /mas: bet\/brain_mask/);
    await pick('b', 'inputs', 'input');
    await pick('a', 'outputs', 'brain_mask');
    await p.getByRole('button', { name: 'Keep existing' }).click();
    await mappings(3);
    await pick('b', 'inputs', 'input');
    await pick('a', 'outputs', 'brain_mask');
    await p.getByRole('button', { name: 'Replace', exact: true }).click();
    await mappings(3);
    await p.waitForFunction(() =>
        JSON.parse(localStorage.workspaces)[0].edges[0].data.mappings.some(
            (m) => m.targetInput === 'input' && m.sourceOutput === 'brain_mask',
        ),
    );
    await pick('a', 'outputs', 'brain_mask');
    await pick('b', 'inputs', 'abs', true);
    await p.getByRole('status').filter({ hasText: 'Type mismatch' }).waitFor();
    await p.keyboard.press('Escape');
    await mappings(3);
    await pick('a', 'outputs', 'brain_skull');
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => document.activeElement?.dataset.id === 'a');
    await p.locator('.react-flow__pane').click({ position: { x: 8, y: 8 } });
    await rest();
    await body('a').hover();
    assert.ok(await dot('a', 'outputs', 'brain_skull').evaluate((el) => el.classList.contains('available')));
    assert.equal(await p.locator('.radial-preview').count(), 0);
    await pick('a', 'outputs', 'brain_mask');
    await pick('c', 'inputs', 'input');
    await p.locator('.radial-group').nth(1).waitFor();
    for (const g of await p.locator('.radial-group').all()) {
        await g.focus();
        await p.keyboard.press('Enter');
    }
    assert.equal(await p.locator('.radial-group[aria-pressed=true]').count(), 2);
    await p.keyboard.press('ArrowDown');
    await p.keyboard.press('Delete');
    assert.equal(await p.locator('.radial-group[aria-pressed=true]').count(), 1);
    await p.keyboard.press('Escape');
    assert.equal(await p.locator('.radial-group[aria-pressed=true]').count(), 0);
    // The preview must be identical to the same three mappings saved by the old editor.
    const legacy = structuredClone(fixture);
    for (const name of ['mas', 'mul_file'])
        legacy.edges.push({
            id: 'parallel-' + name,
            source: 'a',
            target: 'b',
            data: { mappings: [{ sourceOutput: 'brain_mask', targetInput: name }] },
        });
    const other = await setup(legacy);
    await other.p.waitForFunction(() =>
        document.querySelector('.cwl-code')?.textContent.includes('mas: bet/brain_mask'),
    );
    assert.equal(await other.p.locator('.cwl-code').first().innerText(), before);
    await other.ctx.close();

    // Tab through the real node and its controls and start a wire without a mouse.
    await p.locator('.react-flow__pane').click({ position: { x: 8, y: 8 } });
    await rest();
    await p.keyboard.press('Tab');
    await body('a').focus();
    await p.keyboard.press('t');
    let search = p.getByRole('combobox');
    await search.fill('skull');
    await search.press('Enter');
    await p.waitForFunction(() => document.activeElement?.dataset.id === 'a');
    for (let i = 0; i < 20 && !(await body('b').evaluate((el) => el === document.activeElement)); i++)
        await p.keyboard.press('Tab');
    assert.equal(await body('b').evaluate((el) => el === document.activeElement), true);
    await p.keyboard.press('t');
    await search.fill('sub_file');
    await search.press('Enter');
    await mappings(4);
    await body('a').hover();
    await body('a').getByRole('button', { name: 'Info', exact: true }).click();
    const card = await p.locator('.radial-tool-info').boundingBox(),
        tool = await body('a').boundingBox(),
        frame = await p.locator('.react-flow').boundingBox();
    assert.ok(
        card.x >= frame.x - 1 &&
            card.y >= frame.y - 1 &&
            card.x + card.width <= frame.x + frame.width + 1 &&
            card.y + card.height <= frame.y + frame.height + 1,
    );
    await p.getByRole('button', { name: 'Close tool information' }).click();
    await body('a').dblclick();
    await p
        .locator('.pe-editor')
        .getByRole('button', { name: /Runtime/ })
        .click();
    const tag = p.getByRole('textbox', { name: 'Docker image tag' });
    const version = 'test-release-2026-with-a-long-tag';
    await tag.fill(version);
    await p.getByRole('button', { name: 'Save to workflow', exact: true }).click();
    await body('a').hover();
    const v = body('a').locator('.radial-version');
    assert.equal(await v.textContent(), ':' + version);
    assert.ok(await v.evaluate((el) => el.scrollWidth > el.clientWidth));
    await p.mouse.move(5, 5);
    assert.equal(await v.isVisible(), false);
    await ctx.close();

    const touch = await setup(fixture, { hasTouch: true });
    testingPage = touch.p;
    const tn = (id) => touch.p.locator(`.react-flow__node[data-id="${id}"]`);
    const touchPick = async (id, side, name) => {
        await tn(id).tap();
        await touch.p.locator(`.radial-add[data-side="${side}"][data-rnode="${id}"]`).tap();
        await touch.p.getByRole('combobox').fill(name);
        await touch.p.locator(`[data-port-row][data-name="${name}"]`).tap();
    };
    await touchPick('a', 'outputs', 'brain_mask');
    await touchPick('b', 'inputs', 'mas');
    await touch.p.waitForFunction(() =>
        document.querySelector('.radial-group').getAttribute('aria-label').includes('2 mappings'),
    );
    await touch.p.locator('.react-flow__pane').tap({ position: { x: 60, y: 55 } });
    const tapPoint = await touch.p
        .locator('.radial-strand path')
        .first()
        .evaluate((path) => {
            const pt = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM());
            return [pt.x, pt.y];
        });
    await touch.p.touchscreen.tap(...tapPoint);
    assert.equal(await touch.p.locator('.radial-group').getAttribute('aria-pressed'), 'true');
    assert.deepEqual((await touch.p.locator('.radial-label').allTextContents()).sort(), [
        'brain_extraction',
        'brain_mask',
        'input',
        'mas',
    ]);
    await touch.p.locator('.react-flow__pane').tap({ position: { x: 64, y: 57 } });
    await touch.p.waitForFunction(
        () => document.querySelector('.radial-group')?.getAttribute('aria-pressed') === 'false',
    );
    await touch.ctx.close();

    const dense = structuredClone(legacy);
    for (let i = 0; i < 7; i++)
        dense.nodes.push(node('extra-' + i, 'flirt', 80 + (i % 4) * 225, 480 + Math.floor(i / 4) * 160));
    const d = await setup(dense, { viewport: { width: 1040, height: 800 } });
    testingPage = d.p;
    for (let i = 0; i < 3; i++) {
        if (i) await d.p.getByRole('button', { name: 'zoom in', exact: true }).click();
        await d.p.locator('.react-flow__node[data-id="b"]').hover();
        await assertControlAlignment(d.p, 'b');
        assert.equal(await d.p.locator('.radial-layer').evaluate((el) => el.scrollLeft), 0);
        await d.p.locator('.radial-add[data-rnode="b"][data-side=inputs]').click();
        assert.ok((await d.p.getByRole('option').count()) >= 80);
        const paneBox = await d.p.locator('.react-flow').boundingBox(),
            pickerBox = await d.p.locator('.radial-picker').boundingBox();
        assert.ok(
            pickerBox.x >= paneBox.x &&
                pickerBox.y >= paneBox.y &&
                pickerBox.x + pickerBox.width <= paneBox.x + paneBox.width + 0.5,
        );
        await d.p.keyboard.press('Escape');
        await clickEmptyCanvas(d.p);
        await d.p.mouse.move(5, 5);
        const g = d.p.locator('.radial-group').first();
        await g.focus();
        await d.p.keyboard.press('Enter');
        await d.p.keyboard.press('ArrowDown');
        for (const label of await d.p.locator('.radial-label').all()) {
            const gap = await label.evaluate((l) => {
                const d = [...document.querySelectorAll('.radial-dot')].find(
                    (b) => b.dataset.rnode === l.dataset.rnode && b.dataset.name === l.dataset.name,
                );
                const a = d.getBoundingClientRect(),
                    t = l.getBoundingClientRect(),
                    cx = (a.left + a.right) / 2;
                return (l.dataset.side === 'inputs' ? cx - t.right : t.left - cx) - 4.5;
            });
            assert.ok(gap >= 4 && gap <= 6);
        }
        await d.p.keyboard.press('Escape');
        await d.p.keyboard.press('Escape');
    }
    await d.ctx.close();

    assert.deepEqual(errors, []);
    console.log('Passed radial canvas interactions, undo, persisted edge identity and CWL preview.');
} catch (err) {
    console.error(await testingPage?.locator('.radial-layer').innerText());
    console.error(
        await testingPage
            ?.locator('.radial-picker')
            .evaluateAll((es) => es.map((e) => [e.dataset.rnode, e.dataset.side, e.querySelector('input')?.value])),
    );
    throw err;
} finally {
    await closeTestBrowser();
}
