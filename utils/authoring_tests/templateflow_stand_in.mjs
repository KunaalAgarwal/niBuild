// A stand-in for TemplateFlow's storage, for the template tests: a bucket held
// in memory that answers the requests niBuild's scripts make, in the shapes the
// real one gives (its listings were read in December 2026). Nothing is sent
// anywhere.
//
//   const bucket = standInBucket();
//   const versionId = bucket.put('tpl-X/tpl-X_T1w.nii.gz', bytes);
//   await main([], { fetch: bucket.fetch, … });
//
// What it answers:
//   /?versions&prefix=…     every stored version, newest first per file
//   /<key>[?versionId=…]    the bytes of one version, or of the newest
// A listing comes `pageSize` entries at a time, with the markers the real
// bucket uses to ask for the next page. Any other request is an error.
import { createHash } from 'node:crypto';

const BUCKET = 'https://templateflow.s3.amazonaws.com';
const escape = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const xml = (root, parts) =>
    new Response(
        `<?xml version="1.0" encoding="UTF-8"?>\n<${root} xmlns="http://s3.amazonaws.com/doc/2006-03-01/">` +
            `<Name>templateflow</Name>${parts.join('')}</${root}>`,
        { headers: { 'content-type': 'application/xml' } },
    );
const missing = (code) =>
    new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>${code}</Code></Error>`, {
        status: 404,
        headers: { 'content-type': 'application/xml' },
    });

export function standInBucket({ pageSize = 1000 } = {}) {
    /** key → its versions, newest first: { versionId, bytes (null: a removal), etag, lastModified } */
    const objects = new Map();
    /** Every URL that was asked for, in order. */
    const asked = [];
    let count = 0;
    let clock = Date.UTC(2026, 0, 1);

    const store = (key, bytes, { versionId, lastModified, etag } = {}) => {
        count += 1;
        clock += 60000;
        const version = {
            versionId: versionId ?? `v${String(count).padStart(4, '0')}.StandIn_${count}`,
            bytes,
            etag: bytes === null ? null : (etag ?? createHash('md5').update(bytes).digest('hex')),
            lastModified: lastModified ?? new Date(clock).toISOString(),
        };
        if (!objects.has(key)) objects.set(key, []);
        objects.get(key).unshift(version);
        return version.versionId;
    };

    /** Store a new version of a file; returns its version id. `content` is text or bytes. */
    const put = (key, content, options) => store(key, Buffer.from(content), options);
    /** Remove a file, as the bucket records it: a newest entry that holds no bytes. */
    const remove = (key) => store(key, null);
    /** The newest version of a file that holds bytes, or undefined. */
    const newest = (key) => {
        const [latest] = objects.get(key) ?? [];
        return latest && latest.bytes !== null ? latest : undefined;
    };

    function listVersions(query) {
        const prefix = query.get('prefix') ?? '';
        const entries = [...objects.keys()]
            .filter((key) => key.startsWith(prefix))
            .sort(byCodeUnit)
            .flatMap((key) => objects.get(key).map((version, index) => ({ key, version, isLatest: index === 0 })));
        const marker = query.get('key-marker');
        const start = marker
            ? entries.findIndex(
                  ({ key, version }) => key === marker && version.versionId === query.get('version-id-marker'),
              ) + 1
            : 0;
        const page = entries.slice(start, start + pageSize);
        const more = start + pageSize < entries.length;
        const last = page.at(-1);
        return xml('ListVersionsResult', [
            `<Prefix>${escape(prefix)}</Prefix><MaxKeys>${pageSize}</MaxKeys><IsTruncated>${more}</IsTruncated>`,
            more
                ? `<NextKeyMarker>${escape(last.key)}</NextKeyMarker>` +
                  `<NextVersionIdMarker>${escape(last.version.versionId)}</NextVersionIdMarker>`
                : '',
            ...page.map(({ key, version, isLatest }) => {
                const shared =
                    `<Key>${escape(key)}</Key><VersionId>${escape(version.versionId)}</VersionId>` +
                    `<IsLatest>${isLatest}</IsLatest><LastModified>${version.lastModified}</LastModified>`;
                return version.bytes === null
                    ? `<DeleteMarker>${shared}</DeleteMarker>`
                    : `<Version>${shared}<ETag>&quot;${version.etag}&quot;</ETag>` +
                          `<Size>${version.bytes.length}</Size><StorageClass>STANDARD</StorageClass></Version>`;
            }),
        ]);
    }

    /** What the scripts are given as `fetch`. */
    const fetch = async (url) => {
        asked.push(String(url));
        const { origin, pathname, searchParams } = new URL(url);
        if (origin !== BUCKET) throw new TypeError(`the stand-in bucket was asked for ${url}`);
        if (pathname === '/') {
            // The only listing the scripts read is the one of versions.
            if (!searchParams.has('versions')) throw new TypeError(`the stand-in bucket was asked for ${url}`);
            return listVersions(searchParams);
        }
        const key = decodeURIComponent(pathname.slice(1));
        const versionId = searchParams.get('versionId');
        const version = versionId
            ? (objects.get(key) ?? []).find((entry) => entry.versionId === versionId && entry.bytes !== null)
            : newest(key);
        if (!version) return missing(versionId ? 'NoSuchVersion' : 'NoSuchKey');
        return new Response(version.bytes, {
            headers: {
                'content-type': 'binary/octet-stream',
                etag: `"${version.etag}"`,
                'x-amz-version-id': version.versionId,
            },
        });
    };

    return { put, remove, newest, fetch, asked };
}
