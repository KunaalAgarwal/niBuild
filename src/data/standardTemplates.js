/**
 * Curated registry of standard neuroimaging reference templates.
 *
 * Each entry describes a canonical template variant (MNI152, fsaverage, etc.).
 * The I/O menu offers one draggable node per entry. A dropped node stores
 * only the entry's `id`; every consumer looks the entry up here by that id.
 * At export, each template on the canvas is fetched and staged into the
 * RO-Crate's `additional_inputs/` directory, and the job template input for
 * a wired tool input becomes `{ class: File, path: ../additional_inputs/<filename> }`.
 *
 * Sourcing model:
 *   All files are served from `public/templates/` (same-origin) because
 *   TemplateFlow's S3 bucket sets no Access-Control-Allow-Origin header
 *   and the browser cannot fetch it directly. The `source.url` field
 *   records the upstream provenance and is the URL that
 *   `scripts/downloadStandardTemplates.mjs` pulls from at build time
 *   (Node `fetch` is exempt from CORS). `public/templates/` is gitignored;
 *   `npm run prebuild` re-populates it before each deploy.
 *
 * Adding a new entry: ensure the `filename` is unique across the registry
 * (used as the path inside `additional_inputs/`) and that `license` /
 * `citation` accurately reflect the origin — both flow into the RO-Crate
 * metadata so downstream consumers can attribute correctly. After adding,
 * run `npm run templates:download` to fetch the file locally.
 */

