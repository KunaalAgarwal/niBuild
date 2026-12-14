#!/usr/bin/env node
/**
 * Ask Docker Hub which build (digest) each image tag stands for, and write the
 * answers to public/image-digests.json. niBuild uses that table when it
 * exports a workflow: an image is then named by its build (image@sha256:…),
 * not by a tag that its publisher can move (see src/utils/imageDigests.js).
 *
 * Usage, from the repository root:
 *
 *   node scripts/fetchImageDigests.mjs              write the table (`npm run build` runs this first)
 *   node scripts/fetchImageDigests.mjs --list-tags  print the newest tags of each library image, as a
 *                                                   DOCKER_TAGS block for src/utils/toolAnnotations.js
 *
 * Looked up is every tag the app can export: the tags in DOCKER_TAGS for the
 * library images in DOCKER_IMAGES, and the tag that each tool file under
 * public/cwl/ names itself.
 *
 * A tag that cannot be looked up makes the script exit with status 1, and with
 * it `npm run build`, so that a build which cannot name its images is not
 * deployed. No table is written then. To build anyway, for work without a
 * connection, set NIBUILD_ALLOW_UNPINNED=1: the table is written with what
 * could be looked up, and the app exports the rest by tag, with a warning.
 */

import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import YAML from 'js-yaml';

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
export const OUTPUT = join(projectRoot, 'public', 'image-digests.json');

const HUB = 'https://hub.docker.com';
/** The most tags Docker Hub lists on one page. */
const PAGE_SIZE = 100;
/** How many pages are read while tags are missing. A tag still not seen then is asked for by name. */
const MAX_PAGES = 5;
/** How many tags of an image --list-tags prints. */
const LISTED_TAGS = 15;

const DIGEST = /^sha256:[0-9a-f]{64}$/;
const TAG = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/;

/* ── What to look up ──────────────────────────────────────────── */

/**
 * The app's own image tables and its reading of a tool file, loaded the way
 * the tests load them: bundled, because the modules use Vite's build-time
 * constants and cannot be imported by Node as they are.
 */
export async function loadAppTables() {
    const { build } = await import('esbuild');
    const bundle = await build({
        stdin: {
            contents: [
                "export { DOCKER_IMAGES, DOCKER_TAGS } from './src/utils/toolAnnotations.js';",
                "export { getLibraryFromDockerImage } from './src/utils/cwlConstants.js';",
                "export { extractDockerImage } from './src/utils/cwlParser.js';",
            ].join('\n'),
            resolveDir: projectRoot,
            loader: 'js',
        },
        bundle: true,
        platform: 'node',
        format: 'esm',
        define: { 'import.meta.env.DEV': 'false', 'import.meta.env.BASE_URL': '"/"' },
        write: false,
        logLevel: 'error',
    });
    const code = Buffer.from(bundle.outputFiles[0].contents).toString('base64');
    return import(`data:text/javascript;base64,${code}`);
}

async function cwlFilesUnder(folder) {
    const files = [];
    for (const entry of await readdir(folder, { withFileTypes: true })) {
        const path = join(folder, entry.name);
        if (entry.isDirectory()) files.push(...(await cwlFilesUnder(path)));
        else if (entry.name.endsWith('.cwl')) files.push(path);
    }
    return files.sort();
}

/**
 * Every image and tag the app can export, as a Map from the image to its tags,
 * both in alphabetical order. `tables` is what `loadAppTables` returns and
 * `cwlFolder` the folder of the tool files.
 */
export async function wantedTags(tables, cwlFolder = join(projectRoot, 'public', 'cwl')) {
    const { DOCKER_IMAGES, DOCKER_TAGS, getLibraryFromDockerImage, extractDockerImage } = tables;
    const wanted = new Map();
    const want = (image, tag) => {
        if (!wanted.has(image)) wanted.set(image, new Set());
        wanted.get(image).add(tag);
    };
    // The tags that the tag picker offers for a library.
    for (const image of Object.values(DOCKER_IMAGES)) {
        for (const tag of DOCKER_TAGS[getLibraryFromDockerImage(image)] || []) want(image, tag);
    }
    // The tag a tool runs with when none is picked: the one its file names.
    for (const file of await cwlFilesUnder(cwlFolder)) {
        const { image, tag } = extractDockerImage(YAML.load(await readFile(file, 'utf8')) || {});
        if (image) want(image, tag || 'latest');
    }
    return new Map(
        [...wanted].sort(([a], [b]) => a.localeCompare(b)).map(([image, tags]) => [image, [...tags].sort()]),
    );
}

/* ── Docker Hub ───────────────────────────────────────────────── */

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The JSON that Docker Hub answers a URL with, or null when it has no such
 * repository or tag (HTTP 404). A busy or failing server is asked again a few
 * times. Throws an Error that says what went wrong otherwise.
 */
