/**
 * The reference templates niBuild bundles (MNI152, fsaverage, …).
 *
 * Every one is a file of the TemplateFlow archive (https://www.templateflow.org).
 * The I/O menu offers one draggable node per entry. A dropped node stores only
 * the entry's `id`; every consumer gets the entry through getTemplateById().
 * At export each template on the canvas is staged into the RO-Crate's
 * `data/` directory, and the job file names it as
 * `{ class: File, path: ../data/<filename> }`.
 *
 * What is written here by hand is the list below: which file of TemplateFlow
 * an entry is (`source.path`) and what niBuild calls it. Everything that
 * TemplateFlow decides is read from it by `npm run templates:pin` and kept in
 * standardTemplatePins.js: the exact version of each file (version id, size,
 * SHA-256), the license of its template and its references, and the license
 * and references of a file's own or of its atlas. An entry of
 * STANDARD_TEMPLATES is the two put together.
 *
 * Where the bytes come from:
 *   `npm run templates:download` (part of `npm run build`) copies the pinned
 *   version of every file into `public/templates/` and checks it against the
 *   pin; the app serves the copies from its own origin, so a bundled template
 *   exports without TemplateFlow being reachable. `public/templates/` is not
 *   in git.
 *
 * Adding an entry: give it an `id` and a `filename` no other entry has (the
 * filename is the name inside `data/`), run `npm run
 * templates:pin`, then `npm run templates:download`. The `id`s and `filename`s
 * of existing entries stay as they are: saved workspaces name them.
 */

import {
    fileNameOfPath,
    TEMPLATE_KINDS,
    templateExtensions,
    templateFileFacts,
    templateIdOfPath,
    templateKindLabel,
    templateUrl,
} from '../utils/templateflow.js';
import { TEMPLATE_PINS } from './standardTemplatePins.js';
import { describeLicense, licenseCaution, templateLicenseInfo } from './templateLicenses.js';
import { citationText, referenceLinks } from './templateReferences.js';

/**
 *   id          what a node stores, and the name of the workflow input it becomes
 *   label       shown on the node and in the menu
 *   family      the menu group: the template as people call it
 *   kind        what the file is (see TEMPLATE_KINDS in utils/templateflow.js)
 *   modality, resolution   for the menu text
 *   filename    the name in public/templates/ and in a crate's data/
 *   source.path the file in TemplateFlow's storage
 *   companions  paths of files that go along without being wired (an atlas's label table)
 *   use         optional, for the menu text: what the file is wired to
 *
 * An entry added since TemplateFlow 2.0 keeps the file's own name as its
 * filename.
 */
/* What a file is wired to, for the menu text. An entry without one is a FLIRT reference. */
const MASK_USE = 'the reference mask of FNIRT';
const ATLAS_USE = 'the label input of fslmeants';
const ANTS_USE = 'the template, brain probability mask and registration mask inputs of antsBrainExtraction.sh';
const MAPPING_USE = 'the surface inputs of wb_command_volume_to_surface_mapping';
const RESAMPLE_USE = 'the sphere, area surface and area metric inputs of wb_command_metric_resample';
const SURFACE_USE = 'the surface input of wb_command_surface_resample';
// The one input among niBuild's tools that takes a label file in GIFTI format.
const LABEL_USE = 'the annotation input of mris_convert';

/** A file under the name TemplateFlow gives it: `rest` is the name after "tpl-<template>_". */
const named = (template, rest) => ({
    filename: `tpl-${template}_${rest}`,
    source: { path: `tpl-${template}/tpl-${template}_${rest}` },
});

const HEMISPHERES = [
    { hemi: 'L', side: 'lh', words: 'left hemisphere' },
    { hemi: 'R', side: 'rh', words: 'right hemisphere' },
];

/**
 * One entry per hemisphere for each surface file of `files`:
 *   [id, words, kind, modality, name after "hemi-X_", use, sidecar]
 * `sidecar` is the JSON file TemplateFlow publishes for both hemispheres, if any.
 */