export const STANDARD_TEMPLATES = [
    {
        id: 'mni152_t1_1mm',
        label: 'MNI152 T1 (1 mm)',
        family: 'MNI152',
        modality: 'T1w',
        resolution: '1mm',
        filename: 'MNI152_T1_1mm.nii.gz',
        source: {
            url: 'https://templateflow.s3.amazonaws.com/tpl-MNI152NLin6Asym/tpl-MNI152NLin6Asym_res-01_T1w.nii.gz',
        },
        license: 'PDDL-1.0',
        citation: 'Evans AC et al., NeuroImage (2012) — ICBM 152 Nonlinear Asymmetric template',
    },
    {
        id: 'mni152_t1_1mm_brain',
        label: 'MNI152 T1 (1 mm, brain-extracted)',
        family: 'MNI152',
        modality: 'T1w',
        resolution: '1mm',
        filename: 'MNI152_T1_1mm_brain.nii.gz',
        source: {
            url: 'https://templateflow.s3.amazonaws.com/tpl-MNI152NLin6Asym/tpl-MNI152NLin6Asym_res-01_desc-brain_T1w.nii.gz',
        },
        license: 'PDDL-1.0',
        citation: 'Evans AC et al., NeuroImage (2012) — ICBM 152 Nonlinear Asymmetric template',
    },
    {
        id: 'mni152_t1_2mm',
        label: 'MNI152 T1 (2 mm)',
        family: 'MNI152',
        modality: 'T1w',
        resolution: '2mm',
        filename: 'MNI152_T1_2mm.nii.gz',
        source: {
            url: 'https://templateflow.s3.amazonaws.com/tpl-MNI152NLin6Asym/tpl-MNI152NLin6Asym_res-02_T1w.nii.gz',
        },
        license: 'PDDL-1.0',
        citation: 'Evans AC et al., NeuroImage (2012) — ICBM 152 Nonlinear Asymmetric template',
    },
    {
        id: 'mni152_t1_2mm_brain',
        label: 'MNI152 T1 (2 mm, brain-extracted)',
        family: 'MNI152',
        modality: 'T1w',
        resolution: '2mm',
        filename: 'MNI152_T1_2mm_brain.nii.gz',
        source: {
            url: 'https://templateflow.s3.amazonaws.com/tpl-MNI152NLin6Asym/tpl-MNI152NLin6Asym_res-02_desc-brain_T1w.nii.gz',
        },
        license: 'PDDL-1.0',
        citation: 'Evans AC et al., NeuroImage (2012) — ICBM 152 Nonlinear Asymmetric template',
    },
    {
        id: 'mni152_t1_2mm_brain_mask',
        label: 'MNI152 T1 (2 mm, brain mask)',
        family: 'MNI152',
        modality: 'mask',
        resolution: '2mm',
        filename: 'MNI152_T1_2mm_brain_mask.nii.gz',
        source: {
            url: 'https://templateflow.s3.amazonaws.com/tpl-MNI152NLin6Asym/tpl-MNI152NLin6Asym_res-02_desc-brain_mask.nii.gz',
        },
        license: 'PDDL-1.0',
        citation: 'Evans AC et al., NeuroImage (2012) — ICBM 152 Nonlinear Asymmetric template',
    },
    {
        id: 'mni152_nlin2009casym_t1_1mm',
        label: 'MNI152NLin2009cAsym T1 (1 mm)',
        family: 'MNI152NLin2009cAsym',
        modality: 'T1w',
        resolution: '1mm',
        filename: 'MNI152NLin2009cAsym_T1_1mm.nii.gz',
        source: {
            url: 'https://templateflow.s3.amazonaws.com/tpl-MNI152NLin2009cAsym/tpl-MNI152NLin2009cAsym_res-01_T1w.nii.gz',
        },
        license: 'PDDL-1.0',
        citation: 'Fonov V et al., NeuroImage (2011) — ICBM 152 2009c Nonlinear Asymmetric (fMRIPrep default)',
    },
    {
        id: 'mni152_nlin2009casym_t1_1mm_brain',
        label: 'MNI152NLin2009cAsym T1 (1 mm, brain-extracted)',
        family: 'MNI152NLin2009cAsym',
        modality: 'T1w',
        resolution: '1mm',
        filename: 'MNI152NLin2009cAsym_T1_1mm_brain.nii.gz',
        source: {
            url: 'https://templateflow.s3.amazonaws.com/tpl-MNI152NLin2009cAsym/tpl-MNI152NLin2009cAsym_res-01_desc-brain_T1w.nii.gz',
        },
        license: 'PDDL-1.0',
        citation: 'Fonov V et al., NeuroImage (2011) — ICBM 152 2009c Nonlinear Asymmetric (fMRIPrep default)',
    },
    {
        id: 'fsaverage_pial_lh',
        label: 'fsaverage pial surface (left hemisphere)',
        family: 'fsaverage',
        modality: 'surface',
        resolution: 'fsaverage',
        filename: 'fsaverage_lh.pial.surf.gii',
        source: {
            url: 'https://templateflow.s3.amazonaws.com/tpl-fsaverage/tpl-fsaverage_hemi-L_den-164k_pial.surf.gii',
        },
        license: 'FreeSurfer Software License',
        citation: 'Fischl B, NeuroImage (2012) — FreeSurfer fsaverage template surface',
    },
    {
        id: 'fsaverage_pial_rh',
        label: 'fsaverage pial surface (right hemisphere)',
        family: 'fsaverage',
        modality: 'surface',
        resolution: 'fsaverage',
        filename: 'fsaverage_rh.pial.surf.gii',
        source: {
            url: 'https://templateflow.s3.amazonaws.com/tpl-fsaverage/tpl-fsaverage_hemi-R_den-164k_pial.surf.gii',
        },
        license: 'FreeSurfer Software License',
        citation: 'Fischl B, NeuroImage (2012) — FreeSurfer fsaverage template surface',
    },
];

const TEMPLATES_BY_ID = new Map(STANDARD_TEMPLATES.map((t) => [t.id, t]));

export function getTemplateById(id) {
    return TEMPLATES_BY_ID.get(id) || null;
}

/**
 * Build draggable I/O-menu descriptors — one node per standard template
 * variant. The shape matches the `dummyNodes['I/O']` entries in
 * toolAnnotations.js (name / fullName / function / typicalUse / isDummy)
 * so WorkflowMenu renders them through the same path; `templateId` is the
 * extra field the drag handler forwards so the dropped node is pre-bound.
 */
export function getStandardTemplateMenuNodes() {
    return STANDARD_TEMPLATES.map((tpl) => ({
        name: tpl.label,
        fullName: `Standard Template — ${tpl.family}`,
        function: `Reference file ${tpl.filename} (${tpl.modality}, ${tpl.resolution}). Bundled into additional_inputs/ at export.`,
        typicalUse: `Drag onto the canvas and wire to a tool input that expects a ${tpl.family} reference (e.g. FLIRT reference). ${tpl.citation}`,
        isDummy: true,
        isStandardTemplate: true,
        templateId: tpl.id,
    }));
}