export async function getJson(url, { fetch = globalThis.fetch, attempts = 4, wait = sleep } = {}) {
    for (let attempt = 1; ; attempt++) {
        let response;
        try {
            response = await fetch(url, {
                headers: { Accept: 'application/json' },
                redirect: 'follow',
                signal: AbortSignal.timeout(30000),
            });
        } catch (error) {
            if (attempt >= attempts) throw new Error(`no answer (${error.cause?.code || error.message})`);
            await wait(attempt * 2000);
            continue;
        }
        if (response.status === 404) return null;
        if (response.status === 429 || response.status >= 500) {
            if (attempt >= attempts) throw new Error(`HTTP ${response.status}`);
            const retryAfter = Number(response.headers.get('retry-after'));
            await wait(Math.min(60000, retryAfter > 0 ? retryAfter * 1000 : attempt * 5000));
            continue;
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        try {
            return await response.json();
        } catch {
            throw new Error('the answer is not JSON');
        }
    }
}

/**
 * The Docker Hub repository of an image ("alpine" is "library/alpine"), or
 * null for an image of another registry: "quay.io/…", "host:5000/…".
 */
export function repositoryOf(image) {
    const parts = image.split('/');
    if (['docker.io', 'index.docker.io', 'registry-1.docker.io'].includes(parts[0])) parts.shift();
    else if (parts.length > 1 && (/[.:]/.test(parts[0]) || parts[0] === 'localhost')) return null;
    if (parts.length === 1) return `library/${parts[0]}`;
    return parts.length === 2 && parts.every(Boolean) ? parts.join('/') : null;
}

/**
 * The digest that names what a tag points to, from Docker Hub's entry for the
 * tag, or null when the entry gives no single one.
 *
 * An entry carries the digest of the tag itself for images pushed in the last
 * years: of the one image, or of the list that holds one image per processor
 * type. Older entries only carry the digests of their images. With exactly one
 * image that digest is the tag's; with several there is no digest that names
 * them all.
 */
export function digestOf(entry) {
    if (typeof entry?.digest === 'string' && DIGEST.test(entry.digest)) return entry.digest;
    const images = (Array.isArray(entry?.images) ? entry.images : []).filter(
        (image) => typeof image?.digest === 'string' && DIGEST.test(image.digest),
    );
    return images.length === 1 ? images[0].digest : null;
}

/** Of the tags that name the same build as `latest`, the one that says most: "6.0.7.22" before "6" or "stable". */
function mostSpecific(names) {
    const rank = (name) => [/\d/.test(name) ? 0 : 1, -name.length, name];
    return (
        names.sort((a, b) => {
            const [x, y] = [rank(a), rank(b)];
            return x[0] - y[0] || x[1] - y[1] || x[2].localeCompare(y[2]);
        })[0] ?? null
    );
}

/** The next page of a tag list, when the answer names one on Docker Hub itself. */
function nextPage(body) {
    if (typeof body?.next !== 'string') return null;
    try {
        return new URL(body.next).origin === HUB ? body.next : null;
    } catch {
        return null;
    }
}

/**
 * Look up the tags of one image. Returns
 *   { entries: { <tag>: { digest, sameAs? } }, failures: [{ image, tag, reason }] }
 * `ask(url)` answers like `getJson`.
 */
export async function resolveImage(image, tags, ask) {
    const failAll = (reason) => ({ entries: {}, failures: tags.map((tag) => ({ image, tag, reason })) });
    const repository = repositoryOf(image);
    if (!repository) return failAll('not an image on Docker Hub, the only registry that is looked up');

    const seen = new Map(); // tag name → Docker Hub's entry for it
    try {
        let url = `${HUB}/v2/repositories/${repository}/tags?page_size=${PAGE_SIZE}&ordering=last_updated`;
        for (let page = 1; url && page <= MAX_PAGES && tags.some((tag) => !seen.has(tag)); page++) {
            const body = await ask(url);
            if (body === null) return failAll('Docker Hub has no such repository (HTTP 404)');
            for (const entry of Array.isArray(body.results) ? body.results : []) {
                if (typeof entry?.name === 'string' && !seen.has(entry.name)) seen.set(entry.name, entry);
            }
            url = nextPage(body);
        }
    } catch (error) {
        return failAll(`the tag list could not be read: ${error.message}`);
    }

    const entries = {};
    const failures = [];
    for (const tag of tags) {
        let entry = seen.get(tag);
        if (!entry) {
            // Not among the newest tags: ask for it by name.
            try {
                entry = await ask(`${HUB}/v2/repositories/${repository}/tags/${encodeURIComponent(tag)}`);
            } catch (error) {
                failures.push({ image, tag, reason: `the tag could not be read: ${error.message}` });
                continue;
            }
            if (!entry) {
                failures.push({ image, tag, reason: 'Docker Hub has no such tag (HTTP 404)' });
                continue;
            }
        }
        const digest = digestOf(entry);
        if (!digest) {
            failures.push({ image, tag, reason: 'Docker Hub lists no single digest for this tag' });
            continue;
        }
        entries[tag] = { digest };
        if (tag === 'latest') {
            const twins = [...seen.values()]
                .filter((other) => other.name !== tag && TAG.test(other.name) && digestOf(other) === digest)
                .map((other) => other.name);
            const sameAs = mostSpecific(twins);
            if (sameAs) entries[tag].sameAs = sameAs;
        }
    }
    return { entries, failures };
}

/**
 * Look up everything in `wanted` (see `wantedTags`), one image after the other.
 * Returns { table, failures }: the table as src/utils/imageDigests.js reads it,
 * and what could not be looked up.
 */
export async function buildTable(wanted, { ask = getJson, log = () => {}, now = new Date() } = {}) {
    const table = { generated: now.toISOString(), source: HUB, images: {} };
    const failures = [];
    for (const [image, tags] of wanted) {
        const result = await resolveImage(image, tags, ask);
        const found = Object.keys(result.entries).length;
        if (found > 0) table.images[image] = result.entries;
        failures.push(...result.failures);
        log(`${image}: ${found} of ${tags.length} tags${result.failures.length > 0 ? '  <-- incomplete' : ''}`);
    }
    return { table, failures };
}

/* ── The tag list for the tag picker ──────────────────────────── */

/**
 * Print the newest tags of each library image as a DOCKER_TAGS block. The
 * block in src/utils/toolAnnotations.js is kept by hand: paste what is wanted.
 */
async function listTags(tables, ask) {
    const { DOCKER_IMAGES, getLibraryFromDockerImage } = tables;
    console.log('// Newest tags on Docker Hub, read ' + new Date().toISOString());
    console.log('export const DOCKER_TAGS = {');
    let failed = 0;
    for (const image of Object.values(DOCKER_IMAGES)) {
        const library = getLibraryFromDockerImage(image) || image;
        try {
            const url = `${HUB}/v2/repositories/${repositoryOf(image)}/tags?page_size=${PAGE_SIZE}&ordering=last_updated`;
            const body = await ask(url);
            if (!body) throw new Error('Docker Hub has no such repository (HTTP 404)');
            // Tags that only name a commit say nothing to a person choosing a release.
            const names = (Array.isArray(body.results) ? body.results : [])
                .map((entry) => entry.name)
                .filter((name) => typeof name === 'string' && !/^[a-f0-9]{7,}$/.test(name) && !name.includes('sha-'));
            // "latest" first where the repository has one. Some have none
            // (freesurfer/freesurfer, cookpa/amico-noddi): a made-up "latest"
            // there would name an image that cannot be downloaded.
            const tags = names.includes('latest') ? ['latest', ...names.filter((name) => name !== 'latest')] : names;
            console.log(`    // ${image} - https://hub.docker.com/r/${image}/tags`);
            console.log(`    ${JSON.stringify(library)}: ${JSON.stringify(tags.slice(0, LISTED_TAGS))},`);
        } catch (error) {
            failed++;
            console.log(`    // ${image}: FAILED, ${error.message}`);
        }
    }
    console.log('};');
    return failed > 0 ? 1 : 0;
}

/* ── Main ─────────────────────────────────────────────────────── */

/**
 * Run the script: returns its exit status. What a test replaces: `wanted` (the
 * tags to look up, see `wantedTags`), `ask` (answers a URL like `getJson`),
 * `output` (the file to write), `env` (the environment) and `print` (where
 * the report goes).
 */
export async function main(args, { wanted, ask = getJson, output = OUTPUT, env = process.env, print = console } = {}) {
    if (args.includes('--list-tags')) return listTags(await loadAppTables(), ask);

    wanted ??= await wantedTags(await loadAppTables());
    const count = [...wanted.values()].reduce((sum, tags) => sum + tags.length, 0);
    print.log(`Looking up ${count} tags of ${wanted.size} images on Docker Hub ...`);
    const { table, failures } = await buildTable(wanted, { ask, log: (line) => print.log(`  ${line}`) });

    // Set to anything but an empty value, 0, false or no.
    const allowed = !['', '0', 'false', 'no'].includes(String(env.NIBUILD_ALLOW_UNPINNED ?? '').toLowerCase());
    if (failures.length > 0) {
        print.error(`\n${failures.length} of ${count} tags could not be looked up:`);
        for (const { image, tag, reason } of failures) print.error(`  ${image}:${tag}  ${reason}`);
        if (!allowed) {
            print.error(
                [
                    '',
                    'No table was written and the build stops here: without a digest the app would',
                    'export these images by tag, which names whatever build the tag points to on the',
                    'day it is downloaded. A tag that no longer exists has to leave DOCKER_TAGS in',
                    'src/utils/toolAnnotations.js, or the tool file that names it.',
                    'To build anyway, set NIBUILD_ALLOW_UNPINNED=1. The app then exports those',
                    'images by tag and says so.',
                ].join('\n'),
            );
            return 1;
        }
        print.error('\nNIBUILD_ALLOW_UNPINNED is set: the app exports these by tag, with a warning.');
    }

    await mkdir(dirname(output), { recursive: true });
    const partial = `${output}.tmp`;
    await writeFile(partial, JSON.stringify(table, null, 2) + '\n');
    await rename(partial, output);
    print.log(`\nWrote ${count - failures.length} digests to ${output}`);
    return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    process.exit(await main(process.argv.slice(2)));
}
