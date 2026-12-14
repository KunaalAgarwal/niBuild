// Checks of scripts/fetchImageDigests.mjs, the build step that asks Docker Hub
// which build each image tag names. Docker Hub is replaced by answers written
// here, in the shapes it gives (read from its API on 2026-12-13): nothing is
// sent anywhere, and public/image-digests.json is not touched.
// Run through test_settings.mjs, from the repository root.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import YAML from 'js-yaml';

import {
    buildTable,
    digestOf,
    getJson,
    loadAppTables,
    main,
    repositoryOf,
    resolveImage,
    wantedTags,
} from '../../scripts/fetchImageDigests.mjs';
import { readImageDigests } from '../../src/utils/imageDigests.js';

const sha = (pair) => `sha256:${pair.repeat(32)}`;
const HUB = 'https://hub.docker.com';
const listUrl = (repository) => `${HUB}/v2/repositories/${repository}/tags?page_size=100&ordering=last_updated`;
const tagUrl = (repository, tag) => `${HUB}/v2/repositories/${repository}/tags/${tag}`;

/** A stand-in for Docker Hub: answers a URL from `pages`, null (HTTP 404) for any other. Records what was asked. */
function hub(pages) {
    const asked = [];
    const ask = async (url) => {
        asked.push(url);
        const answer = Object.hasOwn(pages, url) ? pages[url] : null;
        if (answer instanceof Error) throw answer;
        return answer;
    };
    return { ask, asked };
}

/* ── Reading one answer ───────────────────────────────────────── */

test('an image name is a Docker Hub repository, or an image of another registry', () => {
    for (const [image, repository] of [
        ['brainlife/fsl', 'brainlife/fsl'],
        ['alpine', 'library/alpine'],
        ['docker.io/node', 'library/node'],
        ['docker.io/nipreps/fmriprep', 'nipreps/fmriprep'],
        ['index.docker.io/library/alpine', 'library/alpine'],
        ['quay.io/biocontainers/fsl', null],
        ['localhost/fsl', null],
        ['registry.example:5000/fsl', null],
        ['a/b/c', null],
        ['brainlife/', null],
    ]) {
        assert.equal(repositoryOf(image), repository, image);
    }
});

test('the digest of a tag is its own, or that of its only image', () => {
    // An entry of the last years: the digest of the tag itself, whatever its images are.
    assert.equal(
        digestOf({ name: 'latest', digest: sha('aa'), images: [{ digest: sha('bb') }, { digest: sha('cc') }] }),
        sha('aa'),
    );
    // An older entry: only its images carry digests.
    assert.equal(digestOf({ name: '6.0.4', images: [{ architecture: 'amd64', digest: sha('bb') }] }), sha('bb'));
    // Several images and no digest of the tag: none names them all.
    assert.equal(digestOf({ name: 'old', images: [{ digest: sha('bb') }, { digest: sha('cc') }] }), null);
    // An image entry without a digest of its own does not count.
    assert.equal(digestOf({ name: 'old', images: [{ digest: sha('bb') }, { architecture: 'unknown' }] }), sha('bb'));
    for (const entry of [
        null,
        {},
        { digest: 'latest' },
        { digest: 'sha256:abc' },
        { digest: sha('AA') },
        { digest: 7, images: 'x' },
        { images: [] },
        { images: [{ digest: 'brainlife/fsl:latest' }] },
    ]) {
        assert.equal(digestOf(entry), null, JSON.stringify(entry));
    }
});

