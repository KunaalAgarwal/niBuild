/**
 * Reading TemplateFlow's public storage (an Amazon S3 bucket) without an
 * account: what a folder holds, which versions a file has, and the bytes of
 * one version. Used by scripts/pinStandardTemplates.mjs and
 * scripts/downloadStandardTemplates.mjs.
 *
 * The bucket answers a listing with XML, at most 1000 entries at a time; the
 * functions here read every page. Each takes `fetch` so that a test can stand
 * in for the bucket.
 */

import { createHash } from 'node:crypto';

import { TEMPLATEFLOW_BUCKET } from '../../src/utils/templateflow.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The bucket's answer to a URL, or null when it has no such file or version
 * (HTTP 404). A busy or failing server is asked again a few times. Throws an
 * Error that says what went wrong otherwise.
 */
export async function ask(url, { fetch = globalThis.fetch, attempts = 4, wait = sleep, timeout = 120000 } = {}) {
    for (let attempt = 1; ; attempt++) {
        let response;
        try {
            response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(timeout) });
        } catch (error) {
            if (attempt >= attempts) throw new Error(`no answer (${error.cause?.code || error.message})`);
            await wait(attempt * 2000);
            continue;
        }
        if (response.status === 404) return null;
        if (response.status === 429 || response.status >= 500) {
            if (attempt >= attempts) throw new Error(`HTTP ${response.status}`);
            await wait(attempt * 5000);
            continue;
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response;
    }
}

/* ── The XML of a listing ─────────────────────────────────────── */

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescape = (text) =>
    text.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, (_, name) =>
        name[0] === '#'
            ? String.fromCodePoint(name[1] === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1)))
            : ENTITIES[name],
    );

/** The text of the first <name> element in `xml`, or null. */
function field(xml, name) {
    const match = xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`));
    return match ? unescape(match[1]) : null;
}

/** The ETag of an entry without its quotation marks: the MD5 of a file uploaded in one piece. */
const etagOf = (xml) => (field(xml, 'ETag') || '').replace(/"/g, '') || null;

/** Read one page of a listing, or throw when the bucket answered with something else. */
async function page(url, root, options) {
    const response = await ask(url, options);
    const xml = response ? await response.text() : '';
    if (!xml.includes(`<${root}`)) throw new Error(`the bucket did not answer ${url} with a listing`);
    return xml;
}

/**
 * Every stored version of the files under `prefix`, in the bucket's order (by
 * file, newest first):
 *   [{ key, versionId, isLatest, deleted, size, etag, lastModified }]
 * `deleted` marks an entry that records a removal and holds no bytes.
 */
export async function listVersions(prefix, options = {}) {
    const versions = [];
    let marker = null;
    do {
        // "versions" has to stay a bare key: the bucket does not accept "versions=".
        const query = new URLSearchParams({ prefix });
        if (marker) {
            query.set('key-marker', marker.key);
            query.set('version-id-marker', marker.versionId);
        }
        const xml = await page(`${TEMPLATEFLOW_BUCKET}/?versions&${query}`, 'ListVersionsResult', options);
        for (const [, kind, entry] of xml.matchAll(/<(Version|DeleteMarker)>([\s\S]*?)<\/\1>/g)) {
            const deleted = kind === 'DeleteMarker';
            versions.push({
                key: field(entry, 'Key'),
                versionId: field(entry, 'VersionId'),
                isLatest: field(entry, 'IsLatest') === 'true',
                deleted,
                size: deleted ? null : Number(field(entry, 'Size')),
                etag: deleted ? null : etagOf(entry),
                lastModified: field(entry, 'LastModified'),
            });
        }
        marker =
            field(xml, 'IsTruncated') === 'true'
                ? { key: field(xml, 'NextKeyMarker'), versionId: field(xml, 'NextVersionIdMarker') }
                : null;
        if (marker && (!marker.key || !marker.versionId)) throw new Error('the version listing stopped half way');
    } while (marker);
    return versions;
}

/**
 * The newest version of each file under `prefix` that still exists, as a Map
 * from the file's path to { versionId, size, etag, lastModified }. A file whose
 * newest entry records a removal is left out.
 */
export async function latestVersions(prefix, options = {}) {
    const latest = new Map();
    for (const version of await listVersions(prefix, options)) {
        if (!version.isLatest || version.deleted) continue;
        const { versionId, size, etag, lastModified } = version;
        latest.set(version.key, { versionId, size, etag, lastModified });
    }
    return latest;
}

/**
 * The address of any file of the bucket, of one version when `versionId` is
 * given. Unlike templateUrl() of the app, this also names the files that
 * describe a template's folder (".renames.tsv"), which only the scripts read.
 */
export function objectUrl(key, versionId) {
    const path = key.split('/').map(encodeURIComponent).join('/');
    return `${TEMPLATEFLOW_BUCKET}/${path}${versionId ? `?versionId=${encodeURIComponent(versionId)}` : ''}`;
}

/** The bytes of one version of a file, or of its newest version. Throws when the bucket has none. */
export async function getBytes(key, versionId, options = {}) {
    const response = await ask(objectUrl(key, versionId), { timeout: 600000, ...options });
    if (!response) throw new Error(`TemplateFlow has no ${key}${versionId ? ` in version ${versionId}` : ''}`);
    return Buffer.from(await response.arrayBuffer());
}

/** The same as text, or null when the bucket has no such file. */
export async function getText(key, versionId, options = {}) {
    const response = await ask(objectUrl(key, versionId), options);
    return response ? response.text() : null;
}

export const md5 = (bytes) => createHash('md5').update(bytes).digest('hex');
export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** True when an ETag is the MD5 of the bytes: a file uploaded in several pieces has another kind. */
export const isMd5 = (etag) => typeof etag === 'string' && /^[0-9a-f]{32}$/.test(etag);
