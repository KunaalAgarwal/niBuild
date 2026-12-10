import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setup, node, closeTestBrowser } from '../radial_tests/browser.mjs';

// Metadata only: no imaging downloads needed. Covers the parser's public data shape.
const subjects = {};
const participants = {};
for (let i = 1; i <= 40; i++) {
    const id = `sub-${String(i).padStart(2, '0')}`;
    const image = (datatype, suffix, run) => ({
        suffix,
        entities: { sub: id.slice(4), ...(run ? { task: 'flanker', run } : {}) },
        relativePath: `${id}/${datatype}/${id}${run ? `_task-flanker_run-${run}` : ''}_${suffix}.nii.gz`,
        ...(run ? { eventsPath: `${id}/func/${id}_task-flanker_run-${run}_events.tsv` } : {}),
    });
    subjects[id] = {
        sessions: {
            _nosession: { anat: [image('anat', 'T1w')], func: ['1', '2'].map((r) => image('func', 'bold', r)) },
        },
    };
    participants[id] = { age: 20 + i, group: i === 1 ? 'control' : 'participant' };
}
const bidsStructure = { datasetName: 'Flanker review fixture', bidsVersion: '1.0.0', subjects, participants };
const fixture = {
    id: 'bids-editor-test',
    name: 'BIDS editor checks',
    edges: [],
    nodes: [node('bids', 'BIDS Input', 100, 150, { isDummy: true, isBIDS: true, bidsStructure })],
};
try {
    const { p } = await setup(fixture);
    const errors = [];
    p.on('console', (msg) => {
        if (msg.type() === 'error') console.error(msg.text());
    });
    p.on('pageerror', (e) => errors.push(e.message));
    const editor = p.locator('.bids-data-panel');
    const open = async () => {
        const n = p.locator('.react-flow__node[data-id="bids"]');
        await p.waitForTimeout(500); // Let the canvas fit-view animation settle.
        await p.keyboard.press('Tab');
        await n.focus();
        await n.hover();
        await n.getByRole('button', { name: 'Data', exact: true }).click();
        await editor.waitFor();
    };
    const section = (name) =>
        editor
            .getByRole('navigation')
            .getByRole('button', { name: new RegExp(`^${name}`) })
            .click();
    const saved = () =>
        p.evaluate(() => JSON.parse(localStorage.getItem('workspaces'))[0].nodes[0].data.bidsSelections);
    const save = async () => {
        await editor.getByRole('button', { name: 'Save to workflow', exact: true }).click();
        await editor.waitFor({ state: 'hidden' });
        await p.waitForTimeout(400); // Debounced workspace persistence.
    };
    await open();
    assert.equal(await editor.locator('.bids-image-section').count(), 2);
    assert.match(await editor.innerText(), /40 files/);
    assert.match(await editor.innerText(), /80 files/);
    await section('Subjects');
    await editor.getByRole('searchbox', { name: 'Search subjects' }).fill('control');
    assert.equal(await editor.locator('.bids-subject-row').count(), 1);
    await section('Selected inputs');
    assert.equal(await editor.locator('.bids-file-row').count(), 100);
    await editor.getByRole('button', { name: /Show more/ }).click();
    assert.equal(await editor.locator('.bids-file-row').count(), 120);
    await editor.getByRole('searchbox', { name: 'Search matching files' }).fill('sub-40');
    assert.equal(await editor.locator('.bids-file-row').count(), 3);
    await p.waitForTimeout(400);
    assert.equal(
        await p.locator('.ide-tab-bids-modal [title="Unsaved changes"]').count(),
        0,
        'Searching and changing sections must not dirty the saved selection',
    );
    await save();
    assert.deepEqual(
        (await saved()).selections,
        {
            t1w: { datatype: 'anat', suffix: 'T1w', subjects: 'all', sessions: 'all' },
            bold: { datatype: 'func', suffix: 'bold', subjects: 'all', sessions: 'all', include_events: true },
        },
        'Default saved selection format stays compatible with the workflow generator',
    );

    await open();
    await section('Subjects');
    await editor.getByRole('button', { name: 'Deselect all', exact: true }).click();
    assert.equal(await editor.getByRole('button', { name: 'Save to workflow' }).isDisabled(), true);
    const subject = editor.getByRole('checkbox', { name: 'sub-01', exact: true });
    await subject.focus();
    await p.keyboard.press('Space');
    assert.equal(await subject.isChecked(), true);
    await editor.getByRole('searchbox', { name: 'Search subjects' }).fill('sub-02');
    await editor.getByRole('button', { name: 'Select filtered', exact: true }).click();
    await section('Images');
    await editor.getByLabel('Output 2 run', { exact: true }).selectOption('1');
    await editor.getByLabel('Output 2 task', { exact: true }).selectOption('flanker');
    await editor.getByRole('checkbox', { name: /Include event files/ }).uncheck();
    assert.match(await editor.getByRole('article', { name: 'Output 2', exact: true }).innerText(), /2 files/);
    await editor.getByLabel('Output 2 name', { exact: true }).fill('t1w');
    assert.equal(await editor.getByRole('button', { name: 'Save to workflow' }).isDisabled(), true);
    assert.equal(await editor.getByRole('alert').count(), 2);
    await editor.getByLabel('Output 2 name', { exact: true }).fill('');
    assert.match(await editor.getByRole('alert').innerText(), /Give this output a name/);
    await editor.getByLabel('Output 2 name', { exact: true }).fill('flanker_run_1');
    await editor.getByRole('button', { name: '+ Add output', exact: true }).click();
    assert.equal(await editor.getByLabel('Output 3 name', { exact: true }).inputValue(), 't1w_2');
    await editor.getByRole('button', { name: 'Remove output 3', exact: true }).click();
    await save();
    const edited = await saved();
    assert.deepEqual(edited.selections.flanker_run_1, {
        datatype: 'func',
        suffix: 'bold',
        subjects: ['sub-01', 'sub-02'],
        sessions: 'all',
        task: 'flanker',
        run: '1',
    });
    await open();
    assert.equal(await editor.getByLabel('Output 2 run', { exact: true }).inputValue(), '1');
    assert.equal(await editor.getByRole('checkbox', { name: /Include event files/ }).isChecked(), false);

    // Exercise real panel widths, independent of the surrounding IDE split sizes.
    for (const width of [320, 580, 900]) {
        await editor.evaluate((el, width) => {
            el.style.width = `${width}px`;
        }, width);
        for (const name of ['Subjects', 'Images', 'Selected inputs']) {
            await section(name);
            const overflow = await editor.evaluate((el) =>
                [...el.querySelectorAll('*')]
                    .filter(
                        (child) =>
                            child.clientWidth > 0 &&
                            child.scrollWidth > child.clientWidth + 2 &&
                            getComputedStyle(child).overflowX === 'visible',
                    )
                    .map((child) => child.className),
            );
            assert.deepEqual(overflow, [], `${name} overflows at ${width}px`);
        }
    }
    await editor.evaluate((el) => {
        el.style.width = '';
    });
    await section('Images');
    await editor.getByRole('checkbox', { name: 'Include anat', exact: true }).uncheck();
    assert.equal(await editor.locator('.bids-image-section').count(), 1);
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    await editor.waitFor({ state: 'hidden' });
    assert.deepEqual(await saved(), edited, 'Cancel does not change saved outputs');
    await open();
    assert.equal(await editor.locator('.bids-image-section').count(), 2);
    assert.deepEqual(errors, []);

    // An unloaded node opens its editor first; folder selection happens inside it.
    const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'nibuild-bids-picker-'));
    try {
        await fs.mkdir(path.join(folder, 'sub-01', 'anat'), { recursive: true });
        await fs.writeFile(
            path.join(folder, 'dataset_description.json'),
            JSON.stringify({ Name: 'Picker check', BIDSVersion: '1.9.0' }),
        );
        await fs.writeFile(path.join(folder, 'sub-01', 'anat', 'sub-01_T1w.nii.gz'), '');
        const { p: empty } = await setup({
            ...fixture,
            id: 'empty-bids',
            nodes: [node('empty', 'BIDS Input', 100, 150, { isDummy: true, isBIDS: true })],
        });
        await empty.waitForTimeout(500);
        const emptyNode = empty.locator('.react-flow__node[data-id="empty"]');
        await emptyNode.click();
        await emptyNode.getByRole('button', { name: 'Data', exact: true }).click();
        await empty.getByRole('heading', { name: 'Choose your dataset' }).waitFor();
        const chooser = empty.waitForEvent('filechooser');
        await empty.getByRole('button', { name: 'Choose BIDS folder' }).click();
        await (await chooser).setFiles(folder);
        await empty.getByRole('heading', { name: 'Picker check' }).waitFor();
        assert.equal(await empty.locator('.bids-image-section').count(), 1);
        await empty.locator('.ide-tab').filter({ hasText: fixture.name }).click();
        await emptyNode.click();
        await emptyNode.getByRole('button', { name: 'Data', exact: true }).click();
        await empty.getByRole('heading', { name: 'Picker check' }).waitFor();
        assert.equal(await empty.locator('.ide-tab-bids-modal').count(), 1, 'Data refocuses the same editor tab');
    } finally {
        await fs.rm(folder, { recursive: true, force: true });
    }
    console.log(
        'PASS: BIDS sections, keyboard selection, filters, preview, validation, save/reopen, cancel and responsive layout',
    );
} finally {
    await closeTestBrowser();
}