test('a request is repeated while Docker Hub is busy, and a missing page is not an error', async () => {
    const response = (status, body, headers = {}) => new Response(body, { status, headers });
    const scripted = (answers) => {
        const waits = [];
        const calls = [];
        const fetch = async (url, options) => {
            calls.push({ url, accept: options.headers.Accept });
            const next = answers.shift();
            if (next instanceof Error) throw next;
            return next;
        };
        return { options: { fetch, wait: async (ms) => waits.push(ms) }, waits, calls };
    };

    const found = scripted([response(200, '{"count": 1}')]);
    assert.deepEqual(await getJson('https://hub.test/x', found.options), { count: 1 });
    assert.deepEqual(found.calls, [{ url: 'https://hub.test/x', accept: 'application/json' }]);

    assert.equal(await getJson('https://hub.test/x', scripted([response(404, 'no')]).options), null);

    // Too many requests: it waits as long as the answer asks, then asks again.
    const busy = scripted([response(429, '', { 'retry-after': '3' }), response(503, ''), response(200, '[1]')]);
    assert.deepEqual(await getJson('https://hub.test/x', busy.options), [1]);
    assert.deepEqual(busy.waits, [3000, 10000]);

    const down = scripted([response(500, ''), response(500, ''), response(500, ''), response(500, '')]);
    await assert.rejects(getJson('https://hub.test/x', down.options), /^Error: HTTP 500$/);
    assert.equal(down.calls.length, 4);

    const offline = new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } });
    const unreachable = scripted([offline, offline, offline, offline]);
    await assert.rejects(getJson('https://hub.test/x', unreachable.options), /^Error: no answer \(ENOTFOUND\)$/);
    const recovered = scripted([offline, response(200, '{}')]);
    assert.deepEqual(await getJson('https://hub.test/x', recovered.options), {});

    await assert.rejects(getJson('https://hub.test/x', scripted([response(403, '')]).options), /^Error: HTTP 403$/);
    await assert.rejects(
        getJson('https://hub.test/x', scripted([response(200, '<html>')]).options),
        /^Error: the answer is not JSON$/,
    );
});

/* ── The tags of one image ────────────────────────────────────── */

const FSL_PAGE = {
    count: 5,
    next: null,
    results: [
        { name: 'latest', digest: sha('aa'), images: [{ digest: sha('a1') }] },
        { name: '6.0.7.22', digest: sha('aa'), images: [{ digest: sha('a1') }] },
        { name: '6', digest: sha('aa') },
        { name: 'stable', digest: sha('aa') },
        { name: '6.0.4', images: [{ architecture: 'amd64', digest: sha('bb') }] },
        { name: 'both', images: [{ digest: sha('cc') }, { digest: sha('dd') }] },
        { name: 'bad name!', digest: sha('aa') },
        { digest: sha('aa') },
    ],
};

test('the tags of an image are read from its tag list, and "latest" is given the release it names', async () => {
    const { ask, asked } = hub({ [listUrl('brainlife/fsl')]: FSL_PAGE });
    const result = await resolveImage('brainlife/fsl', ['6.0.4', 'latest'], ask);
    assert.deepEqual(result, {
        // Of the tags of the same build, the one that says most: not "6", "stable" or a name that is no tag.
        entries: { '6.0.4': { digest: sha('bb') }, latest: { digest: sha('aa'), sameAs: '6.0.7.22' } },
        failures: [],
    });
    assert.deepEqual(asked, [listUrl('brainlife/fsl')], 'one request for the whole image');

    // "latest" with no other tag of its build has no release to show.
    const alone = hub({ [listUrl('library/alpine')]: { results: [{ name: 'latest', digest: sha('ee') }] } });
    assert.deepEqual((await resolveImage('alpine', ['latest'], alone.ask)).entries, { latest: { digest: sha('ee') } });
});

