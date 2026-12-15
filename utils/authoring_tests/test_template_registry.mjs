// Checks of the reference templates niBuild bundles: the registry and its pins,
// the two scripts that keep them (pinning, downloading), what a template node
// offers to a tool input, and what an exported crate holds and says about its
// templates.
//
// Run from the repository root:  node utils/authoring_tests/test_template_registry.mjs
//
// No browser and no connection are needed. TemplateFlow's storage is replaced
// by a stand-in (templateflow_stand_in.mjs), and an export fetches from
// public/, which `npm run templates:download` has to have filled. The app's
// modules that need Vite's constants are loaded through Vite, as
// test_execution.mjs loads them.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import Ajv from 'ajv';
import YAML from 'js-yaml';
import * as prettier from 'prettier';
import { createServer } from 'vite';

import {
    atlasesOfTable,
    buildPins,
    declaredFileFacts,
    describeChanges,
    main as pinMain,
    pinFile,
    sidecarFacts,
    supersededNames,
    templateFacts,
    wantedFiles,
    wantedTemplates,
} from '../../scripts/pinStandardTemplates.mjs';
import { ensureFile, main as downloadMain } from '../../scripts/downloadStandardTemplates.mjs';
import { ask, latestVersions, listVersions } from '../../scripts/lib/templateflowS3.mjs';
import {
    ATLAS_TERMS_NOTE,
    STANDARD_TEMPLATES,
    TEMPLATE_DECLARATIONS,
    bundledFiles,
    describeBundledTemplate,
    getStandardTemplateMenuNodes,
    getTemplateById,
    groupTemplateMenuNodes,
    templateFileLicense,
} from '../../src/data/standardTemplates.js';
import { TEMPLATE_PINS } from '../../src/data/standardTemplatePins.js';
import {
    TEMPLATE_LICENSES,
    describeLicense,
    licenseIdOf,
    templateLicenseInfo,
} from '../../src/data/templateLicenses.js';
import {
    TEMPLATE_CITATIONS,
    TEMPLATEFLOW_DOI,
    citationOf,
    citationText,
    referenceLinks,
    doiOf,
} from '../../src/data/templateReferences.js';
import { licenseTerms, templateSideFiles, templateSummaryLines } from '../../src/utils/templateAttribution.js';
import { fetchTemplateFile, sha256Hex } from '../../src/utils/templateFetch.js';
import {
    TEMPLATE_KINDS,
    TEMPLATEFLOW_BUCKET,
    companionsOf,
    fileNameOfPath,
    isTemplatePath,
    isVersionId,
    parseTemplateFlowName,
    sidecarFactsOf,
    templateExtensions,
    templateFileFacts,
    templateUrl,
} from '../../src/utils/templateflow.js';
import { standInBucket } from './templateflow_stand_in.mjs';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const md5 = (bytes) => createHash('md5').update(bytes).digest('hex');
const HEX64 = /^[0-9a-f]{64}$/;
/** Collects what a script prints. */
const printer = () => {
    const lines = [];
    return { lines, log: (line) => lines.push(String(line)), error: (line) => lines.push(String(line)) };
};
const scratch = mkdtempSync(path.join(os.tmpdir(), 'nibuild-templates-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
let folders = 0;
/** A new, empty folder that is removed with the others when the tests are over. */
const newFolder = () => {
    const folder = path.join(scratch, String(++folders));
    mkdirSync(folder);
    return folder;
};

/* ── The registry ─────────────────────────────────────────────── */

/** The templates of the releases before TemplateFlow 2.0, which saved workspaces, exported crates and agents name. */
const EARLIER = [
    ['mni152_t1_1mm', 'MNI152_T1_1mm.nii.gz'],
    ['mni152_t1_1mm_brain', 'MNI152_T1_1mm_brain.nii.gz'],
    ['mni152_t1_2mm', 'MNI152_T1_2mm.nii.gz'],
    ['mni152_t1_2mm_brain', 'MNI152_T1_2mm_brain.nii.gz'],
    ['mni152_t1_2mm_brain_mask', 'MNI152_T1_2mm_brain_mask.nii.gz'],
    ['mni152_nlin2009casym_t1_1mm', 'MNI152NLin2009cAsym_T1_1mm.nii.gz'],
    ['mni152_nlin2009casym_t1_1mm_brain', 'MNI152NLin2009cAsym_T1_1mm_brain.nii.gz'],
    ['fsaverage_pial_lh', 'fsaverage_lh.pial.surf.gii'],
    ['fsaverage_pial_rh', 'fsaverage_rh.pial.surf.gii'],
];

test('the nine templates of earlier releases keep their ids and their file names', () => {
    for (const [id, filename] of EARLIER) assert.equal(getTemplateById(id)?.filename, filename, id);
    // Every entry added since is called what TemplateFlow calls its file.
    const earlier = new Set(EARLIER.map(([id]) => id));
    for (const tpl of STANDARD_TEMPLATES) {
        if (!earlier.has(tpl.id)) assert.equal(tpl.filename, fileNameOfPath(tpl.source.path), tpl.id);
    }
});

test('ids, labels and file names are unique, and an id can be a workflow input', () => {
    for (const key of ['id', 'label', 'filename']) {
        const values = STANDARD_TEMPLATES.map((tpl) => tpl[key]);
        assert.equal(new Set(values).size, values.length, `${key} is repeated`);
    }
    // The menu finds a dragged node by its label, and the CWL builder names an input by the id.
    for (const tpl of STANDARD_TEMPLATES) assert.match(tpl.id, /^[a-z][a-z0-9_]*$/, tpl.id);
    // No two files of TemplateFlow share a name in public/templates/, nor in a crate.
    const held = new Map(bundledFiles().map((file) => [file.dest, file.path]));
    for (const tpl of STANDARD_TEMPLATES) {
        assert.equal(held.get(tpl.filename), tpl.source.path, tpl.id);
        for (const companion of tpl.companions) assert.equal(held.get(companion.filename), companion.path, tpl.id);
        const text = tpl.licenseInfo.file;
        if (text) assert.equal(held.get(text.filename), text.path, tpl.id);
    }
});

test('every file the site holds is pinned to one version, and the pins hold no other file', () => {
    const files = bundledFiles();
    for (const file of files) {
        assert.ok(isTemplatePath(file.path), file.path);
        assert.ok(isVersionId(file.versionId), `${file.path} has no version id`);
        assert.ok(Number.isInteger(file.size) && file.size > 0, `${file.path} has no size`);
        assert.match(file.sha256, HEX64, file.path);
        assert.match(file.etag, /^[0-9a-f]{32}$/, file.path);
        assert.ok(!Number.isNaN(Date.parse(file.lastModified)), file.path);
        // A development server hands the app the unpacked image, so that is pinned too.
        if (file.path.endsWith('.gz')) assert.match(file.contentSha256, HEX64, file.path);
        else assert.equal(file.contentSha256, undefined, file.path);
        assert.equal(file.url, `${TEMPLATEFLOW_BUCKET}/${file.path}?versionId=${file.versionId}`);
    }
    assert.deepEqual(files.map((file) => file.path).sort(), Object.keys(TEMPLATE_PINS.files).sort());
    assert.deepEqual(Object.keys(TEMPLATE_PINS.templates).sort(), wantedTemplates(TEMPLATE_DECLARATIONS));
    assert.equal(TEMPLATE_PINS.bucket, TEMPLATEFLOW_BUCKET);
});

test('an entry says what its file is, and offers the extensions of that file', () => {
    const kinds = TEMPLATE_KINDS.map((kind) => kind.id);
    /** What a file is, by the last part of its name. A surface is named by which surface it is. */
    const kindOfSuffix = { T1w: 'image', mask: 'mask', probseg: 'probseg', dseg: 'atlas', sphere: 'sphere' };
    for (const tpl of STANDARD_TEMPLATES) {
        assert.ok(kinds.includes(tpl.kind), `${tpl.id}: ${tpl.kind}`);
        assert.equal(tpl.source.path.split('/')[0], `tpl-${tpl.template}`);
        // The name in a crate ends as TemplateFlow's file does, so the node offers what the file is.
        assert.deepEqual(tpl.extensions, templateExtensions(tpl.source.path), tpl.id);
        assert.ok(tpl.filename.endsWith(tpl.extensions[0]), tpl.id);
        assert.ok(['.nii.gz', '.surf.gii', '.shape.gii', '.label.gii'].includes(tpl.extensions[0]), tpl.id);
        const { suffix, extension } = parseTemplateFlowName(tpl.source.path);
        const expected =
            extension === '.shape.gii'
                ? 'surface-data'
                : (kindOfSuffix[suffix] ?? (extension === '.surf.gii' ? 'surface' : null));
        assert.equal(tpl.kind, expected, tpl.id);
        // A file of an atlas is listed as one, and no other file is.
        assert.equal(tpl.kind === 'atlas', tpl.atlas !== null, tpl.id);
    }
    for (const [name, extensions] of [
        ['tpl-fsLR_hemi-L_den-32k_sphere.surf.gii', ['.surf.gii', '.gii']],
        ['tpl-fsLR_hemi-L_den-32k_desc-nomedialwall_dparc.label.gii', ['.label.gii', '.gii']],
        ['tpl-fsLR_hemi-L_den-32k_desc-vaavg_midthickness.shape.gii', ['.shape.gii', '.gii']],
        ['x.func.gii', ['.func.gii', '.gii']],
        ['x.gii', ['.gii']],
        ['tpl-X_res-1_T1w.NII.GZ', ['.nii.gz']],
        ['x.nii', ['.nii']],
        ['tpl-X_from-Y_mode-image_xfm.h5', ['.h5']],
        ['tpl-X_atlas-A_dseg.tsv', ['.tsv']],
        ['x.mgz', ['.mgz']],
        ['x.weird', ['.weird']],
        ['LICENSE', []],
    ]) {
        assert.deepEqual(templateExtensions(name), extensions, name);
    }
});

test('an entry carries the license and the references TemplateFlow publishes for its file, not ones written by hand', () => {
    const count = { template: 0, atlas: 0, file: 0 };
    for (const tpl of STANDARD_TEMPLATES) {
        const published = TEMPLATE_PINS.templates[tpl.template];
        const info = tpl.licenseInfo;
        assert.ok(Object.hasOwn(TEMPLATE_LICENSES, info.id), `${tpl.id}: ${info.id} is not a license of the table`);
        assert.equal(tpl.license, info.id);
        assert.equal(tpl.templateName, published.name);
        assert.equal(tpl.citation, citationText(tpl.references));
        assert.doesNotMatch(JSON.stringify(tpl), /PDDL/);
        count[info.of] += 1;

        // Whose license it is: the file's own where a sidecar names one, else its atlas's, else the template's.
        const sidecar = sidecarFactsOf(tpl.source.path.slice(tpl.source.path.indexOf('/') + 1), published.sidecars);
        const atlas = tpl.atlas ? published.atlases[tpl.atlas.id] : null;
        const own = sidecar.license?.licenseId ?? atlas?.licenseId ?? null;
        assert.equal(info.of, sidecar.license ? 'file' : atlas ? 'atlas' : 'template', tpl.id);
        assert.equal(info.id, own ?? published.licenseId, tpl.id);
        // The references: the file's own, its atlas's and its template's, each once.
        assert.deepEqual(
            tpl.references,
            [...new Set([...sidecar.references, ...(atlas?.references ?? []), ...published.references])],
            tpl.id,
        );
        // The text: the template's LICENSE under the template's license, else the one published for that license.
        if (own === null || own === published.licenseId) {
            assert.equal('template' in info, false, tpl.id);
            assert.equal(info.file.path, published.licenseFile, tpl.id);
            assert.equal(info.file.filename, `licenses/${tpl.template}.txt`, tpl.id);
        } else {
            assert.equal(info.template.id, published.licenseId, tpl.id);
            const text = published.licenseTexts?.[own];
            if (text) {
                assert.equal(info.file.path, text, tpl.id);
                assert.equal(info.file.filename, `licenses/${tpl.template}_${own}.txt`, tpl.id);
            } else assert.equal(info.file, null, tpl.id);
        }
        if (info.file) assert.match(info.file.sha256, HEX64, tpl.id);
    }
    assert.deepEqual(count, { template: 42, atlas: 76, file: 4 });

    // The set FSL distributes: free for non-commercial use only.
    const fsl = getTemplateById('mni152_t1_2mm').licenseInfo;
    assert.deepEqual([fsl.id, fsl.of, fsl.commercial], ['LicenseRef-FMRIB-FSL', 'template', false]);
    assert.equal(fsl.caution, 'non-commercial use only');
    // The MNI's own notice: any use, the notice stays with copies.
    const mni = getTemplateById('mni152_nlin2009casym_t1_1mm').licenseInfo;
    assert.deepEqual([mni.id, mni.commercial, mni.caution], ['LicenseRef-HPND-MNI', true, '']);

    // An atlas has a license of its own, and the one of the template it is drawn in is kept beside it.
    const schaefer = getTemplateById('mni152_schaefer_400_7n_2mm');
    assert.deepEqual(schaefer.atlas, {
        id: 'Schaefer2018',
        name: TEMPLATE_PINS.templates.MNI152NLin6Asym.atlases.Schaefer2018.name,
        license: 'MIT',
        licenseId: 'MIT',
    });
    assert.deepEqual(
        [schaefer.license, schaefer.licenseInfo.of, schaefer.licenseInfo.commercial, schaefer.licenseInfo.caution],
        ['MIT', 'atlas', true, ''],
    );
    assert.equal(schaefer.licenseInfo.file.filename, 'licenses/MNI152NLin6Asym_MIT.txt');
    assert.deepEqual(
        [schaefer.licenseInfo.template.id, schaefer.licenseInfo.template.caution],
        ['LicenseRef-FMRIB-FSL', 'non-commercial use only'],
    );
    assert.equal(schaefer.references[0], 'https://doi.org/10.1093/cercor/bhx179');
    assert.match(schaefer.citation, /^Schaefer A, .*Cerebral Cortex 28\(9\):3095–3114 \(2018\)/);
    // The Harvard-Oxford atlases: TemplateFlow names their license and publishes no text of it.
    const harvard = getTemplateById('mni152_nlin2009casym_harvard_oxford_cortical_2mm');
    assert.deepEqual(
        [harvard.license, harvard.licenseInfo.of, harvard.licenseInfo.file, harvard.licenseInfo.template.id],
        ['CC-BY-SA-4.0', 'atlas', null, 'LicenseRef-HPND-MNI'],
    );
    // A file whose own sidecar names a license: its license, and the template's beside it.
    for (const id of [
        'fsaverage_std_sphere_lh',
        'fsaverage_std_sphere_rh',
        'fsaverage_vertex_areas_lh',
        'fsaverage_vertex_areas_rh',
    ]) {
        const info = getTemplateById(id).licenseInfo;
        assert.deepEqual(
            [info.id, info.of, info.template.id, info.file.filename],
            [
                'LicenseRef-HCPpipelines',
                'file',
                'LicenseRef-FreeSurfer',
                'licenses/fsaverage_LicenseRef-HCPpipelines.txt',
            ],
            id,
        );
    }
    assert.equal(getTemplateById('fsaverage_sphere_lh').licenseInfo.of, 'template');

    // fsaverage is cited by the paper TemplateFlow lists for it.
    const fsaverage = getTemplateById('fsaverage_pial_lh');
    assert.match(
        fsaverage.citation,
        /Fischl B, Sereno MI, Tootell RBH, Dale AM\..*Human Brain Mapping 8\(4\):272–284 \(1999\)/,
    );
    assert.doesNotMatch(fsaverage.citation, /2012/);
});

test('a reference is shown in words where its record was looked up, and as its link otherwise', () => {
    assert.equal(doiOf('https://doi.org/10.1016/j.neuroimage.2012.01.024'), '10.1016/j.neuroimage.2012.01.024');
    assert.equal(doiOf('http://dx.doi.org/10.1093/CERCOR/BHX179'), '10.1093/cercor/bhx179');
    assert.equal(doiOf('doi:10.1093/cercor/bhx179'), '10.1093/cercor/bhx179');
    // TemplateFlow writes this one with its brackets escaped.
    assert.equal(
        doiOf('https://doi.org/10.1002/(SICI)1097-0193(1999)8:4%3C272::AID-HBM10%3E3.0.CO;2-4'),
        '10.1002/(sici)1097-0193(1999)8:4<272::aid-hbm10>3.0.co;2-4',
    );
    assert.equal(doiOf('https://doi.org/10.1000/a%zz'), '10.1000/a%zz');
    assert.equal(doiOf('https://fsl.fmrib.ox.ac.uk/fsl/fslwiki/Atlases'), null);
    assert.equal(doiOf(undefined), null);
    assert.match(citationOf('https://doi.org/10.1016/j.neuroimage.2012.01.024'), /^Evans AC, .*NeuroImage 62\(2\)/);
    assert.equal(citationOf('https://doi.org/10.9999/not-looked-up'), 'https://doi.org/10.9999/not-looked-up');
    assert.equal(citationText([]), '');
    assert.ok(Object.hasOwn(TEMPLATE_CITATIONS, TEMPLATEFLOW_DOI));
    for (const doi of Object.keys(TEMPLATE_CITATIONS)) assert.equal(doi, doi.toLowerCase());
});

test('a tooltip gets each reference as a link with a short name, and no citation in words', () => {
    const fsl = 'https://fsl.fmrib.ox.ac.uk/fsl/fslwiki/Atlases';
    const long =
        'https://github.com/ThomasYeoLab/CBIG/tree/634f676630929a71297852d01dd92a287103e861/stable_projects/brain_parcellation/Schaefer2018_LocalGlobal';
    assert.deepEqual(
        referenceLinks([
            'https://doi.org/10.1093/cercor/bhx179',
            'https://doi.org/10.9999/Not-Looked-Up',
            fsl,
            long,
            'https://www.example.org/',
        ]),
        [
            // A paper whose record was looked up: first author and year, the citation in words on hover.
            {
                label: 'Schaefer et al. 2018',
                url: 'https://doi.org/10.1093/cercor/bhx179',
                title: TEMPLATE_CITATIONS['10.1093/cercor/bhx179'],
            },
            {
                label: 'doi:10.9999/not-looked-up',
                url: 'https://doi.org/10.9999/Not-Looked-Up',
                title: 'https://doi.org/10.9999/Not-Looked-Up',
            },
            { label: 'fsl.fmrib.ox.ac.uk/fsl/fslwiki/Atlases', url: fsl, title: fsl },
            { label: 'github.com/ThomasYeoLab/CBIG/tree/634f67…', url: long, title: long },
            { label: 'example.org', url: 'https://www.example.org/', title: 'https://www.example.org/' },
        ],
    );
    // A DOI written without its address still gets one; anything that is no web address is plain text.
    assert.deepEqual(
        referenceLinks(['doi:10.1093/cercor/bhx179', 'a book of 1999', 'javascript:alert(1)']).map((link) => link.url),
        ['https://doi.org/10.1093/cercor/bhx179', null, null],
    );
    assert.deepEqual(referenceLinks(), []);
    // Every paper of the table gets a name of its own kind, and every reference of a template is a link.
    for (const [doi, words] of Object.entries(TEMPLATE_CITATIONS)) {
        const [link] = referenceLinks([`https://doi.org/${doi}`]);
        assert.match(link.label, /^\S.* et al\. \d{4}$/, doi);
        assert.ok(words.startsWith(link.label.split(' et al.')[0]), doi);
    }
    for (const tpl of STANDARD_TEMPLATES) {
        const links = referenceLinks(tpl.references);
        assert.equal(links.length, tpl.references.length, tpl.id);
        for (const link of links) assert.match(link.url, /^https?:\/\//, tpl.id);
    }
});

test('the menu lists one node per template, by family and then by what the file is', () => {
    const nodes = getStandardTemplateMenuNodes();
    assert.deepEqual(
        nodes.map((node) => node.templateId),
        STANDARD_TEMPLATES.map((tpl) => tpl.id),
    );
    for (const node of nodes) {
        assert.equal(node.isDummy, true);
        assert.equal(node.isStandardTemplate, true);
        assert.equal(node.name, getTemplateById(node.templateId).label);
    }
    const groups = groupTemplateMenuNodes(nodes);
    assert.deepEqual(
        groups.map((group) => [group.family, group.count, group.kinds.map((kind) => [kind.label, kind.nodes.length])]),
        [
            [
                'MNI152',
                45,
                [
                    ['Images', 4],
                    ['Masks', 3],
                    ['Atlases and segmentations', 38],
                ],
            ],
            [
                'MNI152NLin2009cAsym',
                47,
                [
                    ['Images', 4],
                    ['Masks', 4],
                    ['Probability maps', 1],
                    ['Atlases and segmentations', 38],
                ],
            ],
            [
                'fsaverage',
                12,
                [
                    ['Surfaces', 6],
                    ['Spheres', 4],
                    ['Surface data', 2],
                ],
            ],
            [
                'OASIS30ANTs',
                4,
                [
                    ['Images', 1],
                    ['Masks', 2],
                    ['Probability maps', 1],
                ],
            ],
            [
                'fsLR',
                14,
                [
                    ['Masks', 2],
                    ['Surfaces', 6],
                    ['Spheres', 4],
                    ['Surface data', 2],
                ],
            ],
        ],
    );
    // Kinds come in the order of TEMPLATE_KINDS whatever the order of the entries; one that is not listed comes last.
    const mixed = groupTemplateMenuNodes([
        { family: 'A', kind: 'zzz', templateId: '1' },
        { family: 'A', kind: 'sphere', templateId: '2' },
        { family: 'B', kind: 'mask', templateId: '3' },
        { family: 'A', kind: 'image', templateId: '4' },
        { family: 'A', kind: 'sphere', templateId: '5' },
    ]);
    assert.deepEqual(
        mixed.map((group) => [
            group.family,
            group.kinds.map((kind) => [kind.label, kind.nodes.map((n) => n.templateId)]),
        ]),
        [
            [
                'A',
                [
                    ['Images', ['4']],
                    ['Spheres', ['2', '5']],
                    ['zzz', ['1']],
                ],
            ],
            ['B', [['Masks', ['3']]]],
        ],
    );
    // Who may not use a file reads it before dragging the node.
    const menu = (templateId) => nodes.find((node) => node.templateId === templateId);
    assert.match(menu('mni152_t1_1mm').function, / License: FSL license, non-commercial use only\.$/);
    assert.doesNotMatch(menu('mni152_nlin2009casym_t1_1mm').function, /License/);
    // An atlas that anyone may use, drawn in a template that not everyone may: the template's terms are said.
    const atlas = menu('mni152_schaefer_400_7n_2mm').function;
    assert.match(atlas, / License of the template it belongs to: FSL license, non-commercial use only\.$/);
    assert.doesNotMatch(atlas, / License: /);
    assert.doesNotMatch(menu('mni152_nlin2009casym_schaefer_400_7n_2mm').function, /License/);
    // What a file is wired to is said for the files that are no registration reference.
    assert.match(menu('mni152_t1_2mm').typicalUse, /\(e\.g\. FLIRT reference\)/);
    assert.match(menu('mni152_schaefer_400_7n_2mm').typicalUse, /\(e\.g\. the label input of fslmeants\)/);
    assert.match(menu('fslr_32k_sphere_lh').typicalUse, /a fsLR reference \(e\.g\. the sphere, area surface and /);
    // The menu cuts a long name, so the tooltip is headed by the whole name; the
    // references are links there, not citations in words.
    for (const node of nodes) {
        const tpl = getTemplateById(node.templateId);
        assert.equal(node.fullName, tpl.label, node.templateId);
        assert.deepEqual(node.links, referenceLinks(tpl.references), node.templateId);
        assert.match(
            node.typicalUse,
            /^Drag onto the canvas and wire to a tool input that expects a .* reference \(e\.g\. .*\)\.$/,
        );
    }
});

test('a template node is looked up by the id it stores', () => {
    assert.equal(getTemplateById('fsaverage_pial_rh').filename, 'fsaverage_rh.pial.surf.gii');
    assert.equal(getTemplateById('mni152_t1_2mm').id, 'mni152_t1_2mm');
    for (const id of [null, undefined, '', 'nope', '__proto__', 'constructor', 7, {}]) {
        assert.equal(getTemplateById(id), null, String(id));
    }
});

/* ── Addresses ────────────────────────────────────────────────── */

test('an address is built from a path inside a template folder and a version id, and from nothing else', () => {
    assert.equal(
        templateUrl('tpl-MNI152NLin6Asym/tpl-MNI152NLin6Asym_res-02_T1w.nii.gz', 'EMMiAUjWVfcEJPWZlRP_AUwXIzFEI0NL'),
        'https://templateflow.s3.amazonaws.com/tpl-MNI152NLin6Asym/tpl-MNI152NLin6Asym_res-02_T1w.nii.gz?versionId=EMMiAUjWVfcEJPWZlRP_AUwXIzFEI0NL',
    );
    assert.equal(templateUrl('tpl-fsLR/a+b.gii'), 'https://templateflow.s3.amazonaws.com/tpl-fsLR/a%2Bb.gii');
    assert.equal(
        templateUrl('tpl-X/sub/file.h5', 'a.b_c-d'),
        'https://templateflow.s3.amazonaws.com/tpl-X/sub/file.h5?versionId=a.b_c-d',
    );
    for (const bad of [
        'https://evil.example/tpl-X/file.nii.gz',
        '//evil.example/tpl-X/file',
        'tpl-X',
        'tpl-X/',
        'tpl-X//file',
        'tpl-X/../tpl-Y/file',
        'tpl-X/a..b',
        '../tpl-X/file',
        '/tpl-X/file',
        'tpl-X/.renames.tsv',
        'tpl-X/file?versionId=1',
        'tpl-X/file#x',
        'tpl-X/fi le',
        'tpl-X/file\n',
        'tpl-X\\file',
        'tpl-/file',
        'TPL-X/file',
        'other/file',
        `tpl-X/${'a'.repeat(512)}`,
        '',
        null,
        undefined,
        42,
        ['tpl-X/file'],
    ]) {
        assert.equal(isTemplatePath(bad), false, String(bad));
        assert.throws(() => templateUrl(bad, 'v1'), /Not a TemplateFlow file path/, String(bad));
    }
    for (const bad of ['', 'a b', 'a&b=c', 'a/b', 'a?b', 'a#b', 'a%20', 'x'.repeat(129), 7, {}]) {
        assert.equal(isVersionId(bad), false, String(bad));
        assert.throws(() => templateUrl('tpl-X/file', bad), /Not a TemplateFlow version id/, String(bad));
    }
    assert.equal(isVersionId('x'.repeat(128)), true);
});

/* ── What a file name says ────────────────────────────────────── */

test('a name is read as TemplateFlow builds it: template, parts, suffix and extension', () => {
    assert.deepEqual(parseTemplateFlowName('tpl-fsLR_hemi-L_den-32k_sphere.surf.gii'), {
        template: 'fsLR',
        entities: { hemi: 'L', den: '32k' },
        suffix: 'sphere',
        extension: '.surf.gii',
    });
    // A path is read by its file name; the parts keep the order of the name.
    const cohort = parseTemplateFlowName('tpl-MNIInfant/cohort-1/tpl-MNIInfant_cohort-1_res-2_T1w.nii.gz');
    assert.deepEqual(Object.entries(cohort.entities), [
        ['cohort', '1'],
        ['res', '2'],
    ]);
    assert.equal(cohort.suffix, 'T1w');
    assert.equal(cohort.extension, '.nii.gz');
    // No parts at all, and a value with a plus sign.
    assert.deepEqual(parseTemplateFlowName('tpl-SUIT_flat.surf.gii').entities, {});
    assert.equal(parseTemplateFlowName('tpl-A_from-MNIInfant+10_mode-image_xfm.h5').entities.from, 'MNIInfant+10');
    assert.equal(parseTemplateFlowName('tpl-A_res-1_T1w.NII.GZ').extension, '.nii.gz');
    for (const name of [
        'template_description.json',
        'LICENSE',
        'tpl-A.nii.gz',
        'tpl-A_T1w',
        'tpl-A_seg-aparc.tsv', // ends in a part, not in a suffix
        'tpl-A_res-1_T1w.nii.gz.bak/', // a folder
        'sub-01_T1w.nii.gz',
        'tpl-A_res 1_T1w.nii.gz',
        '',
        null,
        7,
    ]) {
        assert.equal(parseTemplateFlowName(name), null, String(name));
    }
    // Every bundled file and every file that goes along with one has a name that is read.
    for (const tpl of STANDARD_TEMPLATES) {
        assert.equal(parseTemplateFlowName(tpl.source.path)?.template, tpl.template, tpl.id);
        for (const companion of tpl.companions) assert.ok(parseTemplateFlowName(companion.path), companion.path);
    }
});

test('the sidecars of a file are the tables and JSON files whose name parts are all in its name', () => {
    const names = [
        'tpl-A_atlas-X_dseg.tsv',
        'tpl-A_atlas-X_dseg.json',
        'tpl-A_atlas-X_seg-17n_dseg.tsv',
        'tpl-A_atlas-Y_dseg.tsv',
        'tpl-A_atlas-X_probseg.tsv',
        'tpl-A_dseg.tsv',
        'tpl-A_cohorts.tsv',
        'tpl-A_seg-aparc.tsv',
        'tpl-A_atlas-X_seg-17n_res-1_dseg.nii.gz',
        'tpl-A_atlas-X_seg-7n_res-1_dseg.nii.gz',
        'cohort-1/tpl-A_cohort-1_res-1_T1w.nii.gz',
        'cohort-1/tpl-A_cohort-1_T1w.json',
        'cohort-2/tpl-A_res-1_T1w.json',
        'tpl-A_T1w.json',
    ];
    assert.deepEqual(companionsOf('tpl-A_atlas-X_seg-17n_res-1_dseg.nii.gz', names), [
        'tpl-A_atlas-X_dseg.tsv',
        'tpl-A_atlas-X_dseg.json',
        'tpl-A_atlas-X_seg-17n_dseg.tsv',
        'tpl-A_dseg.tsv',
    ]);
    assert.deepEqual(companionsOf('tpl-A_atlas-X_seg-7n_res-1_dseg.nii.gz', names), [
        'tpl-A_atlas-X_dseg.tsv',
        'tpl-A_atlas-X_dseg.json',
        'tpl-A_dseg.tsv',
    ]);
    // A sidecar describes the files of its own folder and of the folders inside it, and of no other folder.
    assert.deepEqual(companionsOf('cohort-1/tpl-A_cohort-1_res-1_T1w.nii.gz', names), [
        'cohort-1/tpl-A_cohort-1_T1w.json',
        'tpl-A_T1w.json',
    ]);
    // A sidecar has none itself, nor has a name that cannot be read.
    assert.deepEqual(companionsOf('tpl-A_atlas-X_dseg.tsv', names), []);
    assert.deepEqual(companionsOf('README.md', names), []);
    // What an entry declares to go along with its file describes that file.
    for (const tpl of STANDARD_TEMPLATES) {
        const inFolder = (file) => file.slice(file.indexOf('/') + 1);
        const declared = tpl.companions.map((companion) => inFolder(companion.path));
        assert.deepEqual(companionsOf(inFolder(tpl.source.path), declared), declared, tpl.id);
    }
});

test('what the sidecars say of a file is taken from the one that names the most of its name', () => {
    const sidecars = {
        'tpl-A_sphere.json': { license: 'CC0-1.0', licenseId: 'CC0-1.0', references: ['https://a.example/general'] },
        'tpl-A_den-164k_desc-std_sphere.json': { license: 'MIT', licenseId: 'MIT', references: [] },
        'tpl-A_den-32k_sphere.json': { license: null, licenseId: null, references: ['https://a.example/32k'] },
        'tpl-A_midthickness.json': { license: 'LicenseRef-Other', licenseId: 'LicenseRef-Other', references: [] },
    };
    // The more specific sidecar names the license; the references come from the one that has any.
    assert.deepEqual(sidecarFactsOf('tpl-A_hemi-L_den-164k_desc-std_sphere.surf.gii', sidecars), {
        license: { license: 'MIT', licenseId: 'MIT' },
        references: ['https://a.example/general'],
    });
    // The specific one names no license, so the general one does.
    assert.deepEqual(sidecarFactsOf('tpl-A_hemi-L_den-32k_sphere.surf.gii', sidecars), {
        license: { license: 'CC0-1.0', licenseId: 'CC0-1.0' },
        references: ['https://a.example/32k'],
    });
    // A wording that is no identifier is still a license of the file's own.
    assert.deepEqual(
        sidecarFactsOf('tpl-A_T1w.nii.gz', {
            'tpl-A_T1w.json': { license: 'Ask the authors', licenseId: null, references: [] },
        }).license,
        { license: 'Ask the authors', licenseId: null },
    );
    // A file that no sidecar describes, and a template that has none.
    const nothing = { license: null, references: [] };
    assert.deepEqual(sidecarFactsOf('tpl-A_hemi-L_den-32k_pial.surf.gii', sidecars), nothing);
    for (const none of [undefined, null, {}, 'text']) {
        assert.deepEqual(sidecarFactsOf('tpl-A_hemi-L_sphere.surf.gii', none), nothing, String(none));
    }
});

test('what TemplateFlow says of one file is put together from its template, its atlas and its sidecars', () => {
    const template = {
        licenseId: 'LicenseRef-Mine',
        licenseFile: 'tpl-A/LICENSE',
        references: ['https://a.example/template', 'https://a.example/shared'],
        atlases: {
            Parc: {
                name: 'The Parc atlas',
                license: 'MIT',
                licenseId: 'MIT',
                references: ['https://a.example/parc', 'https://a.example/shared'],
            },
            Same: { name: 'Same', license: 'LicenseRef-Mine', licenseId: 'LicenseRef-Mine', references: [] },
            Untold: { name: 'Untold', license: null, licenseId: null, references: [] },
            Textless: { name: 'Textless', license: 'CC-BY-SA-4.0', licenseId: 'CC-BY-SA-4.0', references: [] },
        },
        sidecars: {
            'tpl-A_desc-std_sphere.json': {
                license: 'CC0-1.0',
                licenseId: 'CC0-1.0',
                references: ['https://a.example/sphere'],
            },
        },
        licenseTexts: { MIT: 'tpl-A/docs/licenses/MIT.txt', 'CC0-1.0': 'tpl-A/docs/licenses/CC0-1.0.txt' },
    };
    // A file of the template and of nothing else.
    assert.deepEqual(templateFileFacts(template, 'tpl-A_res-1_T1w.nii.gz'), {
        atlas: null,
        fileLicense: null,
        licenseText: 'tpl-A/LICENSE',
        references: ['https://a.example/template', 'https://a.example/shared'],
    });
    // A file of an atlas with a license and a published text of its own. Its references come first, each once.
    assert.deepEqual(templateFileFacts(template, 'tpl-A_atlas-Parc_res-1_dseg.nii.gz'), {
        atlas: { id: 'Parc', name: 'The Parc atlas', license: 'MIT', licenseId: 'MIT' },
        fileLicense: null,
        licenseText: 'tpl-A/docs/licenses/MIT.txt',
        references: ['https://a.example/parc', 'https://a.example/shared', 'https://a.example/template'],
    });
    // An atlas under the template's license goes with the template's text; one whose license has no text, with none.
    assert.equal(templateFileFacts(template, 'tpl-A_atlas-Same_dseg.nii.gz').licenseText, 'tpl-A/LICENSE');
    assert.equal(templateFileFacts(template, 'tpl-A_atlas-Textless_dseg.nii.gz').licenseText, null);
    // An atlas the table gives no terms for, and one it does not list: the template's text, the atlas by its id.
    assert.equal(templateFileFacts(template, 'tpl-A_atlas-Untold_dseg.nii.gz').licenseText, 'tpl-A/LICENSE');
    assert.deepEqual(templateFileFacts(template, 'tpl-A_atlas-Unlisted_dseg.nii.gz'), {
        atlas: { id: 'Unlisted', name: null, license: null, licenseId: null },
        fileLicense: null,
        licenseText: 'tpl-A/LICENSE',
        references: ['https://a.example/template', 'https://a.example/shared'],
    });
    assert.equal(templateFileFacts(template, 'tpl-A_atlas-constructor_dseg.nii.gz').atlas.name, null);
    // A file whose sidecar names a license: that license's text, and the sidecar's references first.
    assert.deepEqual(templateFileFacts(template, 'tpl-A_hemi-L_desc-std_sphere.surf.gii'), {
        atlas: null,
        fileLicense: { license: 'CC0-1.0', licenseId: 'CC0-1.0' },
        licenseText: 'tpl-A/docs/licenses/CC0-1.0.txt',
        references: ['https://a.example/sphere', 'https://a.example/template', 'https://a.example/shared'],
    });
    // A template of which nothing is known.
    assert.deepEqual(templateFileFacts({}, 'tpl-A_res-1_T1w.nii.gz'), {
        atlas: null,
        fileLicense: null,
        licenseText: null,
        references: [],
    });
});

/* ── Licenses ─────────────────────────────────────────────────── */

test('a license is read from a template as an identifier, or left unnamed', () => {
    assert.equal(licenseIdOf('CC0-1.0'), 'CC0-1.0');
    assert.equal(licenseIdOf(' LicenseRef-HPND-MNI '), 'LicenseRef-HPND-MNI');
    // An identifier the table does not hold yet is kept as it is.
    assert.equal(licenseIdOf('Apache-2.0'), 'Apache-2.0');
    assert.equal(licenseIdOf('LicenseRef-Something'), 'LicenseRef-Something');
    // What the templates of TemplateFlow 1.x say.
    for (const wording of ['See LICENSE file', 'see license', '', null, undefined, 42, 'Custom']) {
        assert.equal(licenseIdOf(wording), null, String(wording));
    }
    // The license file of a template can name the license in its first lines.
    assert.equal(licenseIdOf('See LICENSE file', 'SPDX-License-Identifier: CC-BY-4.0\n\nText'), 'CC-BY-4.0');
    assert.equal(licenseIdOf('See LICENSE file', 'Copyright (C) 1993–2009 Louis Collins'), null);
    assert.equal(licenseIdOf('See LICENSE file', 'SPDX-License-Identifier: not an id'), null);
    // A named license wins over the file.
    assert.equal(licenseIdOf('CC0-1.0', 'SPDX-License-Identifier: MIT'), 'CC0-1.0');
});

test('what a license allows is said for the ones of the table, and not guessed for any other', () => {
    for (const [id, entry] of Object.entries(TEMPLATE_LICENSES)) {
        assert.ok(entry.label, id);
        assert.ok([true, false, null].includes(entry.commercial), id);
        assert.equal(typeof entry.derivatives, 'boolean', id);
        // A license that is not on spdx.org is summed up in a sentence.
        if (id.startsWith('LicenseRef-')) assert.ok(entry.summary, `${id} has no summary`);
        if (entry.url !== null) assert.match(entry.url, /^https:\/\//, id);
        assert.equal(describeLicense(id).id, id);
    }

    assert.deepEqual(describeLicense('Apache-2.0'), {
        id: 'Apache-2.0',
        label: 'Apache-2.0',
        url: 'https://spdx.org/licenses/Apache-2.0.html',
        commercial: null,
        derivatives: null,
        summary: '',
    });
    assert.equal(describeLicense('LicenseRef-Other').url, null);
    // A wording is not an identifier.
    assert.deepEqual(describeLicense('See LICENSE file'), {
        id: null,
        label: 'See LICENSE file',
        url: null,
        commercial: null,
        derivatives: null,
        summary: '',
    });
    for (const nothing of [null, undefined, '', '  ', 7, '__proto__', 'constructor']) {
        const described = describeLicense(nothing);
        assert.equal(described.id, null, String(nothing));
        assert.equal(described.commercial, null, String(nothing));
    }

    // The identifier a template publishes wins over its wording; a wording stays a wording.
    assert.deepEqual(
        (({ id, caution }) => ({ id, caution }))(templateLicenseInfo({ licenseId: 'CC0-1.0', wording: 'Public' })),
        { id: 'CC0-1.0', caution: '' },
    );
    assert.deepEqual(
        (({ id, caution }) => ({ id, caution }))(
            templateLicenseInfo({ licenseId: 'LicenseRef-FMRIB-FSL', wording: 'See LICENSE file' }),
        ),
        { id: 'LicenseRef-FMRIB-FSL', caution: 'non-commercial use only' },
    );
    const unnamed = templateLicenseInfo({ licenseId: null, wording: 'See LICENSE file' });
    assert.deepEqual([unnamed.id, unnamed.label, unnamed.caution], [null, 'See LICENSE file', '']);
    assert.equal(Object.hasOwn(unnamed, 'provisional'), false);
    assert.equal(templateLicenseInfo().id, null);
    assert.equal(
        templateLicenseInfo({ licenseId: 'LicenseRef-D99' }).caution,
        'no changed or shared copies without the authors’ consent',
    );
});

test('a file is under the license its own sidecar names, else its atlas’s, else its template’s', () => {
    const template = { license: 'CC0-1.0', licenseId: 'CC0-1.0' };
    // A file of the template and of nothing else.
    const plain = templateFileLicense(template);
    assert.deepEqual([plain.id, plain.of, plain.note], ['CC0-1.0', 'template', '']);
    assert.equal('template' in plain, false);

    // An atlas with terms of its own: its license, and the template's kept beside it.
    const own = templateFileLicense({
        ...template,
        atlas: { id: 'D99', name: 'D99 digital atlas', license: 'LicenseRef-D99', licenseId: 'LicenseRef-D99' },
    });
    assert.deepEqual([own.id, own.of, own.label, own.note], ['LicenseRef-D99', 'atlas', 'D99 terms', '']);
    assert.equal(own.caution, 'no changed or shared copies without the authors’ consent');
    assert.equal(own.template.id, 'CC0-1.0');
    // An atlas under the license of its template: one license, and no second one beside it.
    const same = templateFileLicense({ ...template, atlas: { id: 'D99', license: 'CC0-1.0', licenseId: 'CC0-1.0' } });
    assert.deepEqual([same.id, same.of, same.note], ['CC0-1.0', 'atlas', '']);
    assert.equal('template' in same, false);
    // An atlas for which TemplateFlow publishes no terms: the template's license, and a note that says so.
    const untold = templateFileLicense({ ...template, atlas: { id: 'D99', license: null, licenseId: null } });
    assert.deepEqual([untold.id, untold.of, untold.note], ['CC0-1.0', 'template', ATLAS_TERMS_NOTE]);

    // What the file's own sidecar names speaks over its atlas.
    const file = templateFileLicense({
        ...template,
        atlas: { id: 'D99', license: 'LicenseRef-D99', licenseId: 'LicenseRef-D99' },
        fileLicense: { license: 'MIT', licenseId: 'MIT' },
    });
    assert.deepEqual([file.id, file.of, file.caution, file.template.id], ['MIT', 'file', '', 'CC0-1.0']);
    // A wording in place of an identifier is kept as it is, and nothing is claimed about what it allows.
    const worded = templateFileLicense({ ...template, fileLicense: { license: 'Ask the authors', licenseId: null } });
    assert.deepEqual(
        [worded.id, worded.label, worded.of, worded.commercial, worded.caution],
        [null, 'Ask the authors', 'file', null, ''],
    );
    // A template that names no license: nothing is claimed.
    const silent = templateFileLicense({ license: 'See LICENSE file' });
    assert.deepEqual(
        [silent.id, silent.label, silent.of, silent.commercial],
        [null, 'See LICENSE file', 'template', null],
    );
    assert.equal(templateFileLicense().id, null);
});

/* ── Reading the bucket ───────────────────────────────────────── */

const gz = (text) => gzipSync(Buffer.from(text));
const DESCRIPTION = (fields) => JSON.stringify({ Name: 'A template', TemplateFlowVersion: '1.0.0', ...fields });

/** Two templates as TemplateFlow holds them, and the declarations of three of their files. */
function smallBucket(options) {
    const bucket = standInBucket(options);
    const bytes = {
        t1: gz('one millimetre'),
        mask: gz('mask'),
        surface: Buffer.from('<?xml version="1.0"?><GIFTI Version="1.0"></GIFTI>'),
        license: Buffer.from('Copyright (C) the authors.\n'),
    };
    bucket.put(
        'tpl-Alpha/template_description.json',
        DESCRIPTION({ License: 'See LICENSE file', ReferencesAndLinks: ['https://doi.org/10.1000/alpha', ' ', 7] }),
    );
    bucket.put('tpl-Alpha/LICENSE', bytes.license);
    bucket.put('tpl-Alpha/tpl-Alpha_res-01_T1w.nii.gz', bytes.t1);
    bucket.put('tpl-Alpha/tpl-Alpha_res-01_desc-brain_mask.nii.gz', bytes.mask);
    // A name that starts like another: a listing by prefix returns both.
    bucket.put('tpl-Alpha/tpl-Alpha_res-01_T1w.nii.gz.bak', 'not the file');
    bucket.put(
        'tpl-Beta/template_description.json',
        DESCRIPTION({ Name: 'Beta', License: 'CC0-1.0', TemplateFlowVersion: '2.0.0' }),
    );
    bucket.put('tpl-Beta/tpl-Beta_hemi-L_pial.surf.gii', bytes.surface);
    const declarations = [
        {
            id: 'alpha_t1',
            label: 'Alpha T1',
            family: 'Alpha',
            kind: 'image',
            filename: 'Alpha_T1.nii.gz',
            source: { path: 'tpl-Alpha/tpl-Alpha_res-01_T1w.nii.gz' },
        },
        {
            id: 'alpha_mask',
            label: 'Alpha mask',
            family: 'Alpha',
            kind: 'mask',
            filename: 'Alpha_mask.nii.gz',
            source: { path: 'tpl-Alpha/tpl-Alpha_res-01_desc-brain_mask.nii.gz' },
        },
        {
            id: 'beta_pial',
            label: 'Beta pial',
            family: 'Beta',
            kind: 'surface',
            filename: 'Beta_lh.pial.surf.gii',
            source: { path: 'tpl-Beta/tpl-Beta_hemi-L_pial.surf.gii' },
        },
    ];
    return { bucket, bytes, declarations };
}
const gets = (bucket, key) => bucket.asked.filter((url) => new URL(url).pathname === `/${key}`);

test('a listing is read to its last page: every version, the newest of each file, and removals', async () => {
    const bucket = standInBucket({ pageSize: 2 });
    for (const name of ['a', 'b', 'c', 'd', 'e']) bucket.put(`tpl-One/${name}.txt`, name);
    bucket.put('tpl-One/sub/inner.txt', 'inner');
    bucket.put('tpl-Two/x&y <z>.txt', 'odd name');
    const first = bucket.newest('tpl-One/a.txt').versionId;
    const second = bucket.put('tpl-One/a.txt', 'a, again');
    bucket.remove('tpl-One/e.txt');
    const options = { fetch: bucket.fetch };

    const versions = await listVersions('tpl-One/', options);
    assert.deepEqual(
        versions.filter((version) => version.key === 'tpl-One/a.txt').map((v) => [v.versionId, v.isLatest, v.size]),
        [
            [second, true, 8],
            [first, false, 1],
        ],
    );
    const gone = versions.filter((version) => version.key === 'tpl-One/e.txt');
    assert.deepEqual(
        gone.map((v) => [v.deleted, v.isLatest, v.size]),
        [
            [true, true, null],
            [false, false, 1],
        ],
    );
    const latest = await latestVersions('tpl-One/', options);
    assert.deepEqual(
        [...latest.keys()],
        ['tpl-One/a.txt', 'tpl-One/b.txt', 'tpl-One/c.txt', 'tpl-One/d.txt', 'tpl-One/sub/inner.txt'],
    );
    assert.equal(latest.get('tpl-One/a.txt').versionId, second);
    // Every page was asked for: eight entries, two at a time, for each of the two readings.
    assert.equal(bucket.asked.filter((url) => url.includes('?versions&') && url.includes('tpl-One')).length, 4 * 2);

    // Names come back as they are, whatever XML does to them.
    const odd = bucket.newest('tpl-Two/x&y <z>.txt');
    assert.deepEqual(
        [...(await latestVersions('tpl-Two/', options))],
        [
            [
                'tpl-Two/x&y <z>.txt',
                {
                    versionId: odd.versionId,
                    size: 8,
                    etag: md5(Buffer.from('odd name')),
                    lastModified: odd.lastModified,
                },
            ],
        ],
    );
    // The stand-in answers the listing of versions and no other, so a script that asked for another would be seen.
    await assert.rejects(bucket.fetch(`${TEMPLATEFLOW_BUCKET}/?list-type=2&prefix=tpl-One%2F`), /was asked for/);
});

test('the bucket is asked again when it is busy, and an answer that is no listing is an error', async () => {
    const wait = async () => {};
    const answers = [
        new Response('busy', { status: 503 }),
        new Response('slow down', { status: 429 }),
        new Response('ok'),
    ];
    const response = await ask('https://templateflow.s3.amazonaws.com/x', { fetch: async () => answers.shift(), wait });
    assert.equal(await response.text(), 'ok');
    assert.equal(
        await ask('https://templateflow.s3.amazonaws.com/x', {
            fetch: async () => new Response('', { status: 404 }),
            wait,
        }),
        null,
    );
    await assert.rejects(
        ask('https://templateflow.s3.amazonaws.com/x', { fetch: async () => new Response('', { status: 403 }), wait }),
        /HTTP 403/,
    );
    let calls = 0;
    await assert.rejects(
        ask('https://templateflow.s3.amazonaws.com/x', {
            fetch: async () => {
                calls++;
                return new Response('', { status: 500 });
            },
            wait,
        }),
        /HTTP 500/,
    );
    assert.equal(calls, 4);
    await assert.rejects(
        ask('https://templateflow.s3.amazonaws.com/x', {
            fetch: async () => {
                throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
            },
            wait,
            attempts: 2,
        }),
        /no answer \(ENOTFOUND\)/,
    );
    // A page of a web server in place of a listing.
    await assert.rejects(
        listVersions('tpl-One/', { fetch: async () => new Response('<html>Sign in</html>'), wait }),
        /did not answer .* with a listing/,
    );
    await assert.rejects(
        latestVersions('tpl-One/', { fetch: async () => new Response('', { status: 404 }), wait }),
        /did not answer .* with a listing/,
    );
    // A listing that says there is more and does not say where.
    await assert.rejects(
        listVersions('tpl-One/', {
            fetch: async () => new Response('<ListVersionsResult><IsTruncated>true</IsTruncated></ListVersionsResult>'),
            wait,
        }),
        /stopped half way/,
    );
});

/* ── Pinning ──────────────────────────────────────────────────── */

test('a first run pins the newest version of each declared file and reads what the templates publish', async () => {
    const { bucket, bytes, declarations } = smallBucket({ pageSize: 3 });
    assert.deepEqual(
        [...wantedFiles(declarations)],
        declarations.map((d) => [d.source.path, d.filename]),
    );
    assert.deepEqual(wantedTemplates(declarations), ['Alpha', 'Beta']);
    const { pins, failures, notes } = await buildPins(declarations, {
        fetch: bucket.fetch,
        now: new Date('2026-12-14T00:00:00Z'),
    });
    assert.deepEqual(failures, []);
    assert.deepEqual(notes, []);
    assert.equal(pins.generated, '2026-12-14T00:00:00.000Z');
    assert.equal(pins.bucket, TEMPLATEFLOW_BUCKET);
    // The declared files and the license text of the template that has one, in an order that does not depend on the machine.
    assert.deepEqual(Object.keys(pins.files), [
        'tpl-Alpha/LICENSE',
        'tpl-Alpha/tpl-Alpha_res-01_T1w.nii.gz',
        'tpl-Alpha/tpl-Alpha_res-01_desc-brain_mask.nii.gz',
        'tpl-Beta/tpl-Beta_hemi-L_pial.surf.gii',
    ]);
    const t1 = bucket.newest('tpl-Alpha/tpl-Alpha_res-01_T1w.nii.gz');
    assert.deepEqual(pins.files['tpl-Alpha/tpl-Alpha_res-01_T1w.nii.gz'], {
        versionId: t1.versionId,
        etag: md5(bytes.t1),
        size: bytes.t1.length,
        sha256: sha256(bytes.t1),
        contentSha256: sha256(Buffer.from('one millimetre')),
        lastModified: t1.lastModified,
    });
    assert.deepEqual(Object.keys(pins.files['tpl-Beta/tpl-Beta_hemi-L_pial.surf.gii']), [
        'versionId',
        'etag',
        'size',
        'sha256',
        'lastModified',
    ]);
    assert.deepEqual(pins.templates, {
        Alpha: {
            name: 'A template',
            license: 'See LICENSE file',
            licenseId: null,
            licenseFile: 'tpl-Alpha/LICENSE',
            references: ['https://doi.org/10.1000/alpha'],
            templateFlowVersion: '1.0.0',
        },
        Beta: {
            name: 'Beta',
            license: 'CC0-1.0',
            licenseId: 'CC0-1.0',
            licenseFile: null,
            references: [],
            templateFlowVersion: '2.0.0',
        },
    });
    // The registry built from these pins: the license text is a file of the site, under a name of its own.
    const entries = declarations.map((declaration) => describeBundledTemplate(declaration, pins));
    assert.deepEqual(
        bundledFiles(entries).map((file) => file.dest),
        ['Alpha_T1.nii.gz', 'licenses/Alpha.txt', 'Alpha_mask.nii.gz', 'Beta_lh.pial.surf.gii'],
    );
    assert.equal(entries[0].licenseInfo.label, 'See LICENSE file');
    assert.equal(entries[0].license, 'See LICENSE file');
    assert.equal(entries[2].license, 'CC0-1.0');
});

test('the bytes of a file are read from the local copy when it is the version, and downloaded when it is not', async () => {
    const { bucket, bytes } = smallBucket();
    const key = 'tpl-Alpha/tpl-Alpha_res-01_T1w.nii.gz';
    const options = { fetch: bucket.fetch };
    const pin = await pinFile(key, { cached: async () => bytes.t1, ...options });
    assert.equal(pin.sha256, sha256(bytes.t1));
    assert.deepEqual(gets(bucket, key), []);
    // A copy of the right length that holds other bytes is not trusted.
    const other = Buffer.from(bytes.t1);
    other[other.length - 1] ^= 0xff;
    assert.equal((await pinFile(key, { cached: async () => other, ...options })).sha256, sha256(bytes.t1));
    assert.deepEqual(gets(bucket, key), [`${TEMPLATEFLOW_BUCKET}/${key}?versionId=${pin.versionId}`]);
    // A pin of the same version is kept without reading any bytes.
    bucket.asked.length = 0;
    assert.deepEqual(await pinFile(key, { previous: pin, ...options }), pin);
    assert.deepEqual(gets(bucket, key), []);
    // A pin from before the unpacked checksum was recorded is completed.
    const { contentSha256, ...older } = pin;
    assert.equal(
        (await pinFile(key, { previous: older, cached: async () => bytes.t1, ...options })).contentSha256,
        contentSha256,
    );
    // A file the bucket does not hold, and one whose newest entry is a removal.
    assert.equal(await pinFile('tpl-Alpha/tpl-Alpha_res-02_T1w.nii.gz', options), null);
    bucket.remove(key);
    assert.equal(await pinFile(key, options), null);
});

test('bytes that are not what the listing says, or not gzip under a .gz name, are not pinned', async () => {
    const { bucket } = smallBucket();
    const key = 'tpl-Alpha/tpl-Alpha_res-01_T1w.nii.gz';
    const listed = bucket.fetch;
    // The download hands over other bytes than the listing describes.
    const tampering = async (url) =>
        new URL(url).pathname === `/${key}` ? new Response(gz('something else')) : listed(url);
    await assert.rejects(
        pinFile(key, { fetch: tampering }),
        /bytes arrived, the listing says|do not have the listed MD5/,
    );
    const plain = standInBucket();
    plain.put('tpl-Alpha/plain.nii.gz', 'not packed at all');
    await assert.rejects(pinFile('tpl-Alpha/plain.nii.gz', { fetch: plain.fetch }), /is not gzip/);
});

test('what a template says about itself is read, and a template without a description is an error', async () => {
    const bucket = standInBucket();
    bucket.put(
        'tpl-Named/template_description.json',
        DESCRIPTION({ Name: 7, License: 'LicenseRef-HPND-MNI', ReferencesAndLinks: 'not a list' }),
    );
    bucket.put('tpl-Spdx/template_description.json', DESCRIPTION({ TemplateFlowVersion: 2 }));
    bucket.put('tpl-Spdx/LICENSE', 'SPDX-License-Identifier: CC-BY-4.0\n\nText of the license.\n');
    bucket.put('tpl-Broken/template_description.json', '{ not json');
    bucket.put('tpl-Gone/template_description.json', DESCRIPTION({}));
    bucket.put('tpl-Gone/LICENSE', 'text');
    bucket.remove('tpl-Gone/LICENSE');
    const options = { fetch: bucket.fetch };
    assert.deepEqual(await templateFacts('Named', options), {
        name: 'Named',
        license: 'LicenseRef-HPND-MNI',
        licenseId: 'LicenseRef-HPND-MNI',
        licenseFile: null,
        references: [],
        templateFlowVersion: '1.0.0',
    });
    assert.deepEqual(await templateFacts('Spdx', options), {
        name: 'A template',
        license: null,
        licenseId: 'CC-BY-4.0',
        licenseFile: 'tpl-Spdx/LICENSE',
        references: [],
        templateFlowVersion: null,
    });
    assert.equal((await templateFacts('Gone', options)).licenseFile, null);
    await assert.rejects(templateFacts('Broken', options), /template_description\.json is not JSON/);
    await assert.rejects(
        templateFacts('Absent', options),
        /TemplateFlow has no tpl-Absent\/template_description\.json/,
    );
});

test('a file that TemplateFlow has renamed or withdrawn is pointed out', async () => {
    const { bucket, declarations } = smallBucket();
    bucket.put(
        'tpl-Alpha/.renames.tsv',
        'old_path\tnew_path\ntpl-Alpha_res-01_T1w.nii.gz\ttpl-Alpha_res-1_T1w.nii.gz\r\ntpl-Alpha_res-01_desc-brain_mask.nii.gz\tn/a\n\n',
    );
    assert.deepEqual(
        [...(await supersededNames('Alpha', { fetch: bucket.fetch }))],
        [
            ['tpl-Alpha_res-01_T1w.nii.gz', 'tpl-Alpha_res-1_T1w.nii.gz'],
            ['tpl-Alpha_res-01_desc-brain_mask.nii.gz', null],
        ],
    );
    assert.deepEqual([...(await supersededNames('Beta', { fetch: bucket.fetch }))], []);
    const { notes, failures } = await buildPins(declarations, { fetch: bucket.fetch });
    assert.deepEqual(failures, []);
    assert.deepEqual(notes, [
        'tpl-Alpha/tpl-Alpha_res-01_T1w.nii.gz: TemplateFlow now calls this file tpl-Alpha_res-1_T1w.nii.gz; the old name is still served.',
        'tpl-Alpha/tpl-Alpha_res-01_desc-brain_mask.nii.gz: TemplateFlow has withdrawn this file; the old name is still served.',
    ]);
});

test('the script writes the pins once, says what changed, and leaves them alone when nothing did', async () => {
    const { bucket, bytes, declarations } = smallBucket();
    const folder = newFolder();
    const output = path.join(folder, 'pins.mjs');
    const run = async (args, previous, extra = {}) => {
        const print = printer();
        const status = await pinMain(args, {
            declarations,
            previous,
            output,
            readCache: async () => null,
            fetch: bucket.fetch,
            print,
            ...extra,
        });
        return { status, text: print.lines.join('\n') };
    };
    const read = async () =>
        (await import(`${pathToFileURL(output).href}?${Date.now()}${Math.random()}`)).TEMPLATE_PINS;
    const empty = { files: {}, templates: {} };

    // --check on a first run: says what would be pinned, writes nothing, exits 1.
    let result = await run(['--check'], empty);
    assert.equal(result.status, 1);
    assert.match(result.text, /Looking up 3 files of 2 templates/);
    assert.match(result.text, /6 changes:/);
    assert.match(result.text, /tpl-Alpha\/LICENSE: not pinned before \(27 bytes, 2026-01-01\)/);
    assert.match(result.text, /tpl-Beta: not described before/);
    assert.match(result.text, /Nothing was written \(--check\)/);
    assert.equal(existsSync(output), false);

    // The first run writes the file, in the project's code style.
    result = await run([], empty);
    assert.equal(result.status, 0);
    assert.match(result.text, /Wrote 4 pins to /);
    const written = readFileSync(output, 'utf8');
    assert.ok(
        await prettier.check(written, {
            parser: 'babel',
            singleQuote: true,
            tabWidth: 4,
            trailingComma: 'all',
            printWidth: 120,
        }),
    );
    const first = await read();
    assert.equal(first.files['tpl-Alpha/tpl-Alpha_res-01_T1w.nii.gz'].sha256, sha256(bytes.t1));
    assert.equal(existsSync(`${output}.tmp`), false);

    // A second run finds nothing new: no template is read again, the file and its date stay.
    bucket.asked.length = 0;
    result = await run([], first);
    assert.equal(result.status, 0);
    assert.match(result.text, /The pins are up to date\./);
    assert.equal(readFileSync(output, 'utf8'), written);
    for (const { source } of declarations) assert.deepEqual(gets(bucket, source.path), [], source.path);
    assert.equal((await run(['--check'], first)).status, 0);

    // TemplateFlow stores the same bytes again, replaces another file, and names its license.
    const mask = 'tpl-Alpha/tpl-Alpha_res-01_desc-brain_mask.nii.gz';
    bucket.put('tpl-Alpha/tpl-Alpha_res-01_T1w.nii.gz', bytes.t1);
    bucket.put(mask, gz('another mask'));
    bucket.put(
        'tpl-Alpha/template_description.json',
        DESCRIPTION({ License: 'LicenseRef-FMRIB-FSL', TemplateFlowVersion: '2.0.0' }),
    );
    result = await run(['--check'], first);
    assert.equal(result.status, 1);
    assert.match(result.text, /tpl-Alpha_res-01_T1w\.nii\.gz: new version, same bytes/);
    assert.match(result.text, /tpl-Alpha_res-01_desc-brain_mask\.nii\.gz: new version, DIFFERENT BYTES/);
    assert.match(result.text, /tpl-Alpha: license was "See LICENSE file", is "LicenseRef-FMRIB-FSL"/);
    assert.match(result.text, /tpl-Alpha: licenseId was null, is "LicenseRef-FMRIB-FSL"/);
    assert.match(result.text, /tpl-Alpha: references was \["https:\/\/doi\.org\/10\.1000\/alpha"\], is \[\]/);
    assert.equal(readFileSync(output, 'utf8'), written);
    result = await run([], first);
    assert.equal(result.status, 0);
    const second = await read();
    assert.equal(second.files[mask].sha256, sha256(gz('another mask')));
    assert.notEqual(second.files[mask].versionId, first.files[mask].versionId);
    assert.equal(second.templates.Alpha.licenseId, 'LicenseRef-FMRIB-FSL');
    assert.notEqual(second.generated, first.generated);

    // A declaration that is taken away leaves the pins, and is said.
    const fewer = describeChanges(
        second,
        (await buildPins(declarations.slice(0, 1), { previous: second, fetch: bucket.fetch })).pins,
    );
    assert.deepEqual(fewer, [
        `${mask}: no longer wanted`,
        'tpl-Beta/tpl-Beta_hemi-L_pial.surf.gii: no longer wanted',
        'tpl-Beta: no longer wanted',
    ]);

    // A file that cannot be pinned stops the run before anything is written.
    const before = readFileSync(output, 'utf8');
    bucket.remove('tpl-Beta/tpl-Beta_hemi-L_pial.surf.gii');
    result = await run([], second);
    assert.equal(result.status, 1);
    assert.match(
        result.text,
        /1 could not be pinned:\n {2}tpl-Beta\/tpl-Beta_hemi-L_pial\.surf\.gii {2}TemplateFlow has no such file/,
    );
    assert.match(result.text, /Nothing was written\./);
    assert.equal(readFileSync(output, 'utf8'), before);
    // So does a template that TemplateFlow does not describe.
    result = await run([], second, {
        declarations: [{ id: 'x', filename: 'x.nii.gz', source: { path: 'tpl-Nowhere/tpl-Nowhere_T1w.nii.gz' } }],
    });
    assert.equal(result.status, 1);
    assert.match(result.text, /tpl-Nowhere {2}TemplateFlow has no tpl-Nowhere\/template_description\.json/);
    assert.match(result.text, /tpl-Nowhere\/tpl-Nowhere_T1w\.nii\.gz {2}TemplateFlow has no such file/);
});

test('the committed pins are in the layout the script writes', async () => {
    // Nothing is looked up: the file is rendered again from what it holds.
    const { render, OUTPUT } = await import('../../scripts/pinStandardTemplates.mjs');
    assert.equal(await render(TEMPLATE_PINS), readFileSync(OUTPUT, 'utf8'));
});

/* ── What a template says of its files ────────────────────────── */

const ATLASES =
    'atlas_id\tname\tlicense\tdescription\tauthors\tcurators\treferences_and_links\treadme\n' +
    'atlas-Parc\tThe Parc atlas\tLicenseRef-Parc\tForty areas.\t["A B"]\t["C D"]\t' +
    '["https://doi.org/10.1000/parc", "https://parc.example/atlas"]\tdocs/atlases/Parc.md\n' +
    'atlas-Plain\t\tCC0-1.0\t\tnot a list\t\tnot a list\t\n' +
    'not an atlas id\tx\tCC0-1.0\t\t[]\t[]\t[]\t\n';

test('the atlases of a template are read from its table, each with its own license', () => {
    assert.deepEqual(atlasesOfTable(ATLASES), {
        Parc: {
            name: 'The Parc atlas',
            license: 'LicenseRef-Parc',
            licenseId: 'LicenseRef-Parc',
            description: 'Forty areas.',
            references: ['https://doi.org/10.1000/parc', 'https://parc.example/atlas'],
        },
        // A row with little in it: the atlas is named by its id, and a cell that is no list gives none.
        Plain: { name: 'Plain', license: 'CC0-1.0', licenseId: 'CC0-1.0', description: '', references: [] },
    });
    assert.deepEqual(atlasesOfTable(''), {});
    assert.deepEqual(atlasesOfTable(null), {});
    // A table without the columns: the atlases are still listed.
    assert.deepEqual(atlasesOfTable('atlas_id\natlas-Only\n'), {
        Only: { name: 'Only', license: null, licenseId: null, description: '', references: [] },
    });
});

test('a sidecar is read for the license and the references of the files it describes', () => {
    assert.deepEqual(
        sidecarFacts(JSON.stringify({ License: ' MIT ', ReferencesAndLinks: ['https://doi.org/10.1000/a', ' ', 3] })),
        { license: 'MIT', licenseId: 'MIT', references: ['https://doi.org/10.1000/a'] },
    );
    // A wording that is no identifier is kept as it is written.
    assert.deepEqual(sidecarFacts('{"License":"Ask the authors"}'), {
        license: 'Ask the authors',
        licenseId: null,
        references: [],
    });
    // References alone.
    assert.deepEqual(sidecarFacts('{"ReferencesAndLinks":["https://x.example/y"]}'), {
        license: null,
        licenseId: null,
        references: ['https://x.example/y'],
    });
    // One that points to the template's LICENSE names no license of its files' own; one that says neither says nothing.
    for (const nothing of [
        '{"License":"See LICENSE file"}',
        '{"License":"see license"}',
        '{"License":7,"ReferencesAndLinks":"not a list"}',
        '{"Description":"A sphere"}',
        '{}',
        '[]',
        'null',
        '"text"',
        '{ not json',
        '',
        null,
        undefined,
    ]) {
        assert.equal(sidecarFacts(nothing), null, String(nothing));
    }
});

test('the pins record what a template says of the declared files: their atlases, their sidecars, the license texts', async () => {
    const bucket = standInBucket();
    const folder = 'tpl-Gamma/';
    bucket.put(
        `${folder}template_description.json`,
        DESCRIPTION({ Name: 'Gamma', License: 'LicenseRef-Mine', TemplateFlowVersion: '2.0.0' }),
    );
    bucket.put(`${folder}LICENSE`, 'The terms of Gamma.\n');
    bucket.put(`${folder}tpl-Gamma_atlases.tsv`, ATLASES);
    bucket.put(`${folder}docs/licenses/LicenseRef-Parc.txt`, 'The terms of the Parc atlas.\n');
    bucket.put(`${folder}docs/licenses/MIT.txt`, 'MIT License\n');
    // A text that nothing declared is under.
    bucket.put(`${folder}docs/licenses/CC-BY-4.0.txt`, 'Attribution 4.0 International\n');
    bucket.put(`${folder}tpl-Gamma_atlas-Parc_res-1_dseg.nii.gz`, gz('parc'));
    bucket.put(`${folder}tpl-Gamma_atlas-Parc_dseg.tsv`, 'index\tname\n1\tV1\n');
    bucket.put(`${folder}tpl-Gamma_hemi-L_desc-std_sphere.surf.gii`, '<GIFTI Version="1.0"></GIFTI>');
    bucket.put(
        `${folder}tpl-Gamma_desc-std_sphere.json`,
        JSON.stringify({ License: 'MIT', ReferencesAndLinks: ['https://gamma.example/sphere'] }),
    );
    // Sidecars that name neither a license nor references, and one of a file that is not declared.
    bucket.put(`${folder}tpl-Gamma_sphere.json`, JSON.stringify({ Description: 'A sphere' }));
    bucket.put(`${folder}tpl-Gamma_res-1_T1w.nii.gz`, gz('t1'));
    bucket.put(`${folder}tpl-Gamma_T1w.json`, JSON.stringify({ License: 'See LICENSE file' }));
    bucket.put(`${folder}tpl-Gamma_desc-other_pial.json`, JSON.stringify({ License: 'CC-BY-4.0' }));

    const declare = (id, kind, name, companions = []) => ({
        id,
        label: id,
        family: 'Gamma',
        kind,
        filename: name,
        source: { path: folder + name },
        companions: companions.map((companion) => folder + companion),
    });
    const declarations = [
        declare('gamma_parc', 'atlas', 'tpl-Gamma_atlas-Parc_res-1_dseg.nii.gz', ['tpl-Gamma_atlas-Parc_dseg.tsv']),
        declare('gamma_sphere', 'sphere', 'tpl-Gamma_hemi-L_desc-std_sphere.surf.gii', [
            'tpl-Gamma_desc-std_sphere.json',
        ]),
        declare('gamma_t1', 'image', 'tpl-Gamma_res-1_T1w.nii.gz'),
    ];
    const { pins, failures } = await buildPins(declarations, { fetch: bucket.fetch });
    assert.deepEqual(failures, []);
    assert.deepEqual(pins.templates.Gamma, {
        name: 'Gamma',
        license: 'LicenseRef-Mine',
        licenseId: 'LicenseRef-Mine',
        licenseFile: 'tpl-Gamma/LICENSE',
        references: [],
        templateFlowVersion: '2.0.0',
        // The atlas a declared file belongs to, and no other atlas of the table.
        atlases: {
            Parc: {
                name: 'The Parc atlas',
                license: 'LicenseRef-Parc',
                licenseId: 'LicenseRef-Parc',
                references: ['https://doi.org/10.1000/parc', 'https://parc.example/atlas'],
            },
        },
        // The sidecar of a declared file that names a license.
        sidecars: {
            'tpl-Gamma_desc-std_sphere.json': {
                license: 'MIT',
                licenseId: 'MIT',
                references: ['https://gamma.example/sphere'],
            },
        },
        // The texts of the licenses those two name.
        licenseTexts: {
            'LicenseRef-Parc': 'tpl-Gamma/docs/licenses/LicenseRef-Parc.txt',
            MIT: 'tpl-Gamma/docs/licenses/MIT.txt',
        },
    });
    // Every text is a file the site holds, pinned like the others.
    assert.deepEqual(Object.keys(pins.files), [
        'tpl-Gamma/LICENSE',
        'tpl-Gamma/docs/licenses/LicenseRef-Parc.txt',
        'tpl-Gamma/docs/licenses/MIT.txt',
        'tpl-Gamma/tpl-Gamma_atlas-Parc_dseg.tsv',
        'tpl-Gamma/tpl-Gamma_atlas-Parc_res-1_dseg.nii.gz',
        'tpl-Gamma/tpl-Gamma_desc-std_sphere.json',
        'tpl-Gamma/tpl-Gamma_hemi-L_desc-std_sphere.surf.gii',
        'tpl-Gamma/tpl-Gamma_res-1_T1w.nii.gz',
    ]);

    // The registry built from these pins.
    const [parc, sphere, t1] = declarations.map((declaration) => describeBundledTemplate(declaration, pins));
    assert.deepEqual(
        [parc.license, parc.licenseInfo.of, parc.licenseInfo.file.filename, parc.licenseInfo.template.id],
        ['LicenseRef-Parc', 'atlas', 'licenses/Gamma_LicenseRef-Parc.txt', 'LicenseRef-Mine'],
    );
    assert.deepEqual(parc.atlas, {
        id: 'Parc',
        name: 'The Parc atlas',
        license: 'LicenseRef-Parc',
        licenseId: 'LicenseRef-Parc',
    });
    assert.deepEqual(parc.references, ['https://doi.org/10.1000/parc', 'https://parc.example/atlas']);
    assert.deepEqual(
        parc.companions.map((companion) => [companion.filename, companion.versionId]),
        [['tpl-Gamma_atlas-Parc_dseg.tsv', bucket.newest('tpl-Gamma/tpl-Gamma_atlas-Parc_dseg.tsv').versionId]],
    );
    assert.deepEqual(
        [sphere.license, sphere.licenseInfo.of, sphere.licenseInfo.file.filename, sphere.licenseInfo.template.id],
        ['MIT', 'file', 'licenses/Gamma_MIT.txt', 'LicenseRef-Mine'],
    );
    assert.deepEqual(sphere.references, ['https://gamma.example/sphere']);
    assert.deepEqual(
        [t1.license, t1.licenseInfo.of, t1.licenseInfo.file.filename, 'template' in t1.licenseInfo],
        ['LicenseRef-Mine', 'template', 'licenses/Gamma.txt', false],
    );
    assert.deepEqual([t1.atlas, t1.references], [null, []]);
    // What the site holds for the three: each file once.
    assert.deepEqual(
        bundledFiles([parc, sphere, t1]).map((file) => file.dest),
        [
            'tpl-Gamma_atlas-Parc_res-1_dseg.nii.gz',
            'tpl-Gamma_atlas-Parc_dseg.tsv',
            'licenses/Gamma_LicenseRef-Parc.txt',
            'tpl-Gamma_hemi-L_desc-std_sphere.surf.gii',
            'tpl-Gamma_desc-std_sphere.json',
            'licenses/Gamma_MIT.txt',
            'tpl-Gamma_res-1_T1w.nii.gz',
            'licenses/Gamma.txt',
        ],
    );

    // A template with no table of atlases and no sidecars: nothing is recorded, and nothing is claimed.
    assert.deepEqual(
        await declaredFileFacts('Delta', ['tpl-Delta/tpl-Delta_atlas-X_dseg.nii.gz'], {}, { fetch: bucket.fetch }),
        {},
    );
    // A sidecar that names the template's own license adds no text: the template's LICENSE is that text.
    bucket.put(`${folder}tpl-Gamma_T1w.json`, JSON.stringify({ License: 'LicenseRef-Mine' }));
    const own = await declaredFileFacts('Gamma', [`${folder}tpl-Gamma_res-1_T1w.nii.gz`], pins.templates.Gamma, {
        fetch: bucket.fetch,
    });
    assert.deepEqual(own, {
        sidecars: {
            'tpl-Gamma_T1w.json': { license: 'LicenseRef-Mine', licenseId: 'LicenseRef-Mine', references: [] },
        },
    });
});

/* ── Downloading ──────────────────────────────────────────────── */

test('the build copies the pinned version of each file, keeps a right copy and replaces a wrong one', async () => {
    const { bucket, bytes, declarations } = smallBucket();
    const { pins } = await buildPins(declarations, { fetch: bucket.fetch });
    const files = bundledFiles(declarations.map((declaration) => describeBundledTemplate(declaration, pins)));
    // After the pins were taken, TemplateFlow puts other bytes behind the same name.
    bucket.put('tpl-Alpha/tpl-Alpha_res-01_T1w.nii.gz', gz('rebuilt upstream'));
    bucket.asked.length = 0;
    const outDir = newFolder();
    const run = async (list = files) => {
        const print = printer();
        const status = await downloadMain([], { files: list, outDir, fetch: bucket.fetch, print });
        return { status, text: print.lines.join('\n') };
    };

    let result = await run();
    assert.equal(result.status, 0);
    assert.match(result.text, /Reference templates: 0 verified, 4 downloaded, 0 failed/);
    assert.deepEqual(readFileSync(path.join(outDir, 'Alpha_T1.nii.gz')), bytes.t1);
    assert.deepEqual(readFileSync(path.join(outDir, 'licenses', 'Alpha.txt')), bytes.license);
    assert.deepEqual(readFileSync(path.join(outDir, 'Beta_lh.pial.surf.gii')), bytes.surface);
    // Each was asked for by its version id, never by its name alone.
    for (const file of files)
        assert.deepEqual(gets(bucket, file.path), [`${TEMPLATEFLOW_BUCKET}/${file.path}?versionId=${file.versionId}`]);

    // A second build downloads nothing.
    bucket.asked.length = 0;
    result = await run();
    assert.match(result.text, /4 verified, 0 downloaded, 0 failed/);
    assert.deepEqual(bucket.asked, []);

    // A copy that was cut short, and one of the right length with other bytes, are replaced.
    writeFileSync(path.join(outDir, 'Alpha_T1.nii.gz'), bytes.t1.subarray(0, 5));
    const flipped = Buffer.from(bytes.mask);
    flipped[flipped.length - 1] ^= 0xff;
    writeFileSync(path.join(outDir, 'Alpha_mask.nii.gz'), flipped);
    result = await run();
    assert.equal(result.status, 0);
    assert.match(result.text, /2 verified, 2 downloaded, 0 failed/);
    assert.deepEqual(readFileSync(path.join(outDir, 'Alpha_T1.nii.gz')), bytes.t1);
    assert.deepEqual(readFileSync(path.join(outDir, 'Alpha_mask.nii.gz')), bytes.mask);
});

test('a build stops on a file that is not pinned, is gone, or arrives as other bytes, and leaves no half-written file', async () => {
    const { bucket, bytes, declarations } = smallBucket();
    const { pins } = await buildPins(declarations, { fetch: bucket.fetch });
    const [t1, license, mask, surface] = bundledFiles(
        declarations.map((declaration) => describeBundledTemplate(declaration, pins)),
    );
    assert.equal(license.dest, 'licenses/Alpha.txt');
    const outDir = newFolder();
    const options = { fetch: bucket.fetch, wait: async () => {} };

    // Declared, but `npm run templates:pin` was not run since.
    const unpinned = bundledFiles([
        describeBundledTemplate(
            { ...declarations[0], source: { path: 'tpl-Alpha/tpl-Alpha_res-02_T1w.nii.gz' } },
            pins,
        ),
    ])[0];
    assert.equal(unpinned.versionId, undefined);
    await assert.rejects(ensureFile(unpinned, outDir, options), /not pinned: run `npm run templates:pin`/);
    // A version TemplateFlow no longer has.
    await assert.rejects(
        ensureFile({ ...mask, versionId: 'v9999.Purged' }, outDir, options),
        /TemplateFlow has no tpl-Alpha\/.*mask\.nii\.gz in version v9999\.Purged/,
    );
    // Bytes that are not the pinned ones.
    const swapped = async (url) =>
        new URL(url).pathname.endsWith('.surf.gii')
            ? new Response(Buffer.from('<GIFTI>other</GIFTI>'))
            : bucket.fetch(url);
    await assert.rejects(
        ensureFile(surface, outDir, { fetch: swapped }),
        /the 20 bytes that arrived are not the pinned version \(50 bytes\)/,
    );
    assert.deepEqual(readdirSync(outDir), []);

    const print = printer();
    const status = await downloadMain([], { files: [t1, unpinned, surface], outDir, fetch: swapped, print });
    assert.equal(status, 1);
    const text = print.lines.join('\n');
    assert.match(text, /\[downloaded\] Alpha_T1\.nii\.gz/);
    assert.match(text, /Reference templates: 0 verified, 1 downloaded, 2 failed/);
    assert.match(text, /The build stops here/);
    assert.deepEqual(readdirSync(outDir), ['Alpha_T1.nii.gz']);
    assert.deepEqual(readFileSync(path.join(outDir, 'Alpha_T1.nii.gz')), bytes.t1);
});

test('the copies in public/templates are the pinned versions', () => {
    for (const file of bundledFiles()) {
        const local = path.join('public', 'templates', file.dest);
        assert.ok(existsSync(local), `${local} is missing: run \`npm run templates:download\``);
        const bytes = readFileSync(local);
        assert.equal(bytes.length, file.size, local);
        assert.equal(sha256(bytes), file.sha256, local);
        if (file.contentSha256) assert.equal(sha256(gunzipSync(bytes)), file.contentSha256, local);
    }
});

/* ── Reading a file for an export ─────────────────────────────── */

/** A stand-in for the web server of the app: answers each URL from `answers`, in turn when given a list. */
function site(answers) {
    const asked = [];
    const fetch = async (url, init = {}) => {
        asked.push([url, init.cache]);
        const answer = Array.isArray(answers[url]) ? answers[url].shift() : answers[url];
        if (answer === undefined) return new Response('Not found', { status: 404 });
        if (answer === 'page')
            return new Response('<!doctype html><title>niBuild</title>', { headers: { 'content-type': 'text/html' } });
        return new Response(answer);
    };
    return { fetch, asked };
}
const packed = gz('an image');
const pinned = {
    path: 'tpl-Alpha/tpl-Alpha_res-01_T1w.nii.gz',
    filename: 'Alpha_T1.nii.gz',
    versionId: 'v1',
    size: packed.length,
    sha256: sha256(packed),
    contentSha256: sha256(Buffer.from('an image')),
};

test('a file is read from the site and has to be the pinned version', async () => {
    const url = '/niBuild/templates/Alpha_T1.nii.gz';
    const from = (answers) => {
        const server = site(answers);
        return { server, read: fetchTemplateFile(pinned, { base: '/niBuild/', fetch: server.fetch }) };
    };
    // As the deployed site serves it.
    let { server, read } = from({ [url]: packed });
    let got = await read;
    assert.deepEqual(Buffer.from(got.bytes), packed);
    assert.deepEqual([got.sha256, got.repacked], [pinned.sha256, false]);
    assert.deepEqual(server.asked, [[url, 'default']]);
    assert.equal(await sha256Hex(got.bytes), pinned.sha256);

    // As a development server serves it: unpacked on the way. The image is checked and packed again.
    ({ server, read } = from({ [url]: Buffer.from('an image') }));
    got = await read;
    assert.equal(got.repacked, true);
    assert.deepEqual(gunzipSync(Buffer.from(got.bytes)), Buffer.from('an image'));
    assert.equal(got.sha256, sha256(Buffer.from(got.bytes)));
    assert.deepEqual(server.asked, [[url, 'default']]);

    // A copy the browser kept from an earlier release is asked for again, past its cache.
    ({ server, read } = from({ [url]: [gz('an older image'), packed] }));
    got = await read;
    assert.equal(got.sha256, pinned.sha256);
    assert.deepEqual(server.asked, [
        [url, 'default'],
        [url, 'reload'],
    ]);

    // Other bytes than the pinned ones, packed or unpacked: the export stops.
    for (const wrong of [gz('an older image'), Buffer.from('another image')]) {
        ({ server, read } = from({ [url]: [wrong, wrong] }));
        await assert.rejects(read, (error) => {
            assert.equal(error.code, 'ASSET_UNAVAILABLE');
            assert.match(
                error.message,
                /^Missing template Alpha_T1\.nii\.gz: this copy of niBuild holds other bytes than the pinned version/,
            );
            return true;
        });
        assert.equal(server.asked.length, 2);
    }
    // A file the site does not have: HTTP 404, or the page a development server answers with.
    for (const answers of [{}, { [url]: 'page' }]) {
        ({ read } = from(answers));
        await assert.rejects(
            read,
            (error) =>
                error.code === 'ASSET_UNAVAILABLE' && /it is missing from this copy of niBuild/.test(error.message),
        );
    }
    // An empty answer, and a surface that is no GIFTI file.
    ({ read } = from({ [url]: Buffer.alloc(0) }));
    await assert.rejects(read, { code: 'ASSET_UNAVAILABLE' });
    const surface = site({ '/templates/s.surf.gii': Buffer.from('plain text') });
    await assert.rejects(
        fetchTemplateFile({ path: 'tpl-B/s.surf.gii', filename: 's.surf.gii' }, { fetch: surface.fetch }),
        /Missing template s\.surf\.gii: the answer is not the expected file/,
    );
    // Stopping an export stops the read, and is not reported as a missing file.
    const stopped = new AbortController();
    stopped.abort();
    await assert.rejects(
        fetchTemplateFile(pinned, {
            signal: stopped.signal,
            fetch: async (_url, { signal }) => {
                signal.throwIfAborted();
            },
        }),
        (error) => error.name === 'AbortError' && error.code !== 'ASSET_UNAVAILABLE',
    );
});

/* ── What a crate says ────────────────────────────────────────── */

/** An entry as the export hands it on: with what was staged, which is the pinned version unless said otherwise. */
const stagedAs = (id, staged) => {
    const tpl = getTemplateById(id);
    return { ...tpl, staged: staged ?? { sha256: tpl.source.sha256, size: tpl.source.size, repacked: false } };
};
/** A reference as the summary writes it: in words and by its link where its record was looked up. */
const written = (reference) =>
    citationOf(reference) === reference ? reference : `${citationOf(reference)} ${reference}`;

test('the summary of a crate names each template’s version, its checksum, its license and its references', () => {
    // A crate without templates has no such section.
    assert.deepEqual(templateSummaryLines([]), []);

    // One template, line for line.
    const fsl = stagedAs('mni152_t1_2mm');
    const lines = templateSummaryLines([fsl]);
    assert.deepEqual(lines, [
        '### Templates:',
        `- File: \`MNI152_T1_2mm.nii.gz\`: ${fsl.templateName} (MNI152NLin6Asym)`,
        `  - SHA-256: \`${fsl.source.sha256}\``,
        '  - TemplateFlow file: `tpl-MNI152NLin6Asym/tpl-MNI152NLin6Asym_res-2_T1w.nii.gz`',
        `  - Version: ${fsl.source.lastModified.slice(0, 10)}, version id \`${fsl.source.versionId}\``,
        `  - Address: ${TEMPLATEFLOW_BUCKET}/tpl-MNI152NLin6Asym/tpl-MNI152NLin6Asym_res-2_T1w.nii.gz?versionId=${fsl.source.versionId}`,
        `  - License: FSL license (\`LicenseRef-FMRIB-FSL\`). ${fsl.licenseInfo.summary}`,
        '  - License text: `licenses/MNI152NLin6Asym.txt`, as TemplateFlow publishes it beside the template',
        '  - References:',
        ...fsl.references.map((reference) => `    - ${written(reference)}`),
    ]);
    assert.notEqual(fsl.templateName, 'MNI152NLin6Asym');
    assert.match(lines[6], /non-commercial use only/);
    // A paper is given in words and by its link, any other reference as it is.
    assert.match(
        lines[9],
        /^ {4}- Evans AC, .*NeuroImage 62\(2\):911–922 \(2012\)\. https:\/\/doi\.org\/10\.1016\/j\.neuroimage\.2012\.01\.024$/,
    );
    assert.ok(lines.includes('    - https://fsl.fmrib.ox.ac.uk/fsl/fslwiki/Atlases'));

    // The checksum is the one of the file as it is in the crate: what the export staged.
    const repacked = stagedAs('mni152_t1_2mm', { sha256: 'f'.repeat(64), size: 12345, repacked: true });
    assert.equal(templateSummaryLines([repacked])[2], `  - SHA-256: \`${'f'.repeat(64)}\``);
    assert.equal(templateSummaryLines([getTemplateById('mni152_t1_2mm')])[2], lines[2]);

    // Several templates: an entry each, in the order they were staged, and nothing between the entries.
    const several = [
        'mni152_schaefer_400_7n_2mm',
        'mni152_nlin2009casym_harvard_oxford_cortical_2mm',
        'fsaverage_std_sphere_lh',
        'fsaverage_pial_lh',
    ].map((id) => stagedAs(id));
    const all = templateSummaryLines(several);
    assert.equal(all[0], '### Templates:');
    for (const line of all.slice(1)) assert.match(line, /^(?:- File: `| {2}- | {4}- )/);
    const starts = all.flatMap((line, index) => (line.startsWith('- File: ') ? [index] : []));
    assert.deepEqual(
        starts.map((index) => all[index].split('`')[1]),
        several.map((tpl) => tpl.filename),
    );
    const entryOf = (n) => all.slice(starts[n], starts[n + 1] ?? all.length);
    const [schaefer, harvard, sphere, pial] = several;

    // An atlas with a license and a text of its own, drawn in a template that asks for more.
    assert.deepEqual(entryOf(0).slice(5, 11), [
        `  - Atlas: ${schaefer.atlas.name} (Schaefer2018)`,
        '  - License: `MIT`, the license TemplateFlow gives for the atlas.',
        '  - License text: `licenses/MNI152NLin6Asym_MIT.txt`, as TemplateFlow publishes it for the atlas',
        '  - License of the template the atlas is drawn in: FSL license (`LicenseRef-FMRIB-FSL`). Non-commercial use only.',
        `  - Comes with: \`tpl-MNI152NLin6Asym_atlas-Schaefer2018_seg-7n_scale-400_dseg.tsv\`, version id \`${schaefer.companions[0].versionId}\``,
        '  - References:',
    ]);
    assert.deepEqual(
        entryOf(0).slice(11),
        schaefer.references.map((reference) => `    - ${written(reference)}`),
    );
    // An atlas whose license TemplateFlow names without publishing its text: a link stands in for the text.
    assert.deepEqual(entryOf(1).slice(5, 9), [
        `  - Atlas: ${harvard.atlas.name} (HOCPA)`,
        '  - License: CC BY-SA 4.0 (`CC-BY-SA-4.0`), the license TemplateFlow gives for the atlas.',
        '  - License text: https://creativecommons.org/licenses/by-sa/4.0/ (none is in this crate: TemplateFlow publishes none for this atlas)',
        '  - License of the template the atlas is drawn in: MNI license (`LicenseRef-HPND-MNI`).',
    ]);
    assert.ok(harvard.companions.length > 0);
    assert.deepEqual(
        entryOf(1).filter((line) => line.startsWith('  - Comes with: ')),
        harvard.companions.map(
            (companion) => `  - Comes with: \`${companion.filename}\`, version id \`${companion.versionId}\``,
        ),
    );
    // A file with a license of its own.
    assert.deepEqual(entryOf(2).slice(5, 10), [
        `  - License: HCP Pipelines license (\`LicenseRef-HCPpipelines\`), the license TemplateFlow gives for this file. ${sphere.licenseInfo.summary}`,
        '  - License text: `licenses/fsaverage_LicenseRef-HCPpipelines.txt`, as TemplateFlow publishes it for this file',
        '  - License of the template the file belongs to: FreeSurfer license (`LicenseRef-FreeSurfer`).',
        `  - Comes with: \`tpl-fsaverage_den-164k_desc-std_sphere.json\`, version id \`${sphere.companions[0].versionId}\``,
        '  - References:',
    ]);
    // A file under its template's license: no atlas, no second license, and nothing that comes with it.
    assert.deepEqual(entryOf(3).slice(5, 8), [
        `  - License: FreeSurfer license (\`LicenseRef-FreeSurfer\`). ${pial.licenseInfo.summary}`,
        '  - License text: `licenses/fsaverage.txt`, as TemplateFlow publishes it beside the template',
        '  - References:',
    ]);

    // The license lines for what other templates publish.
    const withLicense = (licenseInfo) =>
        templateSummaryLines([{ ...fsl, licenseInfo }])
            .filter((line) => line.startsWith('  - License'))
            .map((line) => line.slice('  - '.length));
    const info = (id, extra = {}) => ({
        ...templateLicenseInfo({ licenseId: id }),
        file: null,
        ...extra,
    });
    assert.deepEqual(withLicense(info('CC0-1.0')), [
        'License: CC0 1.0 (`CC0-1.0`).',
        'License text: https://creativecommons.org/publicdomain/zero/1.0/ (none is in this crate: TemplateFlow publishes none beside this template)',
    ]);
    // A license without a summary of its own: the one thing a user has to know.
    assert.equal(
        withLicense(info('CC-BY-NC-4.0'))[0],
        'License: CC BY-NC 4.0 (`CC-BY-NC-4.0`). Non-commercial use only.',
    );
    assert.equal(licenseTerms(info('CC-BY-NC-4.0')), 'Non-commercial use only.');
    assert.equal(licenseTerms(info('CC0-1.0')), '');
    assert.equal(licenseTerms(undefined), '');
    assert.match(
        withLicense(info('LicenseRef-D99'))[0],
        /^License: D99 terms \(`LicenseRef-D99`\)\. The atlas may not be modified or redistributed/,
    );
    // An identifier the table does not hold: named, and nothing said about what it allows.
    assert.deepEqual(withLicense(info('LicenseRef-Other')), [
        'License: `LicenseRef-Other`.',
        'License text: none in this crate, because TemplateFlow publishes none beside this template.',
    ]);
    // A template that names no license, with and without a text of its own.
    const unnamed = { ...templateLicenseInfo({ wording: 'See LICENSE file' }), file: null };
    assert.equal(
        withLicense(unnamed)[0],
        'License: the template says "See LICENSE file" and names no license by an identifier.',
    );
    assert.equal(
        withLicense({ ...unnamed, file: { filename: 'licenses/SomeTemplate.txt' } })[1],
        'License text: `licenses/SomeTemplate.txt`, as TemplateFlow publishes it beside the template',
    );
    assert.equal(
        withLicense({ ...templateLicenseInfo(), file: null })[0],
        'License: not stated in what TemplateFlow publishes for this template.',
    );
    // An atlas without terms of its own: the template's license, said to be the template's.
    assert.equal(
        withLicense({ ...templateFileLicense({ licenseId: 'CC0-1.0', atlas: { id: 'X' } }), file: null })[0],
        `License: CC0 1.0 (\`CC0-1.0\`). ${ATLAS_TERMS_NOTE}`,
    );
});

test('the files that go along with the templates of a crate are listed once each', () => {
    const sides = templateSideFiles(
        [
            'mni152_nlin2009casym_t1_1mm',
            'mni152_nlin2009casym_t1_1mm_brain',
            'mni152_t1_1mm',
            'mni152_schaefer_400_7n_2mm',
            'mni152_schaefer_400_7n_1mm',
            'mni152_harvard_oxford_cortical_2mm',
            'fsaverage_std_sphere_lh',
            'fsaverage_std_sphere_rh',
        ].map((id) => getTemplateById(id)),
    );
    assert.deepEqual(
        sides.map((file) => [file.role, file.filename, file.role === 'license' ? file.template : file.template.id]),
        [
            // One license text however many templates share it.
            ['license', 'licenses/MNI152NLin2009cAsym.txt', 'MNI152NLin2009cAsym'],
            ['license', 'licenses/MNI152NLin6Asym.txt', 'MNI152NLin6Asym'],
            // One label table for an atlas at both resolutions, and the text of the atlas's own license.
            [
                'companion',
                'tpl-MNI152NLin6Asym_atlas-Schaefer2018_seg-7n_scale-400_dseg.tsv',
                'mni152_schaefer_400_7n_2mm',
            ],
            ['license', 'licenses/MNI152NLin6Asym_MIT.txt', 'MNI152NLin6Asym'],
            // An atlas whose license has no published text: its table and its description, and no text.
            ['companion', 'tpl-MNI152NLin6Asym_atlas-HOCPA_dseg.tsv', 'mni152_harvard_oxford_cortical_2mm'],
            ['companion', 'tpl-MNI152NLin6Asym_atlas-HOCPA_dseg.json', 'mni152_harvard_oxford_cortical_2mm'],
            // What the two hemispheres of a sphere share.
            ['companion', 'tpl-fsaverage_den-164k_desc-std_sphere.json', 'fsaverage_std_sphere_lh'],
            ['license', 'licenses/fsaverage_LicenseRef-HCPpipelines.txt', 'fsaverage'],
        ],
    );
    // A text is marked as the template's own, or as the one of files and atlases that have their own license.
    assert.deepEqual(
        sides.filter((file) => file.role === 'license').map((file) => [file.own, file.license.id]),
        [
            [false, 'LicenseRef-HPND-MNI'],
            [false, 'LicenseRef-FMRIB-FSL'],
            [true, 'MIT'],
            [true, 'LicenseRef-HCPpipelines'],
        ],
    );
    // Each is a pinned file of TemplateFlow.
    for (const file of sides) {
        assert.ok(isTemplatePath(file.path), file.filename);
        assert.ok(isVersionId(file.versionId), file.filename);
        assert.match(file.sha256, HEX64, file.filename);
    }
    assert.deepEqual(templateSideFiles([]), []);
});

/* ── The app: wiring, the crate, the agent API ────────────────── */

// The export module imports file-saver for the editor's download button. That package
// cannot be imported by name outside a browser bundle, and nothing here saves a file.
const withoutFileSaver = {
    name: 'test:file-saver',
    enforce: 'pre',
    resolveId: (id) => (id === 'file-saver' ? '\0file-saver' : null),
    load: (id) => (id === '\0file-saver' ? 'export const saveAs = () => {};' : null),
};
// A configuration that differs from the development server's makes Vite throw away the
// dependency cache in node_modules/.vite. This server keeps its cache in a folder of its
// own and bundles no dependencies, as the one of test_execution.mjs does.
const server = await createServer({
    server: { middlewareMode: true, hmr: { server: createHttpServer() }, watch: null },
    appType: 'custom',
    // An export fetches its files from the base path, which fixtures.servePublic answers from public/.
    base: '/',
    plugins: [withoutFileSaver],
    ssr: { noExternal: ['file-saver'] },
    cacheDir: path.join(os.tmpdir(), 'nibuild-authoring-tests-vite'),
    optimizeDeps: { noDiscovery: true, include: [] },
});
after(() => server.close());
const load = (module) => server.ssrLoadModule('/src/' + module + '.js');
const fixtures = await server.ssrLoadModule('/utils/execution_tests/_fixtures.js');
const { getToolIO, checkTypeCompatibility } = await load('utils/edgeMappingUtils');
const TOOLS = [
    'bet',
    'flirt',
    'fnirt',
    'fslmeants',
    'antsBrainExtraction.sh',
    'wb_command_volume_to_surface_mapping',
    'wb_command_metric_resample',
    'wb_command_surface_resample',
    'mris_convert',
    'mris_inflate',
];

const templateNode = (id, templateId) =>
    fixtures.canvasNode(id, getTemplateById(templateId).label, { isDummy: true, isStandardTemplate: true, templateId });
const wire = (id, source, target, sourceOutput, targetInput) => ({
    id,
    source,
    target,
    data: { mappings: [{ sourceOutput, targetInput }] },
});
const offer = (templateId) => getToolIO({ isDummy: true, isStandardTemplate: true, templateId }).outputs[0];
const accepts = (label, name) => getToolIO({ label }).inputs.find((input) => input.name === name);
const fits = (templateId, label, name) => {
    const output = offer(templateId);
    const input = accepts(label, name);
    return checkTypeCompatibility(output.type, input.type, output.extensions, input.acceptedExtensions);
};

test('a template node connects to the inputs that take its kind of file, and to no others', () => {
    fixtures.loadTools(TOOLS);
    assert.deepEqual(offer('fsaverage_pial_lh'), {
        name: 'fsaverage_pial_lh',
        type: 'File',
        label: 'fsaverage pial surface (left hemisphere)',
        description: getTemplateById('fsaverage_pial_lh').citation,
        extensions: ['.surf.gii', '.gii'],
    });
    assert.deepEqual(offer('mni152_t1_2mm_brain_mask').extensions, ['.nii.gz']);
    // A surface into Connectome Workbench, which asks for ".surf.gii": used to be an "Extension mismatch".
    assert.deepEqual(fits('fsaverage_pial_lh', 'wb_command_volume_to_surface_mapping', 'surface'), {
        compatible: true,
    });
    assert.deepEqual(fits('fsaverage_pial_rh', 'wb_command_volume_to_surface_mapping', 'ribbon_outer_surf'), {
        compatible: true,
    });
    // An image into the tools that take images.
    assert.deepEqual(fits('mni152_t1_2mm', 'flirt', 'reference'), { compatible: true });
    assert.deepEqual(fits('mni152_nlin2009casym_t1_1mm', 'wb_command_volume_to_surface_mapping', 'volume_file'), {
        compatible: true,
    });
    // A surface is not an image, nor an image a surface.
    for (const [templateId, label, name] of [
        ['fsaverage_pial_lh', 'flirt', 'reference'],
        ['fsaverage_pial_lh', 'bet', 'input'],
        ['mni152_t1_2mm', 'wb_command_volume_to_surface_mapping', 'surface'],
    ]) {
        const result = fits(templateId, label, name);
        assert.equal(result.compatible, false, `${templateId} -> ${label}.${name}`);
        assert.equal(result.isExtensionMismatch, true);
    }
    // A GIFTI surface into a tool that lists FreeSurfer's own surface files: allowed, and said.
    const crossed = fits('fsaverage_pial_lh', 'mris_inflate', 'input');
    assert.equal(crossed.compatible, true);
    assert.equal(crossed.isExtensionWarning, true);
    // A node that names no template the registry holds is a plain input node.
    assert.equal(getToolIO({ isDummy: true, isStandardTemplate: true, templateId: 'gone' }).isGeneric, true);
});

/** The inputs that each hint of the menu names ("e.g. the label input of fslmeants"). */
const HINTED_INPUTS = {
    'FLIRT reference': [['flirt', 'reference']],
    'the reference mask of FNIRT': [['fnirt', 'refmask']],
    'the label input of fslmeants': [['fslmeants', 'label']],
    'the template, brain probability mask and registration mask inputs of antsBrainExtraction.sh': [
        ['antsBrainExtraction.sh', 'template'],
        ['antsBrainExtraction.sh', 'brain_probability_mask'],
        ['antsBrainExtraction.sh', 'registration_mask'],
    ],
    'the surface inputs of wb_command_volume_to_surface_mapping': [
        ['wb_command_volume_to_surface_mapping', 'surface'],
        ['wb_command_volume_to_surface_mapping', 'ribbon_inner_surf'],
        ['wb_command_volume_to_surface_mapping', 'ribbon_outer_surf'],
    ],
    'the sphere, area surface and area metric inputs of wb_command_metric_resample': [
        ['wb_command_metric_resample', 'current_sphere'],
        ['wb_command_metric_resample', 'new_sphere'],
        ['wb_command_metric_resample', 'area_surfs_current'],
        ['wb_command_metric_resample', 'area_surfs_new'],
        ['wb_command_metric_resample', 'area_metrics_current'],
        ['wb_command_metric_resample', 'area_metrics_new'],
    ],
    'the surface input of wb_command_surface_resample': [['wb_command_surface_resample', 'surface_in']],
    'the annotation input of mris_convert': [['mris_convert', 'annot_file']],
};

test('every template connects, without a warning, to an input that its menu text names', () => {
    fixtures.loadTools(TOOLS);
    for (const inputs of Object.values(HINTED_INPUTS)) {
        for (const [label, name] of inputs) assert.ok(accepts(label, name), `${label} has no input "${name}"`);
    }
    const hinted = new Set();
    for (const tpl of STANDARD_TEMPLATES) {
        const hint = tpl.use ?? 'FLIRT reference';
        hinted.add(hint);
        const inputs = HINTED_INPUTS[hint];
        assert.ok(inputs, `${tpl.id}: no input is listed here for the hint "${hint}"`);
        const taken = inputs.filter(([label, name]) => {
            const result = fits(tpl.id, label, name);
            return result.compatible && !result.isExtensionWarning;
        });
        assert.ok(taken.length > 0, `${tpl.id} (${tpl.extensions[0]}) fits none of: ${hint}`);
    }
    assert.deepEqual([...hinted].sort(), Object.keys(HINTED_INPUTS).sort());
});

test('the files added with TemplateFlow 2.0 connect to the inputs they are for, and to no input of another kind', () => {
    fixtures.loadTools(TOOLS);
    for (const [templateId, label, name] of [
        // Atlases and masks into the tools that read regions and masks.
        ['mni152_schaefer_400_7n_2mm', 'fslmeants', 'label'],
        ['mni152_nlin2009casym_harvard_oxford_subcortical_1mm', 'fslmeants', 'label'],
        ['mni152_nlin2009casym_t1_2mm_brain_mask', 'fslmeants', 'mask'],
        ['mni152_t1_2mm_brain_mask_dil', 'fnirt', 'refmask'],
        ['mni152_nlin2009casym_t1_2mm', 'flirt', 'reference'],
        // The set that ANTs extracts a brain with.
        ['oasis30ants_t1_1mm', 'antsBrainExtraction.sh', 'template'],
        ['oasis30ants_brain_probability_1mm', 'antsBrainExtraction.sh', 'brain_probability_mask'],
        ['oasis30ants_registration_mask_1mm', 'antsBrainExtraction.sh', 'registration_mask'],
        ['mni152_nlin2009casym_brain_probability_1mm', 'antsBrainExtraction.sh', 'brain_probability_mask'],
        // Resampling between fsaverage and fsLR: spheres, surfaces to take areas from, and the areas themselves.
        ['fsaverage_std_sphere_lh', 'wb_command_metric_resample', 'current_sphere'],
        ['fslr_32k_sphere_lh', 'wb_command_metric_resample', 'new_sphere'],
        ['fslr_32k_fsaverage_sphere_rh', 'wb_command_surface_resample', 'new_sphere'],
        ['fsaverage_sphere_rh', 'wb_command_surface_resample', 'current_sphere'],
        ['fsaverage_midthickness_lh', 'wb_command_metric_resample', 'area_surfs_current'],
        ['fslr_32k_midthickness_lh', 'wb_command_metric_resample', 'area_surfs_new'],
        ['fsaverage_vertex_areas_lh', 'wb_command_metric_resample', 'area_metrics_current'],
        ['fslr_32k_vertex_areas_rh', 'wb_command_metric_resample', 'area_metrics_new'],
        ['fslr_32k_inflated_lh', 'wb_command_surface_resample', 'surface_in'],
        ['fslr_32k_veryinflated_rh', 'wb_command_surface_resample', 'surface_in'],
        ['fsaverage_white_lh', 'wb_command_volume_to_surface_mapping', 'ribbon_inner_surf'],
        // The one input among the tools that takes a label file in GIFTI format.
        ['fslr_32k_cortex_mask_lh', 'mris_convert', 'annot_file'],
    ]) {
        assert.deepEqual(fits(templateId, label, name), { compatible: true }, `${templateId} -> ${label}.${name}`);
    }
    assert.deepEqual(offer('fslr_32k_vertex_areas_lh').extensions, ['.shape.gii', '.gii']);
    assert.deepEqual(offer('fslr_32k_cortex_mask_lh').extensions, ['.label.gii', '.gii']);
    assert.deepEqual(offer('oasis30ants_brain_probability_1mm').extensions, ['.nii.gz']);
    for (const [templateId, label, name] of [
        // A label file is no metric, areas are no surface, a surface is no areas, and a volume is neither.
        ['fslr_32k_cortex_mask_lh', 'wb_command_metric_resample', 'current_roi'],
        ['fslr_32k_vertex_areas_lh', 'wb_command_metric_resample', 'current_sphere'],
        ['fslr_32k_sphere_lh', 'wb_command_metric_resample', 'area_metrics_new'],
        ['mni152_schaefer_400_7n_2mm', 'wb_command_metric_resample', 'metric_in'],
        ['oasis30ants_t1_1mm', 'wb_command_surface_resample', 'surface_in'],
        ['fslr_32k_sphere_lh', 'fslmeants', 'label'],
        ['fsaverage_vertex_areas_lh', 'antsBrainExtraction.sh', 'template'],
    ]) {
        const result = fits(templateId, label, name);
        assert.equal(result.compatible, false, `${templateId} -> ${label}.${name}`);
        assert.equal(result.isExtensionMismatch, true, `${templateId} -> ${label}.${name}`);
    }
});

/** A canvas with bet fed by one template, and three more template nodes that are wired to nothing. */
const canvas = () => ({
    name: 'demo',
    nodes: [
        templateNode('t1', 'mni152_t1_2mm'),
        templateNode('t2', 'mni152_t1_2mm'),
        templateNode('t3', 'mni152_nlin2009casym_t1_1mm'),
        templateNode('t4', 'fsaverage_pial_lh'),
        fixtures.canvasNode('n1', 'bet'),
    ],
    edges: [wire('e1', 't1', 'n1', 'mni152_t1_2mm', 'input')],
});
async function exported(graph, replace) {
    fixtures.loadTools(TOOLS);
    const restore = fixtures.servePublic(replace);
    try {
        const { blob, warnings } = await (
            await load('hooks/generateWorkflow')
        ).buildWorkflowCrate((await load('hooks/generateWorkflow')).prepareEditorCanvas(graph), graph.name);
        const zip = await (await import('jszip')).default.loadAsync(await blob.arrayBuffer());
        const files = {};
        for (const [name, entry] of Object.entries(zip.files))
            if (!entry.dir) files[name] = await entry.async('nodebuffer');
        return { files, warnings };
    } finally {
        restore();
    }
}
const entity = (metadata, id) => metadata['@graph'].filter((item) => item['@id'] === id);

/** The part of workflow_summary.md about the templates, from its heading to the line before the edges. */
const templatesSection = (summary) => {
    const from = summary.indexOf('\n### Templates:\n');
    const to = summary.indexOf('\n### Edges\n');
    assert.ok(from !== -1 && to !== -1, 'the summary has a section on the templates and one on the edges');
    assert.ok(
        summary.indexOf('### Nodes:\n') < from && from < to,
        'the templates come after the nodes, before the edges',
    );
    return summary.slice(from, to);
};
/** Every file of the crate is a part of it, and each part is described once. */
function checkParts(metadata, files) {
    const parts = entity(metadata, './')[0].hasPart.map((part) => part['@id']);
    assert.deepEqual(
        parts.filter((id) => id !== 'data/').sort(),
        Object.keys(files)
            .filter((name) => name !== 'ro-crate-metadata.json')
            .sort(),
    );
    for (const id of parts) assert.equal(entity(metadata, id).length, 1, `${id} is described once`);
    const ids = metadata['@graph'].map((item) => item['@id']);
    assert.equal(new Set(ids).size, ids.length, 'an entity is described twice');
    // Every paper and license an entity points at is described in the crate.
    for (const item of metadata['@graph'].filter(
        (one) => one['@id'].startsWith('data/') && one['@type'] === 'File',
    )) {
        for (const reference of [...(item.citation ?? []), item.license].filter(
            (one) => one && typeof one === 'object',
        )) {
            assert.equal(entity(metadata, reference['@id']).length, 1, `${item['@id']} points at ${reference['@id']}`);
        }
    }
}

test('a crate holds each template once, as its pinned version, with its license text, and its summary says which version', async () => {
    const { files } = await exported(canvas());
    const staged = Object.keys(files)
        .filter((name) => name.startsWith('data/'))
        .sort();
    assert.deepEqual(staged, [
        'data/MNI152NLin2009cAsym_T1_1mm.nii.gz',
        'data/MNI152_T1_2mm.nii.gz',
        'data/fsaverage_lh.pial.surf.gii',
        'data/licenses/MNI152NLin2009cAsym.txt',
        'data/licenses/MNI152NLin6Asym.txt',
        'data/licenses/fsaverage.txt',
    ]);
    // In the order the canvas holds them.
    const ids = ['mni152_t1_2mm', 'mni152_nlin2009casym_t1_1mm', 'fsaverage_pial_lh'];
    for (const id of ids) {
        const tpl = getTemplateById(id);
        const bytes = files[`data/${tpl.filename}`];
        assert.equal(bytes.length, tpl.source.size, id);
        assert.equal(sha256(bytes), tpl.source.sha256, id);
        const text = tpl.licenseInfo.file;
        assert.equal(sha256(files[`data/${text.filename}`]), text.sha256, text.filename);
    }
    assert.match(files['data/licenses/MNI152NLin2009cAsym.txt'].toString(), /Copyright/);

    // The workflow takes the wired template as an input, and the job file points at the staged file.
    const workflow = YAML.load(files['workflows/demo.cwl'].toString().replace(/^#!.*\n/, ''));
    assert.deepEqual(workflow.inputs.mni152_t1_2mm, { type: 'File' });
    assert.equal(workflow.steps.bet.in.input, 'mni152_t1_2mm');
    assert.deepEqual(YAML.load(files['workflows/demo_job.yml'].toString()).mni152_t1_2mm, {
        class: 'File',
        path: '../data/MNI152_T1_2mm.nii.gz',
    });

    // workflow_summary.md says which version of which file each template is: one entry for each, staged as pinned.
    const summary = files['workflow_summary.md'].toString();
    assert.equal(templatesSection(summary), `\n${templateSummaryLines(ids.map((id) => stagedAs(id))).join('\n')}\n`);
    for (const id of ids) {
        const tpl = getTemplateById(id);
        assert.ok(summary.includes(`- File: \`${tpl.filename}\`: ${tpl.templateName} (${tpl.template})\n`), id);
        assert.ok(summary.includes(`  - SHA-256: \`${sha256(files[`data/${tpl.filename}`])}\`\n`), id);
        assert.ok(summary.includes(`  - Address: ${tpl.source.url}\n`), id);
    }
    // The edge from the template's node is listed with the others.
    assert.ok(summary.includes('- MNI152 T1 (2 mm).`mni152_t1_2mm` → bet.`input`\n'));
    // No file of the crate is about the templates alone, and none points at one.
    assert.deepEqual(
        Object.keys(files).filter((name) => /TEMPLATES/.test(name)),
        [],
    );
    for (const [name, bytes] of Object.entries(files)) {
        if (/\.(md|json|sh|txt|cwl|yml)$/.test(name)) assert.doesNotMatch(bytes.toString(), /TEMPLATES\.md/, name);
    }

    // The metadata: every file of the crate is a part, and each part is described once.
    const metadata = JSON.parse(files['ro-crate-metadata.json'].toString());
    checkParts(metadata, files);
    const tpl = getTemplateById('mni152_t1_2mm');
    const [image] = entity(metadata, 'data/MNI152_T1_2mm.nii.gz');
    assert.deepEqual(image, {
        '@id': 'data/MNI152_T1_2mm.nii.gz',
        '@type': 'File',
        name: 'MNI152 T1 (2 mm)',
        description:
            'Standard reference template (MNI152, T1w, 2mm): the file tpl-MNI152NLin6Asym/tpl-MNI152NLin6Asym_res-2_T1w.nii.gz of TemplateFlow.',
        contentSize: String(tpl.source.size),
        identifier: `sha256:${tpl.source.sha256}`,
        version: tpl.source.versionId,
        dateModified: tpl.source.lastModified,
        url: { '@id': tpl.source.url },
        license: { '@id': 'data/licenses/MNI152NLin6Asym.txt' },
        citation: [
            ...tpl.references.map((reference) => (doiOf(reference) ? { '@id': reference } : reference)),
            { '@id': `https://doi.org/${TEMPLATEFLOW_DOI}` },
        ],
    });
    // The license of the FSL set travels with the crate, and what it allows is said with it.
    const [fsl] = entity(metadata, 'data/licenses/MNI152NLin6Asym.txt');
    assert.deepEqual(
        [fsl['@type'], fsl.identifier, fsl.encodingFormat],
        ['File', 'LicenseRef-FMRIB-FSL', 'text/plain'],
    );
    assert.equal(fsl.name, 'FSL license: the license of the MNI152NLin6Asym template');
    assert.equal(
        fsl.description,
        `The license text that TemplateFlow publishes beside the template. ${tpl.licenseInfo.summary}`,
    );
    assert.match(fsl.description, /non-commercial use only/);
    assert.deepEqual(fsl.url, { '@id': tpl.licenseInfo.file.url });
    // So does the MNI's notice.
    const [mni] = entity(metadata, 'data/MNI152NLin2009cAsym_T1_1mm.nii.gz');
    assert.deepEqual(mni.license, { '@id': 'data/licenses/MNI152NLin2009cAsym.txt' });
    const [notice] = entity(metadata, 'data/licenses/MNI152NLin2009cAsym.txt');
    assert.equal(notice.identifier, 'LicenseRef-HPND-MNI');
    assert.equal(notice.encodingFormat, 'text/plain');
    const [paper] = entity(metadata, `https://doi.org/${TEMPLATEFLOW_DOI}`);
    assert.equal(paper['@type'], 'ScholarlyArticle');
    assert.match(paper.name, /^Ciric R, .*TemplateFlow/);
    assert.doesNotMatch(files['ro-crate-metadata.json'].toString(), /PDDL/);
    // The summary is described as the file that says so.
    assert.match(entity(metadata, 'workflow_summary.md')[0].description, /the reference templates it holds/);
});

test('a crate with atlases and a file under a license of its own holds what goes with each, and says whose license it is', async () => {
    const ids = ['mni152_schaefer_400_7n_2mm', 'mni152_harvard_oxford_cortical_2mm', 'fsaverage_std_sphere_lh'];
    const [schaefer, harvard, sphere] = ids.map((id) => getTemplateById(id));
    const graph = {
        name: 'demo',
        nodes: [
            ...ids.map((id, index) => templateNode(`t${index + 1}`, id)),
            // The same atlas a second time, at the other resolution: its table is shared.
            templateNode('t4', 'mni152_schaefer_400_7n_1mm'),
            fixtures.canvasNode('n1', 'fslmeants'),
        ],
        edges: [wire('e1', 't1', 'n1', 'mni152_schaefer_400_7n_2mm', 'label')],
    };
    const { files } = await exported(graph);
    const staged = Object.keys(files)
        .filter((name) => name.startsWith('data/'))
        .map((name) => name.slice('data/'.length))
        .sort();
    assert.deepEqual(staged, [
        'licenses/MNI152NLin6Asym_MIT.txt',
        'licenses/fsaverage_LicenseRef-HCPpipelines.txt',
        'tpl-MNI152NLin6Asym_atlas-HOCPA_dseg.json',
        'tpl-MNI152NLin6Asym_atlas-HOCPA_dseg.tsv',
        'tpl-MNI152NLin6Asym_atlas-HOCPA_seg-th25_res-2_dseg.nii.gz',
        'tpl-MNI152NLin6Asym_atlas-Schaefer2018_seg-7n_scale-400_dseg.tsv',
        'tpl-MNI152NLin6Asym_atlas-Schaefer2018_seg-7n_scale-400_res-1_dseg.nii.gz',
        'tpl-MNI152NLin6Asym_atlas-Schaefer2018_seg-7n_scale-400_res-2_dseg.nii.gz',
        'tpl-fsaverage_den-164k_desc-std_sphere.json',
        'tpl-fsaverage_hemi-L_den-164k_desc-std_sphere.surf.gii',
    ]);
    // Each is the pinned version: the files, what comes with them, and the license texts.
    const all = [...ids, 'mni152_schaefer_400_7n_1mm'].map((id) => getTemplateById(id));
    for (const tpl of all) {
        assert.equal(sha256(files[`data/${tpl.filename}`]), tpl.source.sha256, tpl.id);
        for (const side of [...tpl.companions, tpl.licenseInfo.file].filter(Boolean)) {
            assert.equal(sha256(files[`data/${side.filename}`]), side.sha256, side.filename);
        }
    }
    assert.match(
        files['data/licenses/MNI152NLin6Asym_MIT.txt'].toString(),
        /Permission is hereby granted/,
    );
    // A label table names the regions by the numbers in the image.
    const table = files[`data/${schaefer.companions[0].filename}`].toString().split('\n');
    assert.match(table[0], /^index\tname\b/);
    assert.equal(table.filter((line) => /^\d+\t/.test(line)).length, 400);

    // The atlas is the workflow's input, by its node's id, and the job file points at the staged image.
    const workflow = YAML.load(files['workflows/demo.cwl'].toString().replace(/^#!.*\n/, ''));
    assert.deepEqual(workflow.inputs.mni152_schaefer_400_7n_2mm, { type: 'File' });
    assert.equal(workflow.steps.fslmeants.in.label, 'mni152_schaefer_400_7n_2mm');
    assert.deepEqual(YAML.load(files['workflows/demo_job.yml'].toString()).mni152_schaefer_400_7n_2mm, {
        class: 'File',
        path: `../data/${schaefer.filename}`,
    });

    // The summary: an entry for each, with whose license it is and what comes with the file.
    const summary = files['workflow_summary.md'].toString();
    assert.equal(
        templatesSection(summary),
        `\n${templateSummaryLines(all.map((tpl) => stagedAs(tpl.id))).join('\n')}\n`,
    );
    for (const line of [
        '  - License: `MIT`, the license TemplateFlow gives for the atlas.',
        '  - License text: `licenses/MNI152NLin6Asym_MIT.txt`, as TemplateFlow publishes it for the atlas',
        '  - License of the template the atlas is drawn in: FSL license (`LicenseRef-FMRIB-FSL`). Non-commercial use only.',
        `  - Comes with: \`${schaefer.companions[0].filename}\`, version id \`${schaefer.companions[0].versionId}\``,
        '  - License text: https://creativecommons.org/licenses/by-sa/4.0/ (none is in this crate: TemplateFlow publishes none for this atlas)',
        '  - License text: `licenses/fsaverage_LicenseRef-HCPpipelines.txt`, as TemplateFlow publishes it for this file',
        '  - License of the template the file belongs to: FreeSurfer license (`LicenseRef-FreeSurfer`).',
    ]) {
        assert.ok(summary.includes(`${line}\n`), line);
    }

    // The metadata describes every file, and gives each the license it is under.
    const metadata = JSON.parse(files['ro-crate-metadata.json'].toString());
    checkParts(metadata, files);
    const described = (name) => entity(metadata, `data/${name}`)[0];
    const image = described(schaefer.filename);
    assert.deepEqual(image.license, { '@id': 'data/licenses/MNI152NLin6Asym_MIT.txt' });
    assert.equal(
        image.description,
        `Standard reference template (MNI152, atlas, 2mm): the file ${schaefer.source.path} of TemplateFlow. It is part of the atlas ${schaefer.atlas.name}.`,
    );
    assert.deepEqual(image.citation[0], { '@id': 'https://doi.org/10.1093/cercor/bhx179' });
    const mit = described('licenses/MNI152NLin6Asym_MIT.txt');
    assert.deepEqual(
        [mit.identifier, mit.name],
        ['MIT', 'MIT: the license of files of the MNI152NLin6Asym template that have a license of their own'],
    );
    assert.equal(
        mit.description,
        'The license text that TemplateFlow publishes with the template for the files under this license.',
    );
    // A license without a text in the crate is described by its name and its page.
    const byPage = { '@id': 'https://creativecommons.org/licenses/by-sa/4.0/' };
    assert.deepEqual(described(harvard.filename).license, byPage);
    assert.deepEqual(entity(metadata, byPage['@id']), [
        { ...byPage, '@type': 'CreativeWork', name: 'CC BY-SA 4.0', identifier: 'CC-BY-SA-4.0' },
    ]);
    // What comes with a file is under the file's license, and is named as that file's.
    const [tsv] = harvard.companions;
    assert.deepEqual(described(tsv.filename), {
        '@id': `data/${tsv.filename}`,
        '@type': 'File',
        name: tsv.filename,
        description: `Goes with ${harvard.filename}: the file ${tsv.path} of TemplateFlow.`,
        contentSize: String(tsv.size),
        version: tsv.versionId,
        url: { '@id': tsv.url },
        license: byPage,
    });
    assert.deepEqual(described(sphere.filename).license, {
        '@id': 'data/licenses/fsaverage_LicenseRef-HCPpipelines.txt',
    });
    assert.equal(described('licenses/fsaverage_LicenseRef-HCPpipelines.txt').identifier, 'LicenseRef-HCPpipelines');
});

test('a crate without template nodes holds nothing about templates', async () => {
    const { files } = await exported({ name: 'demo', nodes: [fixtures.canvasNode('n1', 'bet')], edges: [] });
    assert.deepEqual(
        Object.keys(files).filter((name) => name.startsWith('data/')),
        [],
    );
    const metadata = JSON.parse(files['ro-crate-metadata.json'].toString());
    assert.deepEqual(
        metadata['@graph'].filter((item) => /data\/.|doi\.org|license-/.test(item['@id'])),
        [],
    );
    // Nor has its summary a section on them: the edges follow the nodes.
    const summary = files['workflow_summary.md'].toString();
    assert.doesNotMatch(summary, /Templates/);
    assert.match(summary, /\n### Nodes:\n(?:.+\n)+\n### Edges\n/);
});

test('an export from a development server, which unpacks images on the way, checks the image and packs it again', async () => {
    const tpl = getTemplateById('mni152_t1_2mm');
    const image = gunzipSync(readFileSync(path.join('public', 'templates', tpl.filename)));
    const { files } = await exported(canvas(), { [`templates/${tpl.filename}`]: image });
    const bytes = files[`data/${tpl.filename}`];
    assert.deepEqual(gunzipSync(bytes), image);
    // The summary gives the checksum of the file as it is in the crate, whichever bytes the packing gave.
    const summary = files['workflow_summary.md'].toString();
    const staged = ['mni152_t1_2mm', 'mni152_nlin2009casym_t1_1mm', 'fsaverage_pial_lh'].map((id) =>
        stagedAs(id, id === tpl.id ? { sha256: sha256(bytes), size: bytes.length, repacked: true } : undefined),
    );
    assert.equal(templatesSection(summary), `\n${templateSummaryLines(staged).join('\n')}\n`);
    assert.ok(summary.includes(`  - SHA-256: \`${sha256(bytes)}\`\n`));
    // The metadata says that the image is the version and the packed bytes are not.
    const metadata = JSON.parse(files['ro-crate-metadata.json'].toString());
    const [described] = entity(metadata, `data/${tpl.filename}`);
    assert.equal(described.identifier, `sha256:${sha256(bytes)}`);
    assert.equal(described.contentSize, String(bytes.length));
    assert.match(described.description, /niBuild packed it again/);
    // The other templates of the same crate are untouched by this.
    const other = getTemplateById('fsaverage_pial_lh');
    const [surface] = entity(metadata, `data/${other.filename}`);
    assert.equal(surface.identifier, `sha256:${other.source.sha256}`);
    assert.doesNotMatch(surface.description, /packed it again/);
});

test('an export stops, naming the file, when a template is missing or is not its pinned version', async () => {
    const tpl = getTemplateById('mni152_nlin2009casym_t1_1mm');
    const stops = async (replace, pattern) => {
        await assert.rejects(exported(canvas(), replace), (error) => {
            assert.equal(error.code, 'ASSET_UNAVAILABLE');
            assert.match(error.message, pattern);
            return true;
        });
    };
    await stops(
        { [`templates/${tpl.filename}`]: null },
        /^Missing template MNI152NLin2009cAsym_T1_1mm\.nii\.gz: it is missing from this copy of niBuild$/,
    );
    await stops(
        { [`templates/${tpl.filename}`]: fixtures.APP_PAGE },
        /^Missing template MNI152NLin2009cAsym_T1_1mm\.nii\.gz: it is missing/,
    );
    await stops(
        { [`templates/${tpl.filename}`]: gz('some other image') },
        /holds other bytes than the pinned version\. Run `npm run templates:download`\.$/,
    );
    await stops(
        { [`templates/${tpl.filename}`]: Buffer.from('some other image, unpacked') },
        /holds other bytes than the pinned version/,
    );
    // The license text is a file of the crate like the image.
    await stops(
        { 'templates/licenses/MNI152NLin2009cAsym.txt': null },
        /^Missing template licenses\/MNI152NLin2009cAsym\.txt: it is missing/,
    );
    await stops(
        { 'templates/licenses/MNI152NLin2009cAsym.txt': 'Another notice.\n' },
        /^Missing template licenses\/MNI152NLin2009cAsym\.txt: this copy of niBuild holds other bytes/,
    );
    // A node that names a template this copy of niBuild does not know stops the export, as before.
    const unknown = canvas();
    unknown.nodes = [
        fixtures.canvasNode('t9', 'Gone', { isDummy: true, isStandardTemplate: true, templateId: 'gone' }),
        fixtures.canvasNode('n1', 'bet'),
    ];
    unknown.edges = [];
    await assert.rejects(exported(unknown), /Unknown standard template: gone/);
});

test('the agent API lists the templates in the shape its contract gives', async () => {
    const { catalogOperation } = await load('authoring/catalog');
    const { tools } = await load('authoring/tools');
    const ajv = new Ajv({ logger: false });
    const conforms = (name, result) => {
        const validate = ajv.compile(tools.find((tool) => tool.name === name).outputSchema);
        assert.ok(validate(JSON.parse(JSON.stringify(result))), `${name}: ${ajv.errorsText(validate.errors)}`);
    };
    const listed = await catalogOperation('nibuild_list_templates', {}, { checkAsset: () => true });
    conforms('nibuild_list_templates', listed);
    assert.deepEqual(
        listed.items.map((item) => item.templateId),
        STANDARD_TEMPLATES.map((tpl) => tpl.id).sort(),
    );
    const { template } = await catalogOperation(
        'nibuild_get_template',
        { templateId: 'fsaverage_pial_lh' },
        { checkAsset: () => true },
    );
    conforms('nibuild_get_template', { catalogVersion: listed.catalogVersion, template });
    const tpl = getTemplateById('fsaverage_pial_lh');
    assert.deepEqual(template, {
        templateId: 'fsaverage_pial_lh',
        label: tpl.label,
        family: 'fsaverage',
        modality: 'surface',
        resolution: 'fsaverage',
        filename: 'fsaverage_lh.pial.surf.gii',
        license: 'LicenseRef-FreeSurfer',
        citation: tpl.citation,
        // What it is, which inputs take it, what to cite and whether it may be used commercially.
        kind: 'surface',
        extensions: ['.surf.gii', '.gii'],
        references: tpl.references,
        commercialUse: tpl.licenseInfo.commercial,
        sourceUrl: tpl.source.url,
        available: true,
    });
    assert.ok(tpl.references.length > 0);
    assert.deepEqual(
        Object.fromEntries(listed.items.map((item) => [item.templateId, item.commercialUse])),
        Object.fromEntries(STANDARD_TEMPLATES.map((entry) => [entry.id, entry.licenseInfo.commercial])),
    );
    await assert.rejects(catalogOperation('nibuild_get_template', { templateId: 'nope' }), {
        code: 'TEMPLATE_NOT_FOUND',
    });
});
