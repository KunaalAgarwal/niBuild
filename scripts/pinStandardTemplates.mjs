#!/usr/bin/env node
/**
 * Pin niBuild's bundled reference templates to exact versions of the files in
 * TemplateFlow's storage, and write src/data/standardTemplatePins.js.
 *
 * TemplateFlow keeps every version of every file, and a file's name does not
 * say which version it is: the bytes behind a name can change (the changes
 * that moved three templates to TemplateFlow 2.0 in December 2026 replaced
 * the bytes of four files niBuild bundles). So for each file that
 * src/data/standardTemplates.js declares, this script records the newest
 * version's id, size, ETag and SHA-256, and for each template its license and
 * references, with what it says of the declared files in particular: the
 * license and references of an atlas, and a license that a file's own sidecar
 * names. The build then downloads exactly those versions
 * (scripts/downloadStandardTemplates.mjs), and a crate says which ones it holds.
 *
 * Usage, from the repository root:
 *
 *   node scripts/pinStandardTemplates.mjs           look up and write the pins (`npm run templates:pin`)
 *   node scripts/pinStandardTemplates.mjs --check   say what TemplateFlow has changed since; write nothing
 *
 * Run it by hand, read the difference it makes to the pins file, and commit
 * that: moving a template to new bytes is a change to review. Nothing runs it
 * during a build. `--check` exits with status 1 when the pins are behind.
 *
 * A file's bytes are read from public/templates/ when the copy there matches
 * the version's size and MD5, and downloaded otherwise.
 */

import { readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';

import * as prettier from 'prettier';

import { TEMPLATE_DECLARATIONS } from '../src/data/standardTemplates.js';
import { TEMPLATE_PINS } from '../src/data/standardTemplatePins.js';
import { licenseIdOf } from '../src/data/templateLicenses.js';
import {
    TEMPLATEFLOW_BUCKET,
    companionsOf,
    fileNameOfPath,
    parseTemplateFlowName,
    templateIdOfPath,
} from '../src/utils/templateflow.js';
import { getBytes, getText, isMd5, latestVersions, md5, sha256 } from './lib/templateflowS3.mjs';

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
export const OUTPUT = join(projectRoot, 'src', 'data', 'standardTemplatePins.js');
export const CACHE = join(projectRoot, 'public', 'templates');

/** The project's Prettier settings, for when its configuration file is not there. */
const STYLE = { singleQuote: true, semi: true, tabWidth: 4, trailingComma: 'all', printWidth: 120 };

/* ── What to pin ──────────────────────────────────────────────── */

/**
 * The files to pin, as a Map from the path in the bucket to the name of the
 * local copy under public/templates/ (which may hold the bytes already).
 */
export function wantedFiles(declarations) {
    const wanted = new Map();
    for (const declaration of declarations) {
        wanted.set(declaration.source.path, declaration.filename);
        for (const companion of declaration.companions ?? []) wanted.set(companion, fileNameOfPath(companion));
    }
    return wanted;
}

/** The templates the declarations draw on, in alphabetical order. */
export function wantedTemplates(declarations) {
    return [...new Set([...wantedFiles(declarations).keys()].map(templateIdOfPath))].sort();
}

/* ── Reading TemplateFlow ─────────────────────────────────────── */

const isGzip = (bytes) => bytes[0] === 0x1f && bytes[1] === 0x8b;
const strings = (value) =>
    Array.isArray(value)
        ? value.filter((item) => typeof item === 'string' && item.trim()).map((item) => item.trim())
        : [];
const text = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null);

/**
 * Pin one file: { versionId, etag, size, sha256, lastModified } of its newest
 * version, or null when the bucket has no such file. A gzip file also gets
 * `contentSha256`, the SHA-256 of what it unpacks to: a development server
 * hands the app the unpacked image (see src/utils/templateFetch.js).
 *   previous  the pin of an earlier run: kept when the version is the same
 *   cached    () => bytes of the local copy, or null
 */