const surfaceDeclarations = (template, family, resolution, files) =>
    files.flatMap(([id, words, kind, modality, rest, use, sidecar]) =>
        HEMISPHERES.map((hemisphere) => ({
            id: `${family.toLowerCase()}_${id}_${hemisphere.side}`,
            label: `${family} ${words} (${hemisphere.words})`,
            family,
            kind,
            modality,
            resolution,
            use,
            ...named(template, `hemi-${hemisphere.hemi}_${rest}`),
            ...(sidecar && { companions: [`tpl-${template}/tpl-${template}_${sidecar}`] }),
        })),
    );

const HARVARD_OXFORD = [
    { atlas: 'HOCPA', id: 'cortical', words: 'cortical atlas' },
    { atlas: 'HOCPAL', id: 'cortical_lateralized', words: 'cortical atlas, lateralized' },
    { atlas: 'HOSPA', id: 'subcortical', words: 'subcortical atlas' },
];
const SCHAEFER_PARCELS = [100, 200, 300, 400, 500, 600, 800, 1000];
const SCHAEFER_NETWORKS = [7, 17];

/**
 * The atlases bundled for a template in MNI space, at 1 and 2 mm, each with
 * its label table: the Harvard-Oxford atlases thresholded at 25%, and the
 * parcellations of Schaefer et al. (2018). `described` says that TemplateFlow
 * publishes a JSON sidecar beside the Harvard-Oxford label tables of this template.
 */
function atlasDeclarations(template, family, prefix, { described = false } = {}) {
    const entry = (id, name, details, stem, resolution, tables) => ({
        id: `${prefix}_${id}_${resolution}mm`,
        label: `${family} ${name} (${[...details, `${resolution} mm`].join(', ')})`,
        family,
        kind: 'atlas',
        modality: 'atlas',
        resolution: `${resolution}mm`,
        use: ATLAS_USE,
        ...named(template, `${stem}_res-${resolution}_dseg.nii.gz`),
        companions: tables.map((table) => `tpl-${template}/tpl-${template}_${table}`),
    });
    const entries = [];
    for (const { atlas, id, words } of HARVARD_OXFORD) {
        const tables = [`atlas-${atlas}_dseg.tsv`, ...(described ? [`atlas-${atlas}_dseg.json`] : [])];
        for (const resolution of [1, 2]) {
            entries.push(
                entry(
                    `harvard_oxford_${id}`,
                    `Harvard-Oxford ${words}`,
                    ['25% threshold'],
                    `atlas-${atlas}_seg-th25`,
                    resolution,
                    tables,
                ),
            );
        }
    }
    for (const networks of SCHAEFER_NETWORKS) {
        for (const parcels of SCHAEFER_PARCELS) {
            const stem = `atlas-Schaefer2018_seg-${networks}n_scale-${parcels}`;
            for (const resolution of [1, 2]) {
                entries.push(
                    entry(
                        `schaefer_${parcels}_${networks}n`,
                        'Schaefer atlas',
                        [`${parcels} parcels`, `${networks} networks`],
                        stem,
                        resolution,
                        [`${stem}_dseg.tsv`],
                    ),
                );
            }
        }
    }
    return entries;
}