test('a tag that the list does not show is asked for by name, and what cannot be pinned is a failure', async () => {
    const { ask, asked } = hub({
        [listUrl('brainlife/fsl')]: FSL_PAGE,
        [tagUrl('brainlife/fsl', '5.0.9')]: { name: '5.0.9', images: [{ digest: sha('99') }] },
    });
    const result = await resolveImage('brainlife/fsl', ['5.0.9', 'both', 'gone', 'latest'], ask);
    assert.deepEqual(result.entries, {
        '5.0.9': { digest: sha('99') },
        latest: { digest: sha('aa'), sameAs: '6.0.7.22' },
    });
    assert.deepEqual(result.failures, [
        { image: 'brainlife/fsl', tag: 'both', reason: 'Docker Hub lists no single digest for this tag' },
        { image: 'brainlife/fsl', tag: 'gone', reason: 'Docker Hub has no such tag (HTTP 404)' },
    ]);
    assert.deepEqual(asked, [
        listUrl('brainlife/fsl'),
        tagUrl('brainlife/fsl', '5.0.9'),
        tagUrl('brainlife/fsl', 'gone'),
    ]);

    // The list could not be read: every tag of the image is a failure, with the reason.
    const broken = hub({ [listUrl('brainlife/fsl')]: new Error('HTTP 500') });
    assert.deepEqual((await resolveImage('brainlife/fsl', ['latest', '6.0.4'], broken.ask)).failures, [
        { image: 'brainlife/fsl', tag: 'latest', reason: 'the tag list could not be read: HTTP 500' },
        { image: 'brainlife/fsl', tag: '6.0.4', reason: 'the tag list could not be read: HTTP 500' },
    ]);
    // One tag could not be read: the others are still pinned.
    const partly = hub({
        [listUrl('brainlife/fsl')]: FSL_PAGE,
        [tagUrl('brainlife/fsl', '5.0.9')]: new Error('HTTP 502'),
    });
    assert.deepEqual(await resolveImage('brainlife/fsl', ['5.0.9', '6.0.4'], partly.ask), {
        entries: { '6.0.4': { digest: sha('bb') } },
        failures: [{ image: 'brainlife/fsl', tag: '5.0.9', reason: 'the tag could not be read: HTTP 502' }],
    });

    const none = hub({});
    assert.deepEqual((await resolveImage('nibuild/nothing', ['latest'], none.ask)).failures, [
        { image: 'nibuild/nothing', tag: 'latest', reason: 'Docker Hub has no such repository (HTTP 404)' },
    ]);
    const elsewhere = hub({});
    assert.deepEqual((await resolveImage('quay.io/a/b', ['1.0'], elsewhere.ask)).failures, [
        { image: 'quay.io/a/b', tag: '1.0', reason: 'not an image on Docker Hub, the only registry that is looked up' },
    ]);
    assert.deepEqual(elsewhere.asked, [], 'nothing is asked about an image of another registry');
});

test('the tag list is read page by page while a tag is missing, and only from Docker Hub itself', async () => {
    const second = `${HUB}/v2/repositories/nipreps/fmriprep/tags?page=2&page_size=100&ordering=last_updated`;
    const third = `${HUB}/v2/repositories/nipreps/fmriprep/tags?page=3&page_size=100&ordering=last_updated`;
    const pages = {
        [listUrl('nipreps/fmriprep')]: { next: second, results: [{ name: '25.2.8', digest: sha('11') }] },
        [second]: { next: third, results: [{ name: '24.1.1', digest: sha('22') }] },
        [third]: { next: null, results: [{ name: '20.2.0', digest: sha('33') }] },
    };
    // Everything wanted is on the first page: the second is not asked for.
    const first = hub(pages);
    await resolveImage('nipreps/fmriprep', ['25.2.8'], first.ask);
    assert.deepEqual(first.asked, [listUrl('nipreps/fmriprep')]);
    // A tag on the second page: reading stops there.
    const further = hub(pages);
    const result = await resolveImage('nipreps/fmriprep', ['24.1.1', '25.2.8'], further.ask);
    assert.deepEqual(result, {
        entries: { '24.1.1': { digest: sha('22') }, '25.2.8': { digest: sha('11') } },
        failures: [],
    });
    assert.deepEqual(further.asked, [listUrl('nipreps/fmriprep'), second]);

    // A "next" that leads to another site is not followed: the tag is asked for by name instead.
    const led = hub({
        [listUrl('nipreps/fmriprep')]: { next: 'https://elsewhere.test/v2/tags?page=2', results: [] },
        'https://elsewhere.test/v2/tags?page=2': { results: [{ name: '25.2.8', digest: sha('ff') }] },
        [tagUrl('nipreps/fmriprep', '25.2.8')]: { name: '25.2.8', digest: sha('11') },
    });
    assert.deepEqual((await resolveImage('nipreps/fmriprep', ['25.2.8'], led.ask)).entries, {
        '25.2.8': { digest: sha('11') },
    });
    assert.deepEqual(led.asked, [listUrl('nipreps/fmriprep'), tagUrl('nipreps/fmriprep', '25.2.8')]);

    // An endless list is given up on after five pages.
    const endless = hub({});
    let page = 0;
    const loop = async (url) => {
        endless.asked.push(url);
        if (url.includes('/tags/')) return null;
        page++;
        return {
            next: `${HUB}/v2/repositories/a/b/tags?page=${page + 1}`,
            results: [{ name: `t${page}`, digest: sha('44') }],
        };
    };
    const lost = await resolveImage('a/b', ['never'], loop);
    assert.equal(endless.asked.length, 6, 'five pages, then the tag by name');
    assert.deepEqual(lost.failures, [{ image: 'a/b', tag: 'never', reason: 'Docker Hub has no such tag (HTTP 404)' }]);
});