export async function pinFile(path, { previous, cached = async () => null, ...options } = {}) {
    const found = (await latestVersions(path, options)).get(path);
    if (!found) return null;
    const { versionId, etag, size, lastModified } = found;
    const packed = path.endsWith('.gz');
    if (
        previous?.versionId === versionId &&
        previous.size === size &&
        previous.sha256 &&
        (!packed || previous.contentSha256)
    ) {
        const { sha256: sum, contentSha256 } = previous;
        return { versionId, etag, size, sha256: sum, ...(packed ? { contentSha256 } : {}), lastModified };
    }
    let bytes = await cached();
    if (!bytes || bytes.length !== size || !isMd5(etag) || md5(bytes) !== etag) {
        bytes = await getBytes(path, versionId, options);
    }
    if (bytes.length !== size) throw new Error(`${path}: ${bytes.length} bytes arrived, the listing says ${size}`);
    if (isMd5(etag) && md5(bytes) !== etag) throw new Error(`${path}: the bytes do not have the listed MD5`);
    if (packed && !isGzip(bytes)) throw new Error(`${path}: the file is not gzip, whatever its name says`);
    return {
        versionId,
        etag,
        size,
        sha256: sha256(bytes),
        ...(packed ? { contentSha256: sha256(gunzipSync(bytes)) } : {}),
        lastModified,
    };
}

/**
 * What a template publishes about itself:
 *   { name, license, licenseId, licenseFile, references, templateFlowVersion }
 * `license` is its own wording, `licenseId` the identifier in it (or in its
 * LICENSE file) and `licenseFile` the path of that file, each null when absent.
 */
export async function templateFacts(templateId, options = {}) {
    const folder = `tpl-${templateId}`;
    const text = await getText(`${folder}/template_description.json`, undefined, options);
    if (text === null) throw new Error(`TemplateFlow has no ${folder}/template_description.json`);
    let description;
    try {
        description = JSON.parse(text);
    } catch {
        throw new Error(`${folder}/template_description.json is not JSON`);
    }
    const licensePath = `${folder}/LICENSE`;
    const hasLicense = (await latestVersions(licensePath, options)).has(licensePath);
    const licenseText = hasLicense ? await getText(licensePath, undefined, options) : '';
    return {
        name: typeof description.Name === 'string' ? description.Name : templateId,
        license: typeof description.License === 'string' ? description.License : null,
        licenseId: licenseIdOf(description.License, licenseText ?? ''),
        licenseFile: hasLicense ? licensePath : null,
        references: strings(description.ReferencesAndLinks),
        templateFlowVersion:
            typeof description.TemplateFlowVersion === 'string' ? description.TemplateFlowVersion : null,
    };
}

/** A cell of TemplateFlow's atlas table that holds a list: JSON, or nothing. */
function listCell(cell) {
    try {
        return strings(JSON.parse(cell));
    } catch {
        return [];
    }
}

/**
 * The atlases of a template, from its table of atlases
 * (tpl-<id>_atlases.tsv, TemplateFlow 2):
 *   { Schaefer2018: { name, license, licenseId, description, references } }
 * `license` is the table's own wording and `licenseId` the identifier in it.
 */
export function atlasesOfTable(table) {
    const [header, ...rows] = (table ?? '').split(/\r?\n/).filter((line) => line.trim());
    if (!header) return {};
    const columns = header.split('\t').map((name) => name.trim());
    const atlases = {};
    for (const row of rows) {
        const cells = row.split('\t');
        const cell = (name) => (columns.includes(name) ? (cells[columns.indexOf(name)] ?? '').trim() : '');
        const id = cell('atlas_id').replace(/^atlas-/, '');
        if (!/^[A-Za-z0-9]+$/.test(id)) continue;
        atlases[id] = {
            name: cell('name') || id,
            license: cell('license') || null,
            licenseId: licenseIdOf(cell('license')),
            description: cell('description'),
            references: listCell(cell('references_and_links')),
        };
    }
    return atlases;
}