export const TEMPLATE_DECLARATIONS = [
    // MNI152NLin6Asym, the template FSL ships as "MNI152".
    {
        id: 'mni152_t1_1mm',
        label: 'MNI152 T1 (1 mm)',
        family: 'MNI152',
        kind: 'image',
        modality: 'T1w',
        resolution: '1mm',
        filename: 'MNI152_T1_1mm.nii.gz',
        source: { path: 'tpl-MNI152NLin6Asym/tpl-MNI152NLin6Asym_res-1_T1w.nii.gz' },
    },
    {
        id: 'mni152_t1_1mm_brain',
        label: 'MNI152 T1 (1 mm, brain-extracted)',
        family: 'MNI152',
        kind: 'image',
        modality: 'T1w',
        resolution: '1mm',
        filename: 'MNI152_T1_1mm_brain.nii.gz',
        source: { path: 'tpl-MNI152NLin6Asym/tpl-MNI152NLin6Asym_res-1_desc-brain_T1w.nii.gz' },
    },
    {
        id: 'mni152_t1_2mm',
        label: 'MNI152 T1 (2 mm)',
        family: 'MNI152',
        kind: 'image',
        modality: 'T1w',
        resolution: '2mm',
        filename: 'MNI152_T1_2mm.nii.gz',
        source: { path: 'tpl-MNI152NLin6Asym/tpl-MNI152NLin6Asym_res-2_T1w.nii.gz' },
    },
    {
        id: 'mni152_t1_2mm_brain',
        label: 'MNI152 T1 (2 mm, brain-extracted)',
        family: 'MNI152',
        kind: 'image',
        modality: 'T1w',
        resolution: '2mm',
        filename: 'MNI152_T1_2mm_brain.nii.gz',
        source: { path: 'tpl-MNI152NLin6Asym/tpl-MNI152NLin6Asym_res-2_desc-brain_T1w.nii.gz' },
    },
    {
        id: 'mni152_t1_2mm_brain_mask',
        label: 'MNI152 T1 (2 mm, brain mask)',
        family: 'MNI152',
        kind: 'mask',
        modality: 'mask',
        resolution: '2mm',
        use: MASK_USE,
        filename: 'MNI152_T1_2mm_brain_mask.nii.gz',
        source: { path: 'tpl-MNI152NLin6Asym/tpl-MNI152NLin6Asym_res-2_desc-brain_mask.nii.gz' },
    },
    {
        id: 'mni152_t1_1mm_brain_mask',
        label: 'MNI152 T1 (1 mm, brain mask)',
        family: 'MNI152',
        kind: 'mask',
        modality: 'mask',
        resolution: '1mm',
        use: MASK_USE,
        ...named('MNI152NLin6Asym', 'res-1_desc-brain_mask.nii.gz'),
    },
    {
        id: 'mni152_t1_2mm_brain_mask_dil',
        label: 'MNI152 T1 (2 mm, dilated brain mask)',
        family: 'MNI152',
        kind: 'mask',
        modality: 'mask',
        resolution: '2mm',
        use: MASK_USE,
        ...named('MNI152NLin6Asym', 'res-2_desc-dilBrain_mask.nii.gz'),
    },
    ...atlasDeclarations('MNI152NLin6Asym', 'MNI152', 'mni152', { described: true }),

    // MNI152NLin2009cAsym, the space fMRIPrep writes its results in.
    {
        id: 'mni152_nlin2009casym_t1_1mm',
        label: 'MNI152NLin2009cAsym T1 (1 mm)',
        family: 'MNI152NLin2009cAsym',
        kind: 'image',
        modality: 'T1w',
        resolution: '1mm',
        filename: 'MNI152NLin2009cAsym_T1_1mm.nii.gz',
        source: { path: 'tpl-MNI152NLin2009cAsym/tpl-MNI152NLin2009cAsym_res-1_T1w.nii.gz' },
    },
    {
        id: 'mni152_nlin2009casym_t1_1mm_brain',
        label: 'MNI152NLin2009cAsym T1 (1 mm, brain-extracted)',
        family: 'MNI152NLin2009cAsym',
        kind: 'image',
        modality: 'T1w',
        resolution: '1mm',
        filename: 'MNI152NLin2009cAsym_T1_1mm_brain.nii.gz',
        source: { path: 'tpl-MNI152NLin2009cAsym/tpl-MNI152NLin2009cAsym_res-1_desc-brain_T1w.nii.gz' },
    },
    {
        id: 'mni152_nlin2009casym_t1_2mm',
        label: 'MNI152NLin2009cAsym T1 (2 mm)',
        family: 'MNI152NLin2009cAsym',
        kind: 'image',
        modality: 'T1w',
        resolution: '2mm',
        ...named('MNI152NLin2009cAsym', 'res-2_T1w.nii.gz'),
    },
    {
        id: 'mni152_nlin2009casym_t1_2mm_brain',
        label: 'MNI152NLin2009cAsym T1 (2 mm, brain-extracted)',
        family: 'MNI152NLin2009cAsym',
        kind: 'image',
        modality: 'T1w',
        resolution: '2mm',
        ...named('MNI152NLin2009cAsym', 'res-2_desc-brain_T1w.nii.gz'),
    },
    {
        id: 'mni152_nlin2009casym_t1_1mm_brain_mask',
        label: 'MNI152NLin2009cAsym T1 (1 mm, brain mask)',
        family: 'MNI152NLin2009cAsym',
        kind: 'mask',
        modality: 'mask',
        resolution: '1mm',
        use: MASK_USE,
        ...named('MNI152NLin2009cAsym', 'res-1_desc-brain_mask.nii.gz'),
    },
    {
        id: 'mni152_nlin2009casym_t1_2mm_brain_mask',
        label: 'MNI152NLin2009cAsym T1 (2 mm, brain mask)',
        family: 'MNI152NLin2009cAsym',
        kind: 'mask',
        modality: 'mask',
        resolution: '2mm',
        use: MASK_USE,
        ...named('MNI152NLin2009cAsym', 'res-2_desc-brain_mask.nii.gz'),
    },
    // With the 1 mm T1 above, what ANTs extracts a brain with.
    {
        id: 'mni152_nlin2009casym_brain_probability_1mm',
        label: 'MNI152NLin2009cAsym brain probability map (1 mm)',
        family: 'MNI152NLin2009cAsym',
        kind: 'probseg',
        modality: 'brain probability',
        resolution: '1mm',
        use: ANTS_USE,
        ...named('MNI152NLin2009cAsym', 'res-1_label-brain_probseg.nii.gz'),
    },
    {
        id: 'mni152_nlin2009casym_registration_mask_1mm',
        label: 'MNI152NLin2009cAsym registration mask (1 mm)',
        family: 'MNI152NLin2009cAsym',
        kind: 'mask',
        modality: 'mask',
        resolution: '1mm',
        use: ANTS_USE,
        ...named('MNI152NLin2009cAsym', 'res-1_desc-BrainCerebellumRegistration_mask.nii.gz'),
    },
    {
        id: 'mni152_nlin2009casym_extraction_mask_1mm',
        label: 'MNI152NLin2009cAsym extraction mask (1 mm)',
        family: 'MNI152NLin2009cAsym',
        kind: 'mask',
        modality: 'mask',
        resolution: '1mm',
        use: ANTS_USE,
        ...named('MNI152NLin2009cAsym', 'res-1_desc-BrainCerebellumExtraction_mask.nii.gz'),
    },
    ...atlasDeclarations('MNI152NLin2009cAsym', 'MNI152NLin2009cAsym', 'mni152_nlin2009casym'),

    // fsaverage, FreeSurfer's surface template, at its full density of 164k vertices.
    {
        id: 'fsaverage_pial_lh',
        label: 'fsaverage pial surface (left hemisphere)',
        family: 'fsaverage',
        kind: 'surface',
        modality: 'surface',
        resolution: 'fsaverage',
        use: MAPPING_USE,
        filename: 'fsaverage_lh.pial.surf.gii',
        source: { path: 'tpl-fsaverage/tpl-fsaverage_hemi-L_den-164k_pial.surf.gii' },
    },
    {
        id: 'fsaverage_pial_rh',
        label: 'fsaverage pial surface (right hemisphere)',
        family: 'fsaverage',
        kind: 'surface',
        modality: 'surface',
        resolution: 'fsaverage',
        use: MAPPING_USE,
        filename: 'fsaverage_rh.pial.surf.gii',
        source: { path: 'tpl-fsaverage/tpl-fsaverage_hemi-R_den-164k_pial.surf.gii' },
    },
    ...surfaceDeclarations('fsaverage', 'fsaverage', '164k', [
        ['white', 'white surface', 'surface', 'surface', 'den-164k_white.surf.gii', MAPPING_USE],
        ['midthickness', 'midthickness surface', 'surface', 'surface', 'den-164k_midthickness.surf.gii', MAPPING_USE],
        ['sphere', 'sphere', 'sphere', 'surface', 'den-164k_sphere.surf.gii', RESAMPLE_USE],
        // The two below are files of the HCP Pipelines, under their license: the sidecar says so.
        [
            'std_sphere',
            'standard sphere',
            'sphere',
            'surface',
            'den-164k_desc-std_sphere.surf.gii',
            RESAMPLE_USE,
            'den-164k_desc-std_sphere.json',
        ],
        [
            'vertex_areas',
            'vertex areas',
            'surface-data',
            'vertex areas',
            'den-164k_desc-vaavg_midthickness.shape.gii',
            RESAMPLE_USE,
            'den-164k_desc-vaavg_midthickness.json',
        ],
    ]),

    // What ANTs registers a head to when it extracts the brain.
    {
        id: 'oasis30ants_t1_1mm',
        label: 'OASIS30ANTs T1 (1 mm)',
        family: 'OASIS30ANTs',
        kind: 'image',
        modality: 'T1w',
        resolution: '1mm',
        use: ANTS_USE,
        ...named('OASIS30ANTs', 'res-1_T1w.nii.gz'),
    },
    {
        id: 'oasis30ants_brain_probability_1mm',
        label: 'OASIS30ANTs brain probability map (1 mm)',
        family: 'OASIS30ANTs',
        kind: 'probseg',
        modality: 'brain probability',
        resolution: '1mm',
        use: ANTS_USE,
        ...named('OASIS30ANTs', 'res-1_label-brain_probseg.nii.gz'),
    },
    {
        id: 'oasis30ants_registration_mask_1mm',
        label: 'OASIS30ANTs registration mask (1 mm)',
        family: 'OASIS30ANTs',
        kind: 'mask',
        modality: 'mask',
        resolution: '1mm',
        use: ANTS_USE,
        ...named('OASIS30ANTs', 'res-1_desc-BrainCerebellumRegistration_mask.nii.gz'),
    },
    {
        id: 'oasis30ants_extraction_mask_1mm',
        label: 'OASIS30ANTs extraction mask (1 mm)',
        family: 'OASIS30ANTs',
        kind: 'mask',
        modality: 'mask',
        resolution: '1mm',
        use: ANTS_USE,
        ...named('OASIS30ANTs', 'res-1_desc-BrainCerebellumExtraction_mask.nii.gz'),
    },

    // fsLR, the surface template of the Human Connectome Project, on its 32k mesh.
    ...surfaceDeclarations('fsLR', 'fsLR', '32k', [
        ['32k_sphere', '32k sphere', 'sphere', 'surface', 'den-32k_sphere.surf.gii', RESAMPLE_USE],
        [
            '32k_fsaverage_sphere',
            '32k sphere in fsaverage space',
            'sphere',
            'surface',
            'space-fsaverage_den-32k_sphere.surf.gii',
            RESAMPLE_USE,
        ],
        [
            '32k_midthickness',
            '32k midthickness surface',
            'surface',
            'surface',
            'den-32k_midthickness.surf.gii',
            RESAMPLE_USE,
        ],
        ['32k_inflated', '32k inflated surface', 'surface', 'surface', 'den-32k_inflated.surf.gii', SURFACE_USE],
        [
            '32k_veryinflated',
            '32k very inflated surface',
            'surface',
            'surface',
            'den-32k_veryinflated.surf.gii',
            SURFACE_USE,
        ],
        [
            '32k_vertex_areas',
            '32k vertex areas',
            'surface-data',
            'vertex areas',
            'den-32k_desc-vaavg_midthickness.shape.gii',
            RESAMPLE_USE,
        ],
        [
            '32k_cortex_mask',
            '32k cortex mask, without the medial wall',
            'mask',
            'mask',
            'den-32k_desc-nomedialwall_mask.label.gii',
            LABEL_USE,
        ],
    ]),
];