/* ── The table, and the build step ────────────────────────────── */

const WANTED = new Map([
    ['brainlife/fsl', ['6.0.4', 'latest']],
    ['freesurfer/freesurfer', ['7.4.1']],
]);
const COMPLETE = {
    [listUrl('brainlife/fsl')]: FSL_PAGE,
    [listUrl('freesurfer/freesurfer')]: { results: [{ name: '7.4.1', digest: sha('77') }] },
};

test('the table that is written is the one the app reads', async () => {
    const lines = [];
    const { table, failures } = await buildTable(WANTED, {
        ask: hub(COMPLETE).ask,
        log: (line) => lines.push(line),
        now: new Date('2026-12-13T21:04:11.000Z'),
    });
    assert.deepEqual(failures, []);
    assert.deepEqual(table, {
        generated: '2026-12-13T21:04:11.000Z',
        source: HUB,
        images: {
            'brainlife/fsl': { '6.0.4': { digest: sha('bb') }, latest: { digest: sha('aa'), sameAs: '6.0.7.22' } },
            'freesurfer/freesurfer': { '7.4.1': { digest: sha('77') } },
        },
    });
    assert.deepEqual(lines, ['brainlife/fsl: 2 of 2 tags', 'freesurfer/freesurfer: 1 of 1 tags']);
    // Nothing is lost or changed on the way into the app.
    const read = readImageDigests(JSON.parse(JSON.stringify(table)));
    assert.deepEqual(read, { generated: table.generated, images: table.images });
});

test('a tag that cannot be looked up stops the build, unless an unpinned build is allowed', async (t) => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'nibuild-digests-'));
    t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
    const run = async (pages, env, output) => {
        const report = { out: [], err: [] };
        const print = { log: (line) => report.out.push(line), error: (line) => report.err.push(line) };
        const status = await main([], { wanted: WANTED, ask: hub(pages).ask, output, env, print });
        return { status, out: report.out.join('\n'), err: report.err.join('\n') };
    };

    // Everything is found: the table is written, and the status says the build may go on.
    const complete = path.join(folder, 'complete', 'image-digests.json');
    const ok = await run(COMPLETE, {}, complete);
    assert.equal(ok.status, 0);
    assert.match(ok.out, /^Looking up 3 tags of 2 images on Docker Hub \.\.\./);
    assert.match(ok.out, /Wrote 3 digests to /);
    assert.equal(ok.err, '');
    const written = JSON.parse(fs.readFileSync(complete, 'utf8'));
    assert.deepEqual(Object.keys(written.images), ['brainlife/fsl', 'freesurfer/freesurfer']);
    assert.deepEqual(fs.readdirSync(path.dirname(complete)), ['image-digests.json'], 'no partial file is left');

    // One repository is gone: status 1, the reason on the error stream, and no file.
    const incomplete = { [listUrl('brainlife/fsl')]: FSL_PAGE };
    const blocked = path.join(folder, 'blocked.json');
    const stopped = await run(incomplete, {}, blocked);
    assert.equal(stopped.status, 1);
    assert.match(
        stopped.err,
        /1 of 3 tags could not be looked up:\n {2}freesurfer\/freesurfer:7\.4\.1 {2}Docker Hub has no such repository/,
    );
    assert.match(stopped.err, /No table was written and the build stops here/);
    assert.match(stopped.err, /NIBUILD_ALLOW_UNPINNED=1/);
    assert.equal(fs.existsSync(blocked), false);
    // A table from an earlier build is left as it was.
    fs.writeFileSync(blocked, '{"kept": true}\n');
    assert.equal((await run(incomplete, { NIBUILD_ALLOW_UNPINNED: '0' }, blocked)).status, 1);
    assert.equal(fs.readFileSync(blocked, 'utf8'), '{"kept": true}\n');

    // Allowed: the table is written with what was found, and the report still names what is missing.
    const allowed = await run(incomplete, { NIBUILD_ALLOW_UNPINNED: '1' }, blocked);
    assert.equal(allowed.status, 0);
    assert.match(allowed.err, /freesurfer\/freesurfer:7\.4\.1/);
    assert.match(allowed.err, /NIBUILD_ALLOW_UNPINNED is set/);
    assert.match(allowed.out, /Wrote 2 digests to /);
    const partial = readImageDigests(JSON.parse(fs.readFileSync(blocked, 'utf8')));
    assert.deepEqual(Object.keys(partial.images), ['brainlife/fsl']);
    assert.notEqual(partial.generated, null);

    // No connection at all, and allowed: an empty table with a date, which the app reads as "nothing pinned".
    const offline = Object.fromEntries(
        [...WANTED.keys()].map((image) => [listUrl(image), new Error('no answer (ENOTFOUND)')]),
    );
    const nothing = path.join(folder, 'nothing.json');
    assert.equal((await run(offline, { NIBUILD_ALLOW_UNPINNED: 'yes' }, nothing)).status, 0);
    assert.deepEqual(readImageDigests(JSON.parse(fs.readFileSync(nothing, 'utf8'))).images, {});
});

