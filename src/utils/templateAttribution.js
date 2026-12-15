/**
 * What a crate says about the reference templates it holds.
 *
 * Besides each template the crate carries, in data/:
 *   - the files that go along with one (an atlas's label table),
 *   - licenses/<template>.txt, the license text TemplateFlow publishes beside
 *     a template, where it publishes one, and licenses/<template>_<license>.txt
 *     for a file or an atlas that has a license of its own.
 * templateSideFiles() is the one list of these, read by the export (which
 * stages them) and by the metadata (which describes them), so that the two
 * cannot drift apart.
 *
 * workflow_summary.md says which version of which TemplateFlow file each
 * template is, with its checksum, its license and its references:
 * templateSummaryLines() writes that section.
 */

import { citationOf, doiOf, TEMPLATE_CITATIONS, TEMPLATEFLOW_DOI } from '../data/templateReferences.js';

const sentence = (text) => `${text[0].toUpperCase()}${text.slice(1)}.`;

/** What a license allows, in a sentence: its summary, or the one thing a user has to know. '' when neither. */
export function licenseTerms(info) {
    return info?.summary || (info?.caution ? sentence(info.caution) : '');
}

/**
 * Whose license a file is under where it is not the template's: 'file' when
 * the file's own sidecar names it, 'atlas' when its atlas does, else null.
 */
const ownLicenseOf = (tpl) =>
    tpl.licenseInfo?.template && ['file', 'atlas'].includes(tpl.licenseInfo.of) ? tpl.licenseInfo.of : null;

/**
 * Every file a crate holds for `templates` besides the templates themselves,
 * once each:
 *   [{ role: 'companion' | 'license', filename, path, versionId, …, template }]
 * `filename` is relative to data/. `template` is the entry a
 * companion belongs to, or TemplateFlow's name of the template a license text
 * is published with (`own` is true for the text of a license that files or an
 * atlas of the template have for themselves, false for the template's own).
 */
export function templateSideFiles(templates) {
    const files = new Map();
    for (const tpl of templates) {
        for (const companion of tpl.companions ?? []) {
            if (files.has(companion.filename)) continue;
            files.set(companion.filename, { ...companion, role: 'companion', template: tpl });
        }
        const text = tpl.licenseInfo?.file;
        if (text && !files.has(text.filename)) {
            files.set(text.filename, {
                ...text,
                role: 'license',
                template: tpl.template,
                own: ownLicenseOf(tpl) !== null,
                license: tpl.licenseInfo,
            });
        }
    }
    return [...files.values()];
}

/** A license by its name and identifier: "FSL license (`LicenseRef-FMRIB-FSL`)". */
const licenseName = (info) =>
    info.label && info.label !== info.id ? `${info.label} (\`${info.id}\`)` : `\`${info.id}\``;

/** What a file's license is and allows, and whose it is. */
function licenseLine(tpl) {
    const info = tpl.licenseInfo ?? {};
    if (!info.id) {
        return info.label && info.label !== 'not stated'
            ? `the template says "${info.label}" and names no license by an identifier.`
            : 'not stated in what TemplateFlow publishes for this template.';
    }
    const whose = {
        atlas: ', the license TemplateFlow gives for the atlas',
        file: ', the license TemplateFlow gives for this file',
    };
    return [`${licenseName(info)}${whose[ownLicenseOf(tpl)] ?? ''}.`, licenseTerms(info), info.note]
        .filter(Boolean)
        .join(' ');
}

/** Where the text of a file's license is: in the crate, on the web, or nowhere niBuild knows of. */
function licenseTextLine(tpl) {
    const info = tpl.licenseInfo ?? {};
    const where = {
        atlas: ['for the atlas', 'for this atlas'],
        file: ['for this file', 'for this file'],
        template: ['beside the template', 'beside this template'],
    }[ownLicenseOf(tpl) ?? 'template'];
    if (info.file) return `\`${info.file.filename}\`, as TemplateFlow publishes it ${where[0]}`;
    const none = `TemplateFlow publishes none ${where[1]}`;
    return info.url ? `${info.url} (none is in this crate: ${none})` : `none in this crate, because ${none}.`;
}

/**
 * The entry of workflow_summary.md for one staged template: the file and the
 * template it belongs to, then what says which bytes it is and what goes with
 * it. File names are as they are in data/.
 */
function templateEntry(tpl) {
    const { source, staged = {} } = tpl;
    const name =
        tpl.templateName && tpl.templateName !== tpl.template ? `${tpl.templateName} (${tpl.template})` : tpl.template;
    const lines = [`- File: \`${tpl.filename}\`${name ? `: ${name}` : ''}`];
    const add = (line) => lines.push(`  - ${line}`);
    // The checksum of the file as it is in the crate, which the export checked against the version.
    const sum = staged.sha256 ?? source.sha256;
    if (sum) add(`SHA-256: \`${sum}\``);
    add(`TemplateFlow file: \`${source.path}\``);
    if (source.versionId) {
        const date = source.lastModified ? `${source.lastModified.slice(0, 10)}, ` : '';
        add(`Version: ${date}version id \`${source.versionId}\``);
    }
    if (source.url) add(`Address: ${source.url}`);
    if (tpl.atlas) {
        const atlas =
            tpl.atlas.name && tpl.atlas.name !== tpl.atlas.id ? `${tpl.atlas.name} (${tpl.atlas.id})` : tpl.atlas.id;
        add(`Atlas: ${atlas}`);
    }
    add(`License: ${licenseLine(tpl)}`);
    add(`License text: ${licenseTextLine(tpl)}`);
    const own = ownLicenseOf(tpl);
    if (own && tpl.licenseInfo.template.id) {
        const theirs = tpl.licenseInfo.template;
        const which = own === 'atlas' ? 'the atlas is drawn in' : 'the file belongs to';
        add(
            `License of the template ${which}: ${licenseName(theirs)}.${theirs.caution ? ` ${sentence(theirs.caution)}` : ''}`,
        );
    }
    for (const companion of tpl.companions ?? []) {
        const which = companion.versionId ? `, version id \`${companion.versionId}\`` : '';
        add(`Comes with: \`${companion.filename}\`${which}`);
    }
    if (tpl.references?.length) {
        add('References:');
        for (const reference of tpl.references) {
            const words = citationOf(reference);
            lines.push(`    - ${words === reference ? reference : `${words} ${reference}`}`);
        }
    }
    return lines;
}

/**
 * The "Templates" section of workflow_summary.md, as lines: one entry for each
 * template staged into the crate. Each is an entry of STANDARD_TEMPLATES with
 * `staged`: { sha256, size, repacked } of the bytes in the crate. Empty when
 * the crate holds no template.
 */
export function templateSummaryLines(templates) {
    if (templates.length === 0) return [];
    return ['### Templates:', ...templates.flatMap(templateEntry)];
}

/**
 * A template's references for the crate's metadata, TemplateFlow's own paper
 * last. A paper whose citation is known in words is a link, { '@id' }, and
 * `known` collects its words by that link, for the entity that describes it;
 * any other reference is given as it is written.
 */
export function templateCitations(tpl, known = new Map()) {
    const references = [...(tpl.references ?? []), `https://doi.org/${TEMPLATEFLOW_DOI}`];
    return [...new Set(references)].map((reference) => {
        const doi = doiOf(reference);
        if (!doi || !Object.hasOwn(TEMPLATE_CITATIONS, doi)) return reference;
        known.set(reference, TEMPLATE_CITATIONS[doi]);
        return { '@id': reference };
    });
}
