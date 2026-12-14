// Checks of how an exported crate names its images: the file names that
// run_workflow.sh stores images under, compared with the CWL runner installed
// on this machine; the table that turns a tag into a build
// (src/utils/imageDigests.js); and the reference written for an image
// (imageReference in src/utils/cwlConstants.js).
// Run through test_settings.mjs, from the repository root.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { generateRunWorkflowSh, sifFileName, TOIL_PINNED_CWLTOOL } from '../../src/utils/workflowTemplates.js';
import { imageReference } from '../../src/utils/cwlConstants.js';
import { EMPTY_IMAGE_DIGESTS, IMAGE_DIGESTS, readImageDigests } from '../../src/utils/imageDigests.js';

const DIGEST = `sha256:${'ab12'.repeat(16)}`;
const OTHER_DIGEST = `sha256:${'0f'.repeat(32)}`;

/* ── File names ───────────────────────────────────────────────── */

/** An image reference and the file that holds it in the image folder. */
const NAMES = {
    'brainlife/fsl:latest': 'brainlife_s_fsl:latest.sif',
    'brainlife/fsl': 'brainlife_s_fsl:latest.sif',
    'afni/afni_make_build:latest': 'afni_s_afni___make___build:latest.sif',
    'nipreps/fmriprep:25.2.8': 'nipreps_s_fmriprep:25.2.8.sif',
    alpine: 'alpine:latest.sif',
    'docker.io/library/alpine:3.20': 'docker.io_s_library_s_alpine:3.20.sif',
    // A reference by digest has a colon of its own, so no ":latest" is added.
    [`brainlife/fsl@${DIGEST}`]: `brainlife_s_fsl@${DIGEST}.sif`,
    [`afni/afni_make_build@${DIGEST}`]: `afni_s_afni___make___build@${DIGEST}.sif`,
};

test('an image file is named after its reference: "_" as "___", "/" as "_s_", ":latest" when there is no colon', () => {
    for (const [reference, name] of Object.entries(NAMES)) assert.equal(sifFileName(reference), name, reference);
    const script = generateRunWorkflowSh('demo', [], Object.keys(NAMES), null);
    for (const [reference, name] of Object.entries(NAMES)) {
        assert.ok(script.includes(`fetch '${name}' '${reference}'\n`), reference);
    }
});

/** The line of public/scripts/toil-constraints.txt for a package, as its version. */
function pinnedVersion(project) {
    const lines = fs.readFileSync(path.join('public', 'scripts', 'toil-constraints.txt'), 'utf8').split(/\r?\n/);
    const line = lines.find((text) => text.toLowerCase().startsWith(`${project}==`));
    return line ? line.slice(project.length + 2) : null;
}

/**
 * Ask the runner installed for `python` (image_names.py), with a stand-in
 * `singularity` that reports `version`. Returns { skip } or the helper's answer.
 */