/** Said of a file of an atlas for which TemplateFlow publishes no terms of its own. */
export const ATLAS_TERMS_NOTE =
    'This is the license of the template. TemplateFlow publishes no terms for the atlas itself, which may have its own.';

/** A pinned file of the bucket: where it is, which version, and how to check the bytes. Null when not pinned. */
function pinnedFile(path, pins) {
    const pin = pins.files?.[path];
    if (!pin) return null;
    return { path, ...pin, url: templateUrl(path, pin.versionId) };
}

/**
 * A license text of a template (`path` in the bucket) as a pinned file with
 * the name it has in `public/templates/` and in a crate, or null.
 */
function licenseTextOf(templateId, path, pins) {
    const file = path ? pinnedFile(path, pins) : null;
    return file ? { ...file, filename: licenseFileName(templateId, path) } : null;
}

/**
 * A declaration with everything read from TemplateFlow:
 *   template     TemplateFlow's name of the template ("MNI152NLin6Asym")
 *   templateName what the template calls itself in full
 *   extensions   what the node offers to a tool input
 *   source       { path, url, versionId, etag, size, sha256, lastModified }; without a pin only { path, url }
 *   atlas        { id, name, license, licenseId } for a file of an atlas, else null
 *   license      the license identifier, or the template's own wording when it names none
 *   licenseInfo  templateFileLicense() of the file, with `file`: the license text as a pinned file, or null
 *   references   links, most of them DOIs: the file's own, its atlas's, its template's
 *   citation     the references in words where Crossref was asked, as links otherwise
 *   companions   [{ path, filename, …pin }]
 */
