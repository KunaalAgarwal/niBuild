import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { browser, closeTestBrowser } from '../radial_tests/browser.mjs';
import { holdWrites } from './holdWrites.mjs';

// Run the production store on real IndexedDB. Only the page and module HTTP
// responses are fixtures, so the test works without deploying a relay.
const source = await readFile(new URL('../../src/authoring/revisionStore.js', import.meta.url), 'utf8');
const origin = 'https://revision-test.invalid';
const seed = {
    schemaVersion: 1,
    workflow: {
        workflowId: 'sample',
        name: 'Initial',
        kind: 'workflow',
        notes: '',
        revision: 1,
        catalogVersion: 'test',
        builderVersion: 'test',
    },
    graph: { nodes: [], edges: [], outputs: null },
};
async function openPage(context) {
    await context.route(origin + '/**', (route) =>
        route.fulfill(
            route.request().url().endsWith('.js')
                ? { contentType: 'text/javascript', body: source }
                : { contentType: 'text/html', body: '<title>Revisions</title>' },
        ),
    );
    const page = await context.newPage();
    await page.goto(origin);
    await page.evaluate(async () => {
        const { createRevisionStore } = await import('/store.js');
        window.store = createRevisionStore();
        window.rename = (current, operations) => ({
            ...current.workflow,
            graph: current.graph,
            name: operations[0].name,
        });
    });
    return page;
}
const edit = (requestId, baseRevision, name) => ({ requestId, baseRevision, operations: [{ name }] });
const commit = (page, payload) =>
    page.evaluate(async (data) => {
        try {
            return await window.store.commit('sample', data, window.rename);
        } catch (error) {
            return { code: error.code, currentRevision: error.currentRevision };
        }
    }, payload);

try {
    const context = await browser.newContext();
    const first = await openPage(context);
    const second = await openPage(context);
    await first.evaluate((s) => window.store.create(s), seed);
    const ownership = await second.evaluate(async (snapshot) => {
        const other = { ...snapshot, workflow: { ...snapshot.workflow, workflowId: 'created-by-client' } };
        const create = async (s, owner) => {
            try {
                return (await window.store.create(s, { owner })).workflow.revision;
            } catch (error) {
                return error.code;
            }
        };
        return [
            await create(snapshot, 'paired-A'),
            await create(other, 'paired-A'),
            await create(other, 'paired-B'),
            await create(other, 'paired-A'),
        ];
    }, seed);
    assert.deepEqual(ownership, ['WORKFLOW_EXISTS', 1, 'WORKFLOW_EXISTS', 1]);
    const a = edit('request-A', 1, 'Winner A'),
        b = edit('request-B', 1, 'Winner B');
    const results = await Promise.all([commit(first, a), commit(second, b)]);
    const success = results.findIndex((r) => !r.code);
    assert.notEqual(success, -1);
    assert.deepEqual(results[1 - success], { code: 'REVISION_CONFLICT', currentRevision: 2 });
    const winner = [a, b][success];
    assert.equal(results[success].snapshot.workflow.name, winner.operations[0].name);
    assert.equal((await commit(second, edit('third', 2, 'Later edit'))).snapshot.workflow.revision, 3);
    await first.close();
    const reopened = await openPage(context);
    const replay = await commit(reopened, winner);
    assert.equal(replay.replayed, true);
    assert.equal(replay.snapshot.workflow.revision, 2);
    assert.equal(
        (await commit(reopened, { ...winner, operations: [{ name: 'Changed payload' }] })).code,
        'REQUEST_ID_REUSED',
    );
    assert.equal((await reopened.evaluate(() => window.store.get('sample'))).workflow.name, 'Later edit');
    assert.equal((await reopened.evaluate(() => window.store.get('sample', 1))).workflow.name, 'Initial');
    const noOp = await commit(reopened, edit('no-op', 3, 'Later edit'));
    assert.equal(noOp.snapshot.workflow.revision, 3);
    // Abort while the mutation callback runs, after the reads but before IndexedDB commits.
    const aborted = await reopened.evaluate(
        async (payload) => {
            const controller = new AbortController();
            try {
                await window.store.commit(
                    'sample',
                    payload,
                    (snapshot, edits) => {
                        controller.abort();
                        return window.rename(snapshot, edits);
                    },
                    { signal: controller.signal },
                );
                return false;
            } catch {
                return true;
            }
        },
        edit('interrupted', 3, 'Canceled'),
    );
    assert.equal(aborted, true);
    assert.equal((await commit(reopened, edit('interrupted', 3, 'Explicit retry'))).snapshot.workflow.revision, 4);
    await second.evaluate(holdWrites);
    await reopened.evaluate(
        (p) => {
            window.store.commit('sample', p, window.rename).catch(() => {});
        },
        edit('closing', 4, 'Closed tab'),
    );
    await reopened.close();
    await second.evaluate(() => window.releaseRevisionTestLock());
    assert.equal((await second.evaluate(() => window.store.get('sample'))).workflow.revision, 4);
    assert.equal((await commit(second, edit('closing', 4, 'Intentional retry'))).snapshot.workflow.revision, 5);
    const separate = await browser.newContext();
    const outsider = await openPage(separate);
    assert.deepEqual(await outsider.evaluate(() => window.store.list()), []);
    console.log(
        'PASS browser revision CAS, replay after reopen, creation ownership, immutable history, abort and tab-close rollback, no-op, and user isolation',
    );
} finally {
    await closeTestBrowser();
}