/**
 * What a JSON sidecar says about the files it describes that a crate has to
 * pass on: { license, licenseId, references }, or null when it says none of it.
 * `license` is its "License" as written and `licenseId` the identifier in it;
 * a wording that points to the template's LICENSE file names no license of
 * the files' own. `references` is its "ReferencesAndLinks".
 */
export function sidecarFacts(json) {
    let data;
    try {
        data = JSON.parse(json ?? '');
    } catch {
        return null;
    }
    if (data === null || typeof data !== 'object' || Array.isArray(data)) return null;
    const wording = text(data.License);
    const license = wording && !/see license/i.test(wording) ? wording : null;
    const references = strings(data.ReferencesAndLinks);
    if (!license && references.length === 0) return null;
    return { license, licenseId: licenseIdOf(license), references };
}

/**
 * What a template says about the declared files in particular, each part kept
 * only where there is something to keep:
 *   atlases       { Schaefer2018: { name, license, licenseId, references } } for the atlases the files belong to
 *   sidecars      { name: { license, licenseId, references } } for the JSON sidecars of the files that name either
 *   licenseTexts  { MIT: 'tpl-X/docs/licenses/MIT.txt' } for the licenses those two name, other than the
 *                 template's own, where TemplateFlow publishes the text
 * `paths` are the declared files of the template and `facts` what templateFacts() gave for it.
 * templateFileFacts() of src/utils/templateflow.js reads these for each bundled file.
 */
export async function declaredFileFacts(templateId, paths, facts = {}, options = {}) {
    const folder = `tpl-${templateId}/`;
    const names = paths.map((path) => path.slice(folder.length));
    const found = {};

    const atlasIds = new Set(names.map((name) => parseTemplateFlowName(name)?.entities.atlas).filter(Boolean));
    if (atlasIds.size > 0) {
        const table = atlasesOfTable(await getText(`${folder}tpl-${templateId}_atlases.tsv`, undefined, options));
        const atlases = {};
        for (const id of [...atlasIds].sort()) {
            if (!Object.hasOwn(table, id)) continue;
            const { name, license, licenseId, references } = table[id];
            atlases[id] = { name, license, licenseId, references };
        }
        if (Object.keys(atlases).length > 0) found.atlases = atlases;
    }

    const latest = await latestVersions(folder, options);
    const listed = [...latest.keys()].map((key) => key.slice(folder.length));
    const sidecars = {};
    for (const other of [...new Set(names.flatMap((name) => companionsOf(name, listed)))].sort()) {
        if (!other.endsWith('.json')) continue;
        // The version that was listed is the one that is read.
        const said = sidecarFacts(await getText(folder + other, latest.get(folder + other).versionId, options));
        if (said) sidecars[other] = said;
    }
    if (Object.keys(sidecars).length > 0) found.sidecars = sidecars;

    const texts = {};
    const named = [...Object.values(found.atlases ?? {}), ...Object.values(sidecars)].map((entry) => entry.licenseId);
    for (const id of [...new Set(named)].sort()) {
        const path = `${folder}docs/licenses/${id}.txt`;
        if (id && id !== facts.licenseId && latest.has(path)) texts[id] = path;
    }
    if (Object.keys(texts).length > 0) found.licenseTexts = texts;
    return found;
}

/** The names a template has given up, as a Map from the old file name to the new one (null: removed). */
export async function supersededNames(templateId, options = {}) {
    const text = await getText(`tpl-${templateId}/.renames.tsv`, undefined, options);
    const names = new Map();
    for (const line of (text ?? '').split(/\r?\n/).slice(1)) {
        const [from, to] = line.split('\t');
        if (from && to) names.set(from.trim(), to.trim() === 'n/a' ? null : to.trim());
    }
    return names;
}