export function describeBundledTemplate(declaration, pins = TEMPLATE_PINS) {
    const { path } = declaration.source;
    const template = templateIdOfPath(path);
    const published = pins.templates?.[template] ?? {};
    const facts = templateFileFacts(published, path.slice(path.indexOf('/') + 1));
    const licenseInfo = {
        ...templateFileLicense({ license: published.license, licenseId: published.licenseId, ...facts }),
        file: licenseTextOf(template, facts.licenseText, pins),
    };
    const { references } = facts;
    return {
        ...declaration,
        template,
        templateName: published.name ?? template,
        extensions: templateExtensions(declaration.filename),
        source: pinnedFile(path, pins) ?? { path, url: templateUrl(path) },
        atlas: facts.atlas && { ...facts.atlas, name: facts.atlas.name ?? facts.atlas.id },
        license: licenseInfo.id ?? licenseInfo.label,
        licenseInfo,
        references,
        citation: citationText(references),
        companions: (declaration.companions ?? []).map((companion) => ({
            ...(pinnedFile(companion, pins) ?? { path: companion, url: templateUrl(companion) }),
            filename: fileNameOfPath(companion),
        })),
    };
}

export const STANDARD_TEMPLATES = TEMPLATE_DECLARATIONS.map((declaration) => describeBundledTemplate(declaration));

