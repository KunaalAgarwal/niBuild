import fs from 'node:fs';
import JSZip from 'jszip';
// Run against Vite with Playwright installed (or point PLAYWRIGHT_MODULE at an installation).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || undefined });
const ctx = await browser.newContext({ viewport: { width: 1580, height: 960 } });
const page = await ctx.newPage(),
    errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const make = (id, label, x, data = {}) => ({
    id,
    type: 'default',
    position: { x, y: 100 },
    data: { label, parameters: {}, ...data },
});
const ws = {
    id: 'parameter-test',
    name: 'Anatomical preprocessing',
    nodes: [make('bet-1', 'bet', 70), make('stats', 'mri_segstats', 360)],
    edges: [],
};
const blur = async (el) => {
    await el.press('Tab');
    await page.waitForTimeout(200);
};
try {
    await page.addInitScript((ws) => {
        if (!localStorage.getItem('workspaces')) {
            localStorage.setItem('workspaces', JSON.stringify([ws]));
            localStorage.setItem('activeTabKey', JSON.stringify('ws-' + ws.id));
        }
    }, ws);
    await page.route(/https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, (route) => route.abort());
    await page.goto(process.env.NIBUILD_URL || 'http://127.0.0.1:5173/niBuild/', { waitUntil: 'domcontentloaded' });
    page.setDefaultTimeout(10000);
    const open = async (id) => {
        const node = page.locator(`.react-flow__node[data-id="${id}"]`);
        await node.locator('.radial-node-content').dblclick();
    };
    const editor = page.locator('.pe-editor');
    const button = (name) => editor.getByRole('button', { name, exact: true });
    const field = (name) => editor.locator(`[data-field="${name}"]`);
    await open('bet-1');
    const outputField = editor.getByRole('textbox', { name: 'output', exact: true });
    await outputField.fill('sub-01_brain');
    await blur(outputField);
    if (process.env.PARAM_SIDEBAR_IMAGE) await editor.screenshot({ path: process.env.PARAM_SIDEBAR_IMAGE });
    await editor.getByRole('button', { name: /^›Optional|Optional.*11/ }).click();
    const maskSwitch = editor.getByRole('switch', { name: 'mask', exact: true });
    await maskSwitch.click();
    await page.waitForTimeout(200);
    await button('Options for frac').click();
    await button('Use expression').click();
    const expr = editor.getByRole('textbox', { name: 'Expression for frac' });
    await expr.fill('inputs.radius >');
    await button('Expand').click();
    assert.equal(await editor.count(), 1);
    assert.equal(await expr.inputValue(), 'inputs.radius >');
    // Invalid expression shows error on blur, not on a batch save
    await expr.press('Tab');
    await editor.getByRole('alert').waitFor();
    assert.ok((await editor.innerText()).includes('JavaScript syntax'));
    await expr.fill('inputs.radius > 30 ? 0.45 : 0.5');
    const when = field('when');
    if (!(await when.isVisible())) await editor.getByRole('button', { name: /Execution.*Always run/ }).click();
    await button('Add condition').click();
    await editor.getByLabel('Condition input').selectOption('mask');
    await button('Return to sidebar').click();
    assert.equal(await editor.count(), 1);
    assert.equal(await expr.inputValue(), 'inputs.radius > 30 ? 0.45 : 0.5');
    await button('Expand').click();
    if (process.env.PARAM_TAB_IMAGE) {
        await page.locator('.ide-cwl-preview').getByTitle('Collapse panel').click();
        await editor.getByRole('navigation', { name: 'Parameter sections' }).waitFor();
        await editor.getByRole('button', { name: /^Changed/ }).click();
        await page.waitForFunction(
            () => document.querySelector('.pe-filter button:last-child')?.getAttribute('aria-pressed') === 'true',
        );
        await editor.screenshot({ path: process.env.PARAM_TAB_IMAGE });
        await button('All').click();
        await page.locator('.ide-cwl-preview .ide-collapsed-strip').click();
    }
    // Commit pending expression and condition edits by blurring
    await expr.press('Tab');
    await page.waitForTimeout(200);
    // The condition needs a commit too — blur the condition's last interactive element
    const condInput = editor.getByLabel('Condition input');
    if (await condInput.isVisible()) await condInput.press('Tab');
    await page.waitForTimeout(200);
    const live = page.locator('.ide-cwl-preview .cwl-code');
    await live.waitFor();
    await page.waitForFunction(() =>
        document.querySelector('.ide-cwl-preview .cwl-code')?.textContent.includes('$(inputs.mask == true)'),
    );
    await button('View in CWL').click();
    const code = page.locator('.ide-pane-aux .cwl-code');
    await page.waitForFunction(() =>
        document.querySelector('.ide-pane-aux .cwl-code')?.textContent.includes('$(inputs.mask == true)'),
    );
    assert.ok((await code.innerText()).includes('$(inputs.radius > 30 ? 0.45 : 0.5)'));
    const download = page.waitForEvent('download');
    await page.getByTitle('Generate workflow', { exact: true }).click();
    const zip = await JSZip.loadAsync(fs.readFileSync(await (await download).path()));
    assert.match(await zip.file('workflow_summary.md').async('string'), /sub-01_brain/);
    const workflowFile = Object.keys(zip.files).find((f) => f.startsWith('workflows/') && f.endsWith('.cwl'));
    assert.equal((await zip.file(workflowFile).async('string')).trim(), (await code.textContent()).trim());
    await page.locator('.ide-tab').filter({ hasText: 'Anatomical preprocessing' }).first().click();
    await open('bet-1');
    assert.ok(await button('Return to sidebar').isVisible());
    await button('Return to sidebar').click();
    await page.waitForTimeout(400);
    const stored = async () => page.evaluate(() => JSON.parse(localStorage.getItem('workspaces'))[0]);
    let data = (await stored()).nodes[0].data;
    assert.equal(data.parameters.mask, true);
    assert.equal(data.parameters.output, 'sub-01_brain');
    assert.ok(data.expressions.frac);
    assert.ok(data.whenExpression);
    await button('Use literal').click();
    await blur(editor.getByRole('textbox', { name: 'frac', exact: true }));
    await button('Edit as code').click();
    assert.equal(await editor.getByLabel('Condition code').inputValue(), '$(inputs.mask == true)');
    await editor.getByLabel('Condition code').fill('$(inputs.mask && inputs.radius > 20)');
    await button('Remove condition').click();
    await page.waitForTimeout(400);
    data = (await stored()).nodes[0].data;
    assert.ok(!data.expressions.frac);
    assert.ok(!data.whenExpression);
    await page.waitForFunction(
        () => !document.querySelector('.ide-cwl-preview .cwl-code')?.textContent.includes('$(inputs.mask == true)'),
    );
    await open('stats');
    await editor.getByLabel('Find a setting').fill('List of segment');
    await editor.getByLabel('Find a setting').fill('id');
    const ids = field('id');
    await ids.getByRole('button', { name: 'Add item' }).click();
    await ids.getByLabel('id item 1', { exact: true }).fill('2');
    await ids.getByRole('button', { name: 'Add item' }).click();
    await ids.getByLabel('id item 2', { exact: true }).fill('7');
    await ids.getByLabel('id item 2', { exact: true }).press('Tab');
    await page.waitForTimeout(200);
    await button('View job values').click();
    await page.waitForFunction(() =>
        /mri_segstats_id:\s*\n\s*- 2\s*\n\s*- 7/.test(document.querySelector('.ide-pane-aux .cwl-code')?.textContent),
    );
    const second = {
        ...ws,
        id: 'composite-parameter-test',
        nodes: [
            make('sub', 'Anatomical tools', 50, {
                isCustomWorkflow: true,
                internalNodes: [
                    { id: 'extract', label: 'bet', parameters: {} },
                    { id: 'segment', label: 'fast', parameters: {} },
                ],
                internalEdges: [],
            }),
            // Stored while fMRIPrep was a pipeline node: it loads as the fmriprep tool node.
            make('pipe', 'fMRIPrep', 360, {
                isPipeline: true,
                pipelineId: 'fmriprep',
                pipelineOptions: { cifti_output: '91k', sdc_method: 'syn' },
            }),
        ],
    };
    await page.evaluate((w) => {
        localStorage.clear();
        localStorage.setItem('workspaces', JSON.stringify([w]));
        localStorage.setItem('activeTabKey', JSON.stringify('ws-' + w.id));
    }, second);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await open('sub');
    const subOutput = editor.getByLabel('output', { exact: true });
    await subOutput.fill('sub-02_brain');
    await blur(subOutput);
    await button('Next step').click();
    await editor.getByLabel('Find a setting').fill('image_type');
    const imgType = editor.getByLabel('image_type', { exact: true });
    await imgType.selectOption('2');
    await blur(imgType);
    await button('Expand').click();
    assert.equal(await editor.getByLabel('image_type', { exact: true }).inputValue(), '2');
    await page.locator('.ide-tab.active').getByTitle('Close tab').click();
    // With auto-apply, closing the tab just closes it — no save prompt
    await page.waitForTimeout(400);
    await page.waitForFunction(
        () =>
            JSON.parse(localStorage.getItem('workspaces'))[0].nodes.find((n) => n.id === 'sub').data.internalNodes[1]
                .parameters.image_type === 2,
    );
    assert.equal((await stored()).nodes[0].data.internalNodes[0].parameters.output, 'sub-02_brain');
    await open('pipe');
    await editor.getByLabel('Find a setting').fill('cifti_output');
    assert.equal(await editor.getByLabel('cifti_output', { exact: true }).inputValue(), '91k');
    await editor.getByLabel('Find a setting').fill('skull_strip_t1w');
    const stripField = editor.getByLabel('skull_strip_t1w', { exact: true });
    await stripField.selectOption('skip');
    await blur(stripField);
    await page.waitForFunction(() => {
        const { data } = JSON.parse(localStorage.getItem('workspaces'))[0].nodes.find((n) => n.id === 'pipe');
        return data.label === 'fmriprep' && !data.isPipeline && data.parameters.skull_strip_t1w === 'skip';
    });
    assert.deepEqual((await stored()).nodes.find((n) => n.id === 'pipe').data.parameters, {
        cifti_output: '91k',
        skull_strip_t1w: 'skip',
    });
    console.log(
        'PASS exported ZIP matches preview, custom workflow step edits, a stored fMRIPrep pipeline node as a tool',
    );
    assert.deepEqual(errors, []);
    console.log(
        'PASS sidebar <-> tab, invalid expression on blur, auto-apply, workspace persistence, typed list in job preview',
    );
} catch (e) {
    console.error(
        (await page.locator('.ide-sidebar').allTextContents()).join('').slice(0, 600),
        await page.locator('.pe-editor').allTextContents(),
    );
    throw e;
} finally {
    await browser.close();
}