/* ── What is looked up ────────────────────────────────────────── */

test('every image and tag that the app can export is looked up', async () => {
    const tables = await loadAppTables();
    const wanted = await wantedTags(tables);
    assert.ok(wanted.size > 0);
    for (const [image, tags] of wanted) {
        assert.ok(tags.length > 0, image);
        assert.deepEqual(tags, [...new Set(tags)].sort(), `${image}: each tag once, in order`);
    }
    // The tags that the tag picker offers for each library image.
    for (const image of Object.values(tables.DOCKER_IMAGES)) {
        const offered = tables.DOCKER_TAGS[tables.getLibraryFromDockerImage(image)] || [];
        for (const tag of offered)
            assert.ok(wanted.get(image)?.includes(tag), `${image}:${tag} is offered and not looked up`);
    }
    // The image that each tool file names itself, read here without the app's own reader.
    const files = fs
        .readdirSync(path.join('public', 'cwl'), { recursive: true })
        .filter((name) => name.endsWith('.cwl'));
    assert.ok(files.length > 100, 'the tool files were found');
    let named = 0;
    for (const name of files) {
        const doc = YAML.load(fs.readFileSync(path.join('public', 'cwl', name), 'utf8')) || {};
        const requirements = [doc.hints, doc.requirements].flatMap((block) =>
            Array.isArray(block)
                ? block.filter((item) => item?.class === 'DockerRequirement')
                : block?.DockerRequirement
                  ? [block.DockerRequirement]
                  : [],
        );
        for (const { dockerPull } of requirements) {
            if (typeof dockerPull !== 'string') continue;
            named++;
            const colon = dockerPull.lastIndexOf(':');
            const [image, tag] =
                colon > dockerPull.lastIndexOf('/')
                    ? [dockerPull.slice(0, colon), dockerPull.slice(colon + 1)]
                    : [dockerPull, 'latest'];
            assert.ok(wanted.get(image)?.includes(tag), `${name} names ${dockerPull}, which is not looked up`);
        }
    }
    assert.ok(named > 100, 'the tool files name their images');

    // A folder of tool files of its own: the file's image is added to the library's tags.
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'nibuild-cwl-'));
    try {
        fs.writeFileSync(
            path.join(folder, 'a.cwl'),
            'hints:\n  DockerRequirement:\n    dockerPull: example/tool:1.2\n',
        );
        fs.writeFileSync(
            path.join(folder, 'b.cwl'),
            'hints:\n  DockerRequirement:\n    dockerPull: example/untagged\n',
        );
        fs.writeFileSync(path.join(folder, 'c.cwl'), 'class: CommandLineTool\n');
        const own = await wantedTags(tables, folder);
        assert.deepEqual(own.get('example/tool'), ['1.2']);
        assert.deepEqual(own.get('example/untagged'), ['latest']);
    } finally {
        fs.rmSync(folder, { recursive: true, force: true });
    }
});