function askRunner(box, version, pairs) {
    const bin = fs.mkdtempSync(path.join(box, 'bin-'));
    // The runner only asks this program for its version.
    fs.writeFileSync(path.join(bin, 'singularity'), `#!/bin/sh\necho '${version}'\n`, { mode: 0o755 });
    const cache = fs.mkdtempSync(path.join(box, 'cache-'));
    const python = process.env.NIBUILD_TEST_PYTHON || 'python3';
    const run = spawnSync(
        python,
        [path.join('utils', 'execution_tests', 'image_names.py'), cache, ...pairs.map((pair) => pair.join('='))],
        { encoding: 'utf8', env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` } },
    );
    if (run.error) return { skip: `${python} could not be started: ${run.error.message}` };
    if (run.status === 3) return { skip: run.stdout.trim() };
    assert.equal(run.status, 0, `image_names.py failed:\n${run.stdout}\n${run.stderr}`);
    const answer = JSON.parse(run.stdout.trim().split('\n').pop());
    if (answer.cwltool !== TOIL_PINNED_CWLTOOL) {
        return { skip: `cwltool ${answer.cwltool} is installed here; the exported script runs ${TOIL_PINNED_CWLTOOL}` };
    }
    const pinned = pinnedVersion('cwl-utils');
    if (answer.cwlUtils !== pinned) {
        return { skip: `cwl-utils ${answer.cwlUtils} is installed here; toil-constraints.txt pins ${pinned}` };
    }
    return { ...answer, cache: fs.realpathSync(cache) };
}

test('the pinned runner looks for each image under the name the script stores it by', (t) => {
    const box = fs.mkdtempSync(path.join(os.tmpdir(), 'nibuild-names-'));
    t.after(() => fs.rmSync(box, { recursive: true, force: true }));
    // What the README names as usable: Apptainer 1.0 or newer, Singularity 3.0 or newer.
    for (const version of ['apptainer version 1.6.0', 'singularity-ce version 4.1.0', 'singularity version 3.8.4']) {
        const answer = askRunner(box, version, Object.entries(NAMES));
        if (answer.skip) return t.skip(answer.skip);
        assert.equal(answer.results.length, Object.keys(NAMES).length);
        for (const { reference, fileName, found, path: imagePath, files } of answer.results) {
            assert.equal(found, true, `${version}: ${reference} was not found as ${fileName}`);
            assert.equal(imagePath, path.join(answer.cache, fileName), `${version}: ${reference}`);
            // Nothing was linked or copied to another name.
            assert.deepEqual(files, [fileName], `${version}: ${reference}`);
        }
        t.diagnostic(`${version}: cwltool ${answer.cwltool} with cwl-utils ${answer.cwlUtils} agrees`);
    }

    // The check can tell names apart: a file under the name of an older scheme
    // is found too, but only as a second file under the current name.
    const older = askRunner(box, 'apptainer version 1.6.0', [['brainlife/fsl:latest', 'brainlife_fsl:latest.sif']]);
    assert.deepEqual(older.results[0].files, ['brainlife_fsl:latest.sif', 'brainlife_s_fsl:latest.sif']);
    assert.equal(older.results[0].path, path.join(older.cache, 'brainlife_s_fsl:latest.sif'));
    // And a name that no scheme gives is not found at all.
    const wrong = askRunner(box, 'apptainer version 1.6.0', [['brainlife/fsl:latest', 'fsl.sif']]);
    assert.equal(wrong.results[0].found, false);

    // The image for JavaScript expressions (cwl_utils/sandboxjs.py names it in its code).
    const { javascriptImage } = older;
    const script = generateRunWorkflowSh('demo', [], [], null);
    const line = /^ {2}fetch '([^']+)' '([^']+)'$/m.exec(script.slice(script.indexOf('InlineJavascriptRequirement')));
    assert.ok(line, 'the script fetches an image for JavaScript expressions');
    assert.ok(javascriptImage.files.includes(line[1]), `${line[1]} is not among ${javascriptImage.files}`);
    assert.deepEqual(
        javascriptImage.registryPrefixes.flatMap((prefix) => javascriptImage.images.map((image) => prefix + image)),
        [line[2]],
    );
});

/* ── The digest table ─────────────────────────────────────────── */

test('the digest table is read from what the build left, and anything unusable counts as no table', () => {
    // Nothing is injected into this bundle, as in `npm run dev` on a fresh checkout.
    assert.deepEqual(IMAGE_DIGESTS, EMPTY_IMAGE_DIGESTS);
    for (const raw of [undefined, null, '', 'not a table', 42, [], {}, { images: [] }, { images: 'x' }]) {
        assert.equal(readImageDigests(raw), EMPTY_IMAGE_DIGESTS, JSON.stringify(raw));
    }
    assert.deepEqual(readImageDigests({ images: {} }), { generated: null, images: {} });
    const table = readImageDigests({
        generated: '2026-12-01T10:00:00.000Z',
        source: 'https://hub.docker.com',
        images: {
            'brainlife/fsl': {
                latest: { digest: DIGEST, sameAs: '6.0.7.22', size: 1 },
                '6.0.4': { digest: OTHER_DIGEST, sameAs: 'not a tag!' },
                broken: { digest: 'sha256:abc' },
                tagOnly: { digest: 'latest' },
                upper: { digest: DIGEST.toUpperCase() },
                text: DIGEST,
            },
            'fnndsc/ants': { latest: { digest: 'brainlife/fsl:latest' } },
            'not/an-object': DIGEST,
        },
    });
    assert.deepEqual(table, {
        generated: '2026-12-01T10:00:00.000Z',
        images: {
            'brainlife/fsl': { latest: { digest: DIGEST, sameAs: '6.0.7.22' }, '6.0.4': { digest: OTHER_DIGEST } },
        },
    });
    assert.equal(readImageDigests({ generated: 'last week', images: {} }).generated, null);
    assert.equal(readImageDigests({ generated: 20261201, images: {} }).generated, null);
});

test('an image is written by its build when the table knows one, and by its tag otherwise', () => {
    const table = readImageDigests({
        generated: '2026-12-01T10:00:00.000Z',
        images: {
            'brainlife/fsl': { latest: { digest: DIGEST, sameAs: '6.0.7.22' }, '6.0.4': { digest: OTHER_DIGEST } },
        },
    });
    assert.deepEqual(imageReference('brainlife/fsl', 'latest', table), {
        image: 'brainlife/fsl',
        tag: 'latest',
        reference: `brainlife/fsl@${DIGEST}`,
        tagged: 'brainlife/fsl:latest',
        digest: DIGEST,
        sameAs: '6.0.7.22',
        pinned: true,
    });
    assert.equal(imageReference('brainlife/fsl', '6.0.4', table).reference, `brainlife/fsl@${OTHER_DIGEST}`);
    assert.equal(imageReference('brainlife/fsl', '6.0.4', table).sameAs, null);
    const byTag = {
        image: 'brainlife/fsl',
        tag: '6.0.5',
        reference: 'brainlife/fsl:6.0.5',
        tagged: 'brainlife/fsl:6.0.5',
        digest: null,
        sameAs: null,
        pinned: false,
    };
    assert.deepEqual(imageReference('brainlife/fsl', '6.0.5', table), byTag);
    assert.deepEqual(imageReference('brainlife/fsl', '6.0.5', EMPTY_IMAGE_DIGESTS), byTag);
    assert.deepEqual(imageReference('brainlife/fsl', '6.0.5'), byTag, 'the table of this bundle is empty');
    assert.equal(imageReference('fnndsc/ants', 'latest', table).pinned, false);
    // A name that every object answers to is not a known image or tag.
    for (const name of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
        assert.equal(imageReference(name, 'latest', table).pinned, false, name);
        assert.equal(imageReference('brainlife/fsl', name, table).pinned, false, name);
    }
    // A reference never carries a tag and a digest together.
    for (const tag of ['latest', '6.0.4', '6.0.5']) {
        const { reference } = imageReference('brainlife/fsl', tag, table);
        assert.equal(reference.includes('@') && reference.replace(/@sha256:/, '').includes(':'), false, reference);
    }
});
