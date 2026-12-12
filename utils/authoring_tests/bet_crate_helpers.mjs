// Start niBuild with npm run dev. Requires Playwright, Chromium and cwltool on PATH.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import JSZip from 'jszip';
import YAML from 'js-yaml';

export async function pageFor(browser, id, errors = []) {
    const ctx = await browser.newContext({ viewport: { width: 1700, height: 1000 }, acceptDownloads: true });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route(/https:\/\/fonts\.(googleapis|gstatic)\.com\//, (route) => route.abort());
    await page.addInitScript((id) => {
        if (!localStorage.getItem('workspaces')) {
            localStorage.setItem('workspaces', JSON.stringify([{ id, name: 'BET parity', nodes: [], edges: [] }]));
            localStorage.setItem('activeTabKey', JSON.stringify('ws-' + id));
        }
    }, id);
    await page.goto(process.env.NIBUILD_URL || 'http://127.0.0.1:5173/niBuild/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => typeof window.niBuild?.call === 'function');
    return page;
}
export async function download(page, action) {
    const [file] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), action()]);
    return readFile(await file.path());
}
export async function checkCrate(bytes, temporary, id) {
    const archive = await JSZip.loadAsync(bytes),
        dir = path.join(temporary, id);
    const main = Object.keys(archive.files).find((s) => /^workflows\/[^/]+\.cwl$/.test(s));
    assert.ok(main && archive.file('cwl/fsl/bet.cwl') && archive.file('ro-crate-metadata.json'));
    for (const e of Object.values(archive.files)) {
        if (e.dir) continue;
        const target = path.resolve(dir, e.name);
        assert.ok(target.startsWith(dir + path.sep));
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, await e.async('nodebuffer'));
    }
    execFileSync(process.env.CWLTOOL_BIN || 'cwltool', ['--validate', main], { cwd: dir, stdio: 'pipe' });
    const job = Object.keys(archive.files).find((n) => /^workflows\/.*_job\.yml$/.test(n));
    return {
        cwl: YAML.load(await archive.file(main).async('string')),
        job: YAML.load(await archive.file(job).async('string')),
    };
}
// The Output node's choices are in the sidebar: select the node, then open
// Parameters. Each click in the panel is saved at once. There is no Save button.
export async function openOutputPanel(page, node) {
    await node.locator('.radial-node-content').click();
    await page.locator('.ide-sidebar-tab:not(.disabled)').filter({ hasText: 'Parameters' }).click();
    const panel = page.locator('.output-config-panel');
    await panel.waitFor();
    return panel;
}
async function drop(page, name, x, y = 180) {
    await page.getByPlaceholder('Search tools').fill(name);
    const item = page
        .locator('.workflow-menu-item')
        .filter({ has: page.getByText(name, { exact: true }) })
        .first();
    await item.dragTo(page.locator('.react-flow__pane'), { targetPosition: { x, y } });
    return page
        .locator('.react-flow__node')
        .filter({ has: page.locator('.radial-node-content').getByText(name, { exact: true }) })
        .first();
}
async function port(page, node, side, name) {
    const id = await node.getAttribute('data-id');
    await node.hover();
    await page.locator('.radial-add[data-rnode="' + id + '"][data-side="' + side + '"]').click();
    await page.getByRole('combobox').fill(name);
    await page.locator('[data-port-row][data-name="' + name + '"]').click();
}
export async function guiBetCrate(gui, frac, { selectBrain = false } = {}) {
    const input = await drop(gui, 'Input', 150);
    await input.waitFor();
    const bet = await drop(gui, 'bet', 440);
    await bet.waitFor();
    await port(gui, input, 'outputs', 'data');
    await port(gui, bet, 'inputs', 'input');
    if (selectBrain) {
        // Reproduce the requested graph through normal canvas controls, including
        // the named input and the Output node's explicitly saved selection.
        const output = await drop(gui, 'Output', 450, 400);
        await output.waitFor();
        await port(gui, bet, 'outputs', 'brain_extraction');
        await port(gui, output, 'inputs', 'data');
        const panel = await openOutputPanel(gui, output);
        await panel.getByRole('button', { name: 'Select None' }).click();
        await panel.getByText('brain_extraction', { exact: true }).click();
        await panel
            .locator('.output-config-count')
            .filter({ hasText: /^1 of / })
            .waitFor();
        await input.hover();
        await input.getByRole('button', { name: 'Notes' }).click();
        const details = gui.getByRole('dialog', { name: 'Node notes' });
        await details.getByLabel('Name', { exact: true }).fill('T1');
        await gui.locator('.react-flow__pane').click({ position: { x: 10, y: 10 } });
    }
    await bet.locator('.radial-node-content').dblclick();
    const editor = gui.locator('.pe-editor');
    const outputField = editor.getByRole('textbox', { name: 'output', exact: true });
    await outputField.fill('brain');
    await outputField.press('Tab');
    await editor.getByRole('button', { name: /^›Optional|Optional.*11/ }).click();
    const fracField = editor.locator('[data-field="frac"] input').first();
    await fracField.fill(String(frac));
    await fracField.press('Tab');
    // Brief wait for the blur-commit to propagate to the workspace.
    await gui.waitForTimeout(200);
    return await download(gui, () => gui.getByTitle('Generate workflow', { exact: true }).click());
}