/**
 * Look everything up. Returns { pins, failures, notes }: the pins as the app
 * reads them, the files that could not be pinned, and remarks for the person
 * running the script (a file TemplateFlow now calls by another name).
 */
export async function buildPins(
    declarations,
    {
        previous = { files: {}, templates: {} },
        readCache = async () => null,
        log = () => {},
        now = new Date(),
        ...options
    } = {},
) {
    const pins = { generated: now.toISOString(), bucket: TEMPLATEFLOW_BUCKET, files: {}, templates: {} };
    const failures = [];
    const notes = [];
    const wanted = wantedFiles(declarations);

    for (const templateId of wantedTemplates(declarations)) {
        try {
            const facts = await templateFacts(templateId, options);
            const declared = declarations
                .map((declaration) => declaration.source.path)
                .filter((path) => templateIdOfPath(path) === templateId);
            Object.assign(facts, await declaredFileFacts(templateId, declared, facts, options));
            pins.templates[templateId] = facts;
            // The license texts are among the files the site holds.
            if (facts.licenseFile) wanted.set(facts.licenseFile, null);
            for (const path of Object.values(facts.licenseTexts ?? {})) wanted.set(path, null);
            const renamed = await supersededNames(templateId, options);
            for (const path of wanted.keys()) {
                const name = path.slice(`tpl-${templateId}/`.length);
                if (templateIdOfPath(path) !== templateId || !renamed.has(name)) continue;
                const to = renamed.get(name);
                notes.push(
                    to
                        ? `${path}: TemplateFlow now calls this file ${to}; the old name is still served.`
                        : `${path}: TemplateFlow has withdrawn this file; the old name is still served.`,
                );
            }
            log(`tpl-${templateId}: license ${facts.licenseId ?? `not named ("${facts.license ?? ''}")`}`);
        } catch (error) {
            failures.push({ path: `tpl-${templateId}`, reason: error.message });
        }
    }

    // Sorted the same way on every machine, so that the pins file only changes when a pin does.
    for (const [path, cacheName] of [...wanted].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
        try {
            const pin = await pinFile(path, {
                previous: previous.files?.[path],
                cached: () => (cacheName ? readCache(cacheName) : null),
                ...options,
            });
            if (pin) pins.files[path] = pin;
            else failures.push({ path, reason: 'TemplateFlow has no such file' });
            log(`${path}: ${pin ? `${pin.size} bytes, version of ${pin.lastModified.slice(0, 10)}` : 'MISSING'}`);
        } catch (error) {
            failures.push({ path, reason: error.message });
        }
    }
    return { pins, failures, notes };
}

/* ── Comparing and writing ────────────────────────────────────── */

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** What differs between two sets of pins, one line each. Empty when only the date of the look-up does. */
export function describeChanges(previous, next) {
    const lines = [];
    const before = previous.files ?? {};
    for (const [path, pin] of Object.entries(next.files)) {
        const old = before[path];
        if (!old) lines.push(`${path}: not pinned before (${pin.size} bytes, ${pin.lastModified.slice(0, 10)})`);
        else if (old.versionId !== pin.versionId) {
            const bytes = old.sha256 === pin.sha256 ? 'same bytes' : 'DIFFERENT BYTES';
            lines.push(
                `${path}: new version, ${bytes} (${old.size} bytes of ${String(old.lastModified).slice(0, 10)} -> ` +
                    `${pin.size} bytes of ${pin.lastModified.slice(0, 10)})`,
            );
        } else if (!same(old, pin)) lines.push(`${path}: same version, record completed`);
    }
    for (const path of Object.keys(before)) if (!next.files[path]) lines.push(`${path}: no longer wanted`);
    for (const [id, facts] of Object.entries(next.templates)) {
        const old = previous.templates?.[id];
        if (!old) lines.push(`tpl-${id}: not described before`);
        else {
            for (const key of new Set([...Object.keys(old), ...Object.keys(facts)])) {
                if (!same(old[key], facts[key])) {
                    const written = (value) => JSON.stringify(value) ?? 'nothing';
                    lines.push(`tpl-${id}: ${key} was ${written(old[key])}, is ${written(facts[key])}`);
                }
            }
        }
    }
    for (const id of Object.keys(previous.templates ?? {})) {
        if (!next.templates[id]) lines.push(`tpl-${id}: no longer wanted`);
    }
    return lines;
}

