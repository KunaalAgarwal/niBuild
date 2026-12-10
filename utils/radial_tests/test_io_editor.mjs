import assert from 'node:assert/strict';
import { setup, node, closeTestBrowser } from './browser.mjs';
const fixture = {
    id: 'io-editor',
    name: 'I/O editor',
    edges: [],
    nodes: [
        node('input', 'Input', 50, 80, { isDummy: true }),
        node('output', 'Output', 300, 80, { isDummy: true, isOutputNode: true }),
        node('bids', 'BIDS Input', 50, 350, { isDummy: true, isBIDS: true }),
        node('template', 'MNI152', 300, 350, { isDummy: true, isStandardTemplate: true, templateId: 'mni152_t1_1mm' }),
    ],
};
try {
    const { p } = await setup(fixture);
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    const editor = p.getByRole('dialog', { name: 'Node details' });
    const open = async (id) => {
        await p.waitForTimeout(400);
        await p.locator(`.react-flow__node[data-id="${id}"] .radial-node-content`).dblclick();
        await editor.waitFor();
    };
    for (const id of ['input', 'output', 'bids', 'template']) {
        await open(id);
        assert.equal(await p.locator('.modal-backdrop').count(), 0);
        await editor.getByLabel('Name', { exact: true }).fill(`${id} renamed`);
        await editor.getByLabel('Notes', { exact: false }).fill('Notes for review');
        await editor.getByRole('button', { name: 'Save', exact: true }).click();
        await editor.waitFor({ state: 'hidden' });
        assert.match(await p.locator(`.react-flow__node[data-id="${id}"]`).innerText(), new RegExp(`${id} renamed`));
        await open(id);
        assert.equal(await editor.getByLabel('Notes', { exact: false }).inputValue(), 'Notes for review');
        await editor.getByLabel('Name', { exact: true }).fill('Discard me');
        await editor.getByLabel('Name', { exact: true }).press('Escape');
        await editor.waitFor({ state: 'hidden' });
        await open(id);
        assert.equal(await editor.getByLabel('Name', { exact: true }).inputValue(), `${id} renamed`);
        const rect = await editor.boundingBox();
        const canvas = await p.locator('.react-flow').boundingBox();
        assert.ok(
            rect.x >= canvas.x &&
                rect.y >= canvas.y &&
                rect.x + rect.width <= canvas.x + canvas.width + 1 &&
                rect.y + rect.height <= canvas.y + canvas.height + 1,
        );
        await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    }
    // Metadata saves retain the existing policy: only structural canvas edits enter history.
    assert.equal(await p.getByTitle('Undo (Ctrl+Z)').isDisabled(), true);
    await open('input');
    await editor.screenshot({ path: '/private/tmp/nibuild-io-panel.png' });
    assert.deepEqual(errors, []);
    console.log('PASS: all I/O types, save/reopen, Escape/cancel, canvas bounds, existing history policy, no backdrop');
} finally {
    await closeTestBrowser();
}