const TEMPLATES_BY_ID = new Map(STANDARD_TEMPLATES.map((t) => [t.id, t]));

export function getTemplateById(id) {
    return TEMPLATES_BY_ID.get(id) || null;
}

/** The name, in public/templates/ and in a crate, of a license text of a template (`path` in the bucket). */
function licenseFileName(template, path) {
    const name = fileNameOfPath(path);
    return name === 'LICENSE' ? `licenses/${template}.txt` : `licenses/${template}_${name}`;
}

/**
 * The license of one file of TemplateFlow, from what it publishes about the
 * file's template (`license`, `licenseId`), about the atlas the file belongs
 * to (`atlas`, or null) and about the file itself (`fileLicense`: what its
 * own sidecar names, or null). It is what templateLicenseInfo() gives, with
 *   of        whose license it is: 'file' where the file's sidecar names one,
 *             else 'atlas' where the template's table of atlases does, else
 *             'template'
 *   note      ATLAS_TERMS_NOTE for an atlas without terms of its own, else ''
 *   template  the license of the template, where the file's is another
 */
export function templateFileLicense({ license = null, licenseId = null, atlas = null, fileLicense = null } = {}) {
    const ofTemplate = templateLicenseInfo({ licenseId, wording: license });
    const ofFile = fileLicense?.licenseId || fileLicense?.license;
    const own = ofFile || atlas?.licenseId || atlas?.license;
    if (!own) return { ...ofTemplate, of: 'template', note: atlas ? ATLAS_TERMS_NOTE : '' };
    const of = ofFile ? 'file' : 'atlas';
    const described = describeLicense(own);
    if (described.id !== null && described.id === ofTemplate.id) return { ...ofTemplate, of, note: '' };
    return { ...described, caution: licenseCaution(described), of, note: '', template: ofTemplate };
}

