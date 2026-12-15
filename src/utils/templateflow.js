/**
 * TemplateFlow's public storage, as niBuild addresses it.
 *
 * Every reference template niBuild offers is a file of the TemplateFlow
 * archive (https://www.templateflow.org), kept in a public Amazon S3 bucket
 * that stores every version of every file. A file is named by its path in the
 * bucket ("tpl-MNI152NLin6Asym/tpl-MNI152NLin6Asym_res-2_T1w.nii.gz") and one
 * version of it by a version id. The build scripts download the bundled
 * templates from this bucket by path and version id; the app itself reads its
 * own copies and only names the addresses, in what a crate says of its files.
 *
 * This module has no dependencies, so the build scripts and the tests import
 * it as it is.
 */

export const TEMPLATEFLOW_BUCKET = 'https://templateflow.s3.amazonaws.com';

const TEMPLATE_PATH = /^tpl-[A-Za-z0-9]+(?:\/[A-Za-z0-9][A-Za-z0-9._+-]*)+$/;
const VERSION_ID = /^[A-Za-z0-9._-]{1,128}$/;

/** True for the path of a file inside one template's folder: no "..", no hidden file, no other folder. */
export function isTemplatePath(path) {
    return typeof path === 'string' && path.length <= 512 && TEMPLATE_PATH.test(path) && !path.includes('..');
}

/** True for a version id as the bucket gives them. */
export function isVersionId(versionId) {
    return typeof versionId === 'string' && VERSION_ID.test(versionId);
}

/**
 * The address of a file in the bucket: of one version when `versionId` is
 * given, of the newest one otherwise. Throws for anything that is not a
 * template file, so that no other address can be built here.
 */
export function templateUrl(path, versionId) {
    if (!isTemplatePath(path)) throw new Error(`Not a TemplateFlow file path: ${path}`);
    if (versionId != null && !isVersionId(versionId)) throw new Error(`Not a TemplateFlow version id: ${versionId}`);
    const encoded = path.split('/').map(encodeURIComponent).join('/');
    return `${TEMPLATEFLOW_BUCKET}/${encoded}${versionId ? `?versionId=${encodeURIComponent(versionId)}` : ''}`;
}

/** "MNI152NLin6Asym" for "tpl-MNI152NLin6Asym/…". */
export function templateIdOfPath(path) {
    return path.slice('tpl-'.length, path.indexOf('/'));
}

/** The file name of a path. */
export function fileNameOfPath(path) {
    return path.slice(path.lastIndexOf('/') + 1);
}

/**
 * What a template file is, in the order the menus list the kinds.
 *   id      what an entry's `kind` holds
 *   label   the heading of a group of them
 */
export const TEMPLATE_KINDS = [
    { id: 'image', label: 'Images' },
    { id: 'mask', label: 'Masks' },
    { id: 'probseg', label: 'Probability maps' },
    { id: 'atlas', label: 'Atlases and segmentations' },
    { id: 'surface', label: 'Surfaces' },
    { id: 'sphere', label: 'Spheres' },
    { id: 'surface-data', label: 'Surface data' },
    { id: 'transform', label: 'Transforms' },
];

/** The heading for a kind; an id that is not in the list is its own heading. */
export function templateKindLabel(kind) {
    return TEMPLATE_KINDS.find((entry) => entry.id === kind)?.label ?? kind;
}

/**
 * The extensions a file offers to a tool input, most specific first. A GIFTI
 * file says what it holds before ".gii" (".surf.gii", ".shape.gii"), and tool
 * inputs ask for one or the other, so both are offered.
 */
export function templateExtensions(fileName) {
    const name = fileName.toLowerCase();
    const gifti = name.match(/\.(surf|shape|label|func)\.gii$/);
    if (gifti) return [`.${gifti[1]}.gii`, '.gii'];
    for (const ext of ['.nii.gz', '.nii', '.gii', '.mgz', '.mgh', '.h5', '.mat', '.txt', '.tsv', '.json']) {
        if (name.endsWith(ext)) return [ext];
    }
    const dot = name.lastIndexOf('.');
    return dot > 0 ? [name.slice(dot)] : [];
}

/* ── What a file name says ────────────────────────────────────── */

const FILE_NAME = /^tpl-([A-Za-z0-9]+)((?:_[A-Za-z0-9]+-[A-Za-z0-9+]+)*)_([A-Za-z0-9]+)((?:\.[A-Za-z0-9]+)+)$/;
/**
 * What the name of a TemplateFlow file says. For
 * "tpl-fsLR_hemi-L_den-32k_sphere.surf.gii":
 *   { template: 'fsLR', entities: { hemi: 'L', den: '32k' }, suffix: 'sphere', extension: '.surf.gii' }
 * `name` is a file name or a path. Null for a name that is not built this way
 * ("tpl-<template>_<key>-<value>_…_<suffix>.<extension>").
 */
