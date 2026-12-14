/**
 * The image digest table: the build that each image tag named when this copy
 * of niBuild was built.
 *
 * A tag such as "latest" is a label that its publisher can move to another
 * build at any time; a digest names one build for good. An exported workflow
 * names its images by digest, so that it runs the same builds wherever and
 * whenever it is run.
 *
 * scripts/fetchImageDigests.mjs writes the table to public/image-digests.json
 * in `npm run build` (the "prebuild" step). That file is build output and is
 * not committed. vite.config.js hands its content to the app as
 * import.meta.env.VITE_NIBUILD_IMAGE_DIGESTS.
 *
 * Without the file (`npm run dev` on a fresh checkout, the Node tests) the
 * table is empty, and every image is exported by its tag.
 */

const DIGEST = /^sha256:[0-9a-f]{64}$/;
/** A tag as a registry allows it. */
const TAG = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/;

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** A table that knows no build. */
export const EMPTY_IMAGE_DIGESTS = Object.freeze({ generated: null, images: Object.freeze({}) });

/**
 * The usable part of a table as the build script writes it:
 *   {
 *     generated: '2026-12-13T21:04:11.000Z',     when the registry was asked
 *     images: { 'brainlife/fsl': { latest: { digest: 'sha256:…', sameAs: '6.0.7.22' } } },
 *   }
 * `sameAs` is another tag of the same build, kept for `latest` so that a
 * reader can tell which release it was. An entry whose digest is not a digest
 * is left out, so nothing but a digest can reach an exported file from here.
 * Anything that is not a table gives the empty one.
 */
export function readImageDigests(raw) {
    if (!isPlainObject(raw) || !isPlainObject(raw.images)) return EMPTY_IMAGE_DIGESTS;
    const images = {};
    for (const [image, tags] of Object.entries(raw.images)) {
        if (!isPlainObject(tags)) continue;
        const known = {};
        for (const [tag, entry] of Object.entries(tags)) {
            if (!isPlainObject(entry) || typeof entry.digest !== 'string' || !DIGEST.test(entry.digest)) continue;
            known[tag] = { digest: entry.digest };
            if (typeof entry.sameAs === 'string' && TAG.test(entry.sameAs)) known[tag].sameAs = entry.sameAs;
        }
        if (Object.keys(known).length > 0) images[image] = known;
    }
    const generated = typeof raw.generated === 'string' && !Number.isNaN(Date.parse(raw.generated));
    return { generated: generated ? raw.generated : null, images };
}

/** The table this copy of niBuild was built with. */
export const IMAGE_DIGESTS = readImageDigests(import.meta.env?.VITE_NIBUILD_IMAGE_DIGESTS);