/**
 * Every file the site has to hold for the bundled templates: the templates,
 * their companions and the license texts, once each.
 *   [{ path, dest, versionId, size, sha256, … }]   `dest` is relative to public/templates/
 * A file without a pin has no `versionId`.
 */
export function bundledFiles(templates = STANDARD_TEMPLATES) {
    const files = new Map();
    const add = (file, dest) => {
        if (file && !files.has(dest)) files.set(dest, { ...file, dest });
    };
    for (const tpl of templates) {
        add(tpl.source, tpl.filename);
        for (const companion of tpl.companions) add(companion, companion.filename);
        add(tpl.licenseInfo.file, tpl.licenseInfo.file?.filename);
    }
    return [...files.values()];
}

/**
 * Build draggable I/O-menu descriptors — one node per bundled template. The
 * shape matches the `dummyNodes['I/O']` entries in toolAnnotations.js (name /
 * fullName / function / typicalUse / isDummy) so WorkflowMenu renders them
 * through the same path; `templateId` is the extra field the drag handler
 * forwards so the dropped node is pre-bound, and `family` and `kind` are what
 * the menu groups by. The menu shows a name on one line and cuts a long one,
 * so `fullName`, the heading of the tooltip, is the whole name. `links` are
 * the references, which the tooltip shows as links and not in words.
 */
export function getStandardTemplateMenuNodes() {
    return STANDARD_TEMPLATES.map((tpl) => {
        const info = tpl.licenseInfo;
        const cautions = [
            info.caution && ` License: ${info.label}, ${info.caution}.`,
            // An atlas or a file with a license of its own, in a template that asks for more.
            info.template?.caution &&
                ` License of the template it belongs to: ${info.template.label}, ${info.template.caution}.`,
        ];
        return {
            name: tpl.label,
            fullName: tpl.label,
            function: `Reference file ${tpl.filename} (${tpl.modality}, ${tpl.resolution}). Bundled into data/ at export.${cautions.filter(Boolean).join('')}`,
            typicalUse: `Drag onto the canvas and wire to a tool input that expects a ${tpl.family} reference (e.g. ${tpl.use ?? 'FLIRT reference'}).`,
            links: referenceLinks(tpl.references),
            isDummy: true,
            isStandardTemplate: true,
            templateId: tpl.id,
            family: tpl.family,
            kind: tpl.kind,
        };
    });
}

/**
 * The menu nodes in the groups the menu shows: by family in the order the
 * families first appear, then by kind in the order of TEMPLATE_KINDS.
 *   [{ family, count, kinds: [{ kind, label, nodes }] }]
 */
export function groupTemplateMenuNodes(nodes = getStandardTemplateMenuNodes()) {
    const order = (kind) => {
        const index = TEMPLATE_KINDS.findIndex((entry) => entry.id === kind);
        return index === -1 ? TEMPLATE_KINDS.length : index;
    };
    const families = new Map();
    for (const node of nodes) {
        if (!families.has(node.family)) families.set(node.family, new Map());
        const kinds = families.get(node.family);
        if (!kinds.has(node.kind)) kinds.set(node.kind, []);
        kinds.get(node.kind).push(node);
    }
    return [...families].map(([family, kinds]) => ({
        family,
        count: [...kinds.values()].reduce((sum, list) => sum + list.length, 0),
        kinds: [...kinds]
            .sort(([a], [b]) => order(a) - order(b))
            .map(([kind, list]) => ({ kind, label: templateKindLabel(kind), nodes: list })),
    }));
}
