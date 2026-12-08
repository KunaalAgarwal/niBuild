import assert from 'node:assert/strict';
import YAML from 'js-yaml';
import { setup, closeTestBrowser } from './browser.mjs';
import { mixed } from './nodeFixture.mjs';

const fixture = structuredClone(mixed);
const wrapper = fixture.nodes.find((n) => n.id === 'custom').data;
wrapper.internalNodes.push({ ...wrapper.internalNodes[0], id: 'second' });
wrapper.internalEdges = [
    {
        id: 'inside',
        source: 'math',
        target: 'second',
        data: { mappings: [{ sourceOutput: 'output_image', targetInput: 'input' }] },
    },
];
fixture.edges.find((e) => e.source === 'custom').data.mappings[0].sourceOutput = 'second/output_image';
try {
    const { p } = await setup(fixture, { viewport: { width: 2440, height: 1040 } });
    const node = (id) => p.locator(`.react-flow__node[data-id="${id}"]`);
    const row = (name) => p.locator(`[data-port-row][data-name="${name}"]`);
    const step = (id) => p.locator(`[data-step-row][data-name="${id}"]`);
    const search = p.getByRole('combobox');
    const open = async (id, side) => {
        await node(id).hover();
        await p.locator(`.radial-add[data-rnode="${id}"][data-side="${side}"]`).click();
    };
    const changes = (n) => p.waitForFunction((n) => document.querySelectorAll('.radial-strand').length === n, n);
    await changes(5);
    await open('custom', 'inputs');
    assert.equal(await step('math').locator('strong').innerText(), 'fslmaths (1)');
    await search.fill('(2)');
    await search.press('Enter');
    assert.match(await row('second/input').innerText(), /Wired inside from fslmaths \(1\)/);
    await row('second/input').click();
    assert.equal(await p.locator('.radial-preview').count(), 0);
    await p.getByRole('button', { name: 'Back' }).click();
    await step('second').click();
    await search.fill('mas');
    await row('second/mas').click();
    await p.locator('[data-port-dot][data-rnode="bet"][data-name="brain_mask"]').click();
    await changes(6);

    // Start at the external input and choose the already-consumed internal output.
    await open('flirt', 'inputs');
    await search.fill('in_weight');
    await row('in_weight').click();
    await open('custom', 'outputs');
    await step('math').click();
    await row('math/output_image').click();
    await changes(7);
    await p.keyboard.press('Control+z');
    await changes(6);
    await p.keyboard.press('Control+Shift+z');
    await changes(7);
    await p.waitForFunction(() =>
        JSON.parse(localStorage.workspaces)[0].edges.some((e) =>
            e.data.mappings.some((m) => m.targetInput === 'in_weight'),
        ),
    );
    await p.reload();
    await changes(7);
    await p.waitForFunction(() => document.querySelector('.cwl-code')?.textContent.includes('mas: bet/brain_mask'));
    const { steps } = YAML.load(await p.locator('.cwl-code').first().innerText());
    const [secondId, secondStep] = Object.entries(steps).find(([, s]) => s.in.mas === 'bet/brain_mask');
    assert.match(secondStep.in.input, /\/output_image$/);
    assert.equal(steps.flirt.in.in_weight, secondStep.in.input);
    assert.equal(steps.flirt.in.input, secondId + '/output_image');
    // A held drag can descend into a step and complete on a hidden row.
    const source = p.locator('[data-port-dot][data-rnode="bet"][data-name="brain_mask"]');
    await source.hover();
    await p.mouse.down();
    const box = await node('custom').boundingBox();
    await p.mouse.move(box.x + 12, box.y + box.height / 2);
    await p.keyboard.press('t');
    await step('second').hover();
    await search.fill('sub_file');
    await row('second/sub_file').hover();
    await p.mouse.up();
    await changes(8);
    console.log(
        'Passed duplicate step names, internal occupancy, intermediate fan-out, held drag, undo, redo, reload and exported CWL.',
    );
} finally {
    await closeTestBrowser();
}