export function parseTemplateFlowName(name) {
    if (typeof name !== 'string') return null;
    const match = fileNameOfPath(name).match(FILE_NAME);
    if (!match) return null;
    const [, template, pairs, suffix, written] = match;
    const entities = Object.fromEntries(
        pairs
            .split('_')
            .filter(Boolean)
            .map((pair) => [pair.slice(0, pair.indexOf('-')), pair.slice(pair.indexOf('-') + 1)]),
    );
    return { template, entities, suffix, extension: written.toLowerCase() };
}

/** True for a file that describes other files of its template: a label table or a JSON sidecar. */
export function isSidecar(name) {
    return /\.(tsv|json)$/i.test(name);
}

/**
 * The sidecars that go with a file, among `names` (the files of one template,
 * as paths inside its folder): those with the same suffix whose name parts
 * are all parts of the file's name, which is how a BIDS dataset says that a
 * table or a JSON file describes an image. An atlas's label table
 * ("…_atlas-HOCPA_dseg.tsv") goes with the atlas at every resolution.
 */
export function companionsOf(name, names) {
    const file = parseTemplateFlowName(name);
    if (!file || isSidecar(name)) return [];
    const folder = name.slice(0, name.lastIndexOf('/') + 1);
    return names.filter((other) => {
        if (!isSidecar(other)) return false;
        // A sidecar describes the files of its own folder and of the folders inside it.
        if (!folder.startsWith(other.slice(0, other.lastIndexOf('/') + 1))) return false;
        const sidecar = parseTemplateFlowName(other);
        return (
            sidecar !== null &&
            sidecar.suffix === file.suffix &&
            Object.entries(sidecar.entities).every(([key, value]) => file.entities[key] === value)
        );
    });
}

/**
 * What the JSON sidecars of a file say about it in particular:
 *   { license: { license, licenseId } | null, references: [] }
 * `sidecars` is what the record of its template holds: { name: { license,
 * licenseId, references } } for the JSON files that name a license or
 * references, by their paths inside the template's folder. Where several
 * describe the file, each point is taken from the one that names the most
 * parts of the file's name: in BIDS the more specific sidecar speaks over the
 * general one.
 */
export function sidecarFactsOf(name, sidecars) {
    const known = sidecars && typeof sidecars === 'object' ? sidecars : {};
    const describing = companionsOf(name, Object.keys(known))
        .map((other) => ({ ...known[other], parts: Object.keys(parseTemplateFlowName(other).entities).length }))
        .sort((a, b) => b.parts - a.parts);
    const licensed = describing.find((sidecar) => sidecar.license || sidecar.licenseId);
    const referenced = describing.find((sidecar) => sidecar.references?.length > 0);
    return {
        license: licensed ? { license: licensed.license ?? null, licenseId: licensed.licenseId ?? null } : null,
        references: referenced ? referenced.references : [],
    };
}

/**
 * What TemplateFlow says about one file besides what it says of the whole
 * template. `template` is the record of the template in the pins of the
 * bundled templates (src/data/standardTemplatePins.js), and `name` the file's
 * path inside the template's folder.
 *   atlas        { id, name, license, licenseId } for a file of an atlas, else null
 *   fileLicense  { license, licenseId } where a sidecar of the file names a license, else null
 *   licenseText  the record's entry for the license text that goes with the
 *                file: the template's LICENSE for a file under the template's
 *                license, else the text TemplateFlow publishes under
 *                docs/licenses/ for the license of the file or of its atlas;
 *                null where it publishes none
 *   references   the file's own, then its atlas's, then its template's
 * The license of a file is the one its sidecar names, else the one of its
 * atlas, else the template's: the order TemplateFlow's own gallery reads them in.
 */
export function templateFileFacts(template, name) {
    const atlasId = parseTemplateFlowName(name)?.entities.atlas ?? null;
    const listed = atlasId && Object.hasOwn(template.atlases ?? {}, atlasId) ? template.atlases[atlasId] : null;
    const sidecar = sidecarFactsOf(name, template.sidecars);
    const own = sidecar.license ?? (listed?.licenseId || listed?.license ? listed : null);
    const ownId = own?.licenseId ?? null;
    let licenseText = template.licenseFile ?? null;
    if (own && !(ownId !== null && ownId === template.licenseId)) {
        licenseText =
            ownId !== null && Object.hasOwn(template.licenseTexts ?? {}, ownId) ? template.licenseTexts[ownId] : null;
    }
    return {
        atlas: atlasId
            ? {
                  id: atlasId,
                  name: listed?.name ?? null,
                  license: listed?.license ?? null,
                  licenseId: listed?.licenseId ?? null,
              }
            : null,
        fileLicense: sidecar.license,
        licenseText,
        references: [
            ...new Set([...sidecar.references, ...(listed?.references ?? []), ...(template.references ?? [])]),
        ],
    };
}
