// What the checks files share: the tools' CWL files made known to the registry,
// a small workspace, a stand-in for the web server that an export fetches its
// files from, and the crate of a canvas as a map from file path to text.
// Paths are from the repository root (test_settings.mjs starts the checks there).
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import YAML from 'js-yaml';

import { TOOL_ANNOTATIONS } from '../../src/utils/toolAnnotations.js';
import { _injectParsedForTest, _parseCWLDocumentForTest } from '../../src/utils/cwlParser.js';
import { invalidateMergeCache } from '../../src/utils/toolRegistry.js';
import { buildWorkflowCrate, prepareEditorCanvas } from '../../src/hooks/generateWorkflow.js';

/** Make the tools' CWL files known to the registry, as the app does when it starts. */
export function loadTools(labels) {
    for (const label of labels) {
        const { cwlPath } = TOOL_ANNOTATIONS[label];
        const doc = YAML.load(fs.readFileSync(path.join('public', cwlPath), 'utf8'));
        _injectParsedForTest(cwlPath, _parseCWLDocumentForTest(doc, cwlPath));
    }
    invalidateMergeCache();
}

export const canvasNode = (id, label, data = {}) => ({
    id,
    type: 'default',
    position: { x: 0, y: 0 },
    data: { label, isDummy: false, parameters: {}, dockerVersion: 'latest', ...data },
});
const innerNode = (id, label, extra = {}) => ({
    id,
    label,
    isDummy: false,
    parameters: {},
    dockerVersion: 'latest',
    position: { x: 0, y: 0 },
    ...extra,
});
const innerEdges = [
    {
        id: 'ie1',
        source: 'i1',
        target: 'i2',
        data: { mappings: [{ sourceOutput: 'brain_extraction', targetInput: 'input' }] },
    },
];

/** The tools of `workspace`. */
export const WORKSPACE_TOOLS = ['bet', 'fast', 'siena', 'recon-all'];

/**
 * bet, recon-all, siena and a custom node "Prep" that runs bet and then fast.
 * `resources` are the cores and memory of bet, reconAll, siena and prepFast (the
 * fast inside Prep); `tags` the image tag picked on bet, reconAll or siena.
 */
export const workspace = ({ resources = {}, tags = {}, execution } = {}) => ({
    name: 'demo',
    execution,
    nodes: [
        canvasNode('n1', 'bet', { resources: resources.bet, ...(tags.bet && { dockerVersion: tags.bet }) }),
        canvasNode('n2', 'recon-all', {
            resources: resources.reconAll,
            ...(tags.reconAll && { dockerVersion: tags.reconAll }),
        }),
        canvasNode('n3', 'siena', { resources: resources.siena, ...(tags.siena && { dockerVersion: tags.siena }) }),
        canvasNode('n4', 'Prep', {
            isCustomWorkflow: true,
            customWorkflowId: 'cn1',
            internalNodes: [innerNode('i1', 'bet'), innerNode('i2', 'fast', { resources: resources.prepFast })],
            internalEdges: innerEdges,
            boundaryNodes: { firstNonDummy: 'bet', lastNonDummy: 'fast' },
        }),
    ],
    edges: [],
});

/** What a development server answers a missing file with: the app's own page. */
export const APP_PAGE = Symbol('the page of the app');

/**
 * Answer the requests of an export from public/, as the web server of the app
 * does. `replace` maps a path under public/ to the text to serve in its place,
 * to null for a file the server does not have (HTTP 404), or to APP_PAGE.
 * Returns the function that puts the real fetch back.
 */
export function servePublic(replace = {}) {
    const real = globalThis.fetch;
    globalThis.fetch = async (url) => {
        const name = decodeURIComponent(new URL(url, 'http://nibuild.test').pathname).replace(/^\//, '');
        const file = path.join('public', name);
        const answer = Object.hasOwn(replace, name)
            ? replace[name]
            : fs.existsSync(file)
              ? fs.readFileSync(file)
              : null;
        if (answer === null) return new Response('Not found', { status: 404, statusText: 'Not Found' });
        if (answer === APP_PAGE) {
            return new Response('<!doctype html><title>niBuild</title>', { headers: { 'content-type': 'text/html' } });
        }
        return new Response(answer);
    };
    return () => {
        globalThis.fetch = real;
    };
}

/** The files of a crate (a Blob of the zip), as a map from path to text. */
export async function crateFiles(blob) {
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const files = {};
    for (const [filePath, entry] of Object.entries(zip.files)) {
        if (!entry.dir) files[filePath] = await entry.async('string');
    }
    return files;
}

/**
 * The crate that the editor exports for a canvas: { files, warnings, fileName, bytes },
 * `bytes` being the zip itself. `imageDigests` is the table to export with (the
 * bundle's own, empty one when left out).
 */
export async function editorCrate(graph, { imageDigests } = {}) {
    const options = imageDigests ? { imageDigests } : undefined;
    const { blob, fileName, warnings } = await buildWorkflowCrate(
        prepareEditorCanvas(graph),
        graph.name,
        undefined,
        undefined,
        options,
    );
    return { files: await crateFiles(blob), warnings, fileName, bytes: new Uint8Array(await blob.arrayBuffer()) };
}