/** The text of src/data/standardTemplatePins.js for `pins`, in the project's code style. */
export async function render(pins, output = OUTPUT) {
    const source = [
        '/**',
        ' * The exact versions of the reference templates niBuild bundles, and what',
        ' * TemplateFlow publishes about their templates.',
        ' *',
        ' * Written by scripts/pinStandardTemplates.mjs (`npm run templates:pin`). Do not',
        ' * edit by hand: run the script and commit the difference.',
        ' *',
        ' *   files      path in the bucket -> { versionId, etag, size, sha256, lastModified }',
        ' *              (contentSha256: of what a gzip file unpacks to)',
        ' *   templates  template -> { name, license, licenseId, licenseFile, references, templateFlowVersion }',
        ' *              and, where the bundled files call for them, { atlases, sidecars, licenseTexts }:',
        ' *              see declaredFileFacts() in the script',
        ' */',
        `export const TEMPLATE_PINS = ${JSON.stringify(pins, null, 4)};`,
        '',
    ].join('\n');
    const style = (await prettier.resolveConfig(output)) ?? STYLE;
    return prettier.format(source, { ...style, parser: 'babel' });
}

/* ── Main ─────────────────────────────────────────────────────── */

/**
 * Run the script: returns its exit status. What a test replaces: the
 * declarations, the earlier pins, `fetch` (stands in for the bucket),
 * `readCache` (the local copies), `output` and `print`.
 */
export async function main(
    args,
    {
        declarations = TEMPLATE_DECLARATIONS,
        previous = TEMPLATE_PINS,
        output = OUTPUT,
        readCache = (name) => readFile(join(CACHE, name)).catch(() => null),
        fetch = globalThis.fetch,
        print = console,
    } = {},
) {
    const check = args.includes('--check');
    const wanted = wantedFiles(declarations);
    print.log(
        `Looking up ${wanted.size} files of ${wantedTemplates(declarations).length} templates on TemplateFlow ...`,
    );
    const { pins, failures, notes } = await buildPins(declarations, {
        previous,
        readCache,
        fetch,
        log: (line) => print.log(`  ${line}`),
    });

    if (failures.length > 0) {
        print.error(`\n${failures.length} could not be pinned:`);
        for (const { path, reason } of failures) print.error(`  ${path}  ${reason}`);
        print.error('\nNothing was written.');
        return 1;
    }
    for (const note of notes) print.log(`\nNote: ${note}`);

    const changes = describeChanges(previous, pins);
    // With nothing changed the file keeps the date of its last look-up, so that
    // it is rewritten only when it would read differently.
    const text = await render(changes.length === 0 ? { ...pins, generated: previous.generated } : pins, output);
    if (changes.length === 0) {
        if (check || text === (await readFile(output, 'utf8').catch(() => null))) {
            print.log('\nThe pins are up to date.');
            return 0;
        }
        print.log('\nNo pin changed. The file is written again because its layout did.');
    } else {
        print.log(`\n${changes.length} ${changes.length === 1 ? 'change' : 'changes'}:`);
        for (const line of changes) print.log(`  ${line}`);
        if (check) {
            print.log('\nNothing was written (--check). Run `npm run templates:pin` to take these over.');
            return 1;
        }
    }

    const partial = `${output}.tmp`;
    await writeFile(partial, text);
    await rename(partial, output);
    print.log(`\nWrote ${Object.keys(pins.files).length} pins to ${output}`);
    print.log('Run `npm run templates:download` to fetch any file that changed.');
    return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    process.exit(await main(process.argv.slice(2)));
}
