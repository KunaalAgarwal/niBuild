/**
 * What niBuild says about the licenses of TemplateFlow's files.
 *
 * A template names its license in its own metadata, by an SPDX identifier
 * ("CC-BY-4.0") or, for a license SPDX does not list, by "LicenseRef-…". The
 * table below says what each identifier allows. It is TemplateFlow's own: the
 * definitions of its gallery (templateflow/gallery,
 * src/tfgallery/data/licenses.yml, read 2026-12-14), which its maintainers
 * reviewed. That file says of itself that it summarises each license text and
 * is not legal advice; the same holds here. The license text that travels with
 * a crate is the one TemplateFlow publishes beside the template.
 *
 *   url          where the license can be read. For the licenses of FSL and of
 *                FreeSurfer this is niBuild's addition: the page of each
 *                project that shows the text (both read in December 2026).
 *   commercial   true, false, or null when the license does not say
 *   derivatives  false when changed copies need the authors' consent
 *   summary      one sentence, for the licenses that are not on spdx.org
 */
export const TEMPLATE_LICENSES = {
    'CC0-1.0': {
        label: 'CC0 1.0',
        family: 'public-domain',
        url: 'https://creativecommons.org/publicdomain/zero/1.0/',
        commercial: true,
        derivatives: true,
    },
    MIT: {
        label: 'MIT',
        family: 'permissive',
        url: 'https://spdx.org/licenses/MIT.html',
        commercial: true,
        derivatives: true,
    },
    'LicenseRef-HPND-MNI': {
        label: 'MNI license',
        family: 'permissive',
        url: null,
        commercial: true,
        derivatives: true,
        summary:
            'Use, copy, modify and distribute for any purpose and without fee, provided the copyright notice appears in all copies.',
    },
    'LicenseRef-HCPpipelines': {
        label: 'HCP Pipelines license',
        family: 'permissive',
        url: null,
        commercial: true,
        derivatives: true,
        summary:
            "Redistribution and use, with or without modification, keeping the copyright notice and conditions, and without using the project's names to endorse derived products.",
    },
    'LicenseRef-FreeSurfer': {
        label: 'FreeSurfer license',
        family: 'permissive',
        url: 'https://surfer.nmr.mgh.harvard.edu/fswiki/FreeSurferSoftwareLicense',
        commercial: true,
        derivatives: true,
        summary:
            'The FreeSurfer Software License Agreement: use, modify and redistribute, keeping its attributions and notices and marking modified versions as such.',
    },
    'CC-BY-4.0': {
        label: 'CC BY 4.0',
        family: 'attribution',
        url: 'https://creativecommons.org/licenses/by/4.0/',
        commercial: true,
        derivatives: true,
    },
    'CC-BY-SA-4.0': {
        label: 'CC BY-SA 4.0',
        family: 'share-alike',
        url: 'https://creativecommons.org/licenses/by-sa/4.0/',
        commercial: true,
        derivatives: true,
    },
    'GPL-2.0-or-later': {
        label: 'GPL-2.0 or later',
        family: 'share-alike',
        url: 'https://spdx.org/licenses/GPL-2.0-or-later.html',
        commercial: true,
        derivatives: true,
    },
    'CC-BY-NC-3.0': {
        label: 'CC BY-NC 3.0',
        family: 'noncommercial',
        url: 'https://creativecommons.org/licenses/by-nc/3.0/',
        commercial: false,
        derivatives: true,
    },
    'CC-BY-NC-4.0': {
        label: 'CC BY-NC 4.0',
        family: 'noncommercial',
        url: 'https://creativecommons.org/licenses/by-nc/4.0/',
        commercial: false,
        derivatives: true,
    },
    'CC-BY-NC-SA-4.0': {
        label: 'CC BY-NC-SA 4.0',
        family: 'noncommercial',
        url: 'https://creativecommons.org/licenses/by-nc-sa/4.0/',
        commercial: false,
        derivatives: true,
    },
    'LicenseRef-FMRIB-FSL': {
        label: 'FSL license',
        family: 'noncommercial',
        url: 'https://fsl.fmrib.ox.ac.uk/fsl/docs/license.html',
        commercial: false,
        derivatives: true,
        summary:
            'The FSL license: non-commercial use only; copies and changes without financial return, passing the same license on to the receiver.',
    },
    'LicenseRef-Brainnetome': {
        label: 'Brainnetome terms',
        family: 'noncommercial',
        url: null,
        commercial: false,
        derivatives: true,
        summary:
            'Free of charge for non-commercial use, with attribution and an agreement to share alike; commercial use needs a license from the Brainnetome Center.',
    },
    'LicenseRef-D99': {
        label: 'D99 terms',
        family: 'restricted',
        url: null,
        commercial: null,
        derivatives: false,
        summary:
            "The atlas may not be modified or redistributed without the authors' consent; its authors ask that you cite their paper.",
    },
};

/**
 * The wordings that templates of TemplateFlow 1 use for a license in place of
 * an identifier, lower-cased and with everything but letters and digits turned
 * into single spaces. Only wordings that name one version of one license.
 */
const LICENSE_ALIASES = {
    cc0: 'CC0-1.0',
    'cc0 1 0': 'CC0-1.0',
    'cc0 1 0 universal': 'CC0-1.0',
    'cc by 4 0': 'CC-BY-4.0',
    'cc by 4': 'CC-BY-4.0',
    'cc by 4 0 international': 'CC-BY-4.0',
    'cc by sa 4 0': 'CC-BY-SA-4.0',
    'cc by sa 4 0 international': 'CC-BY-SA-4.0',
    'cc by nc 4 0': 'CC-BY-NC-4.0',
    'cc by nc 4 0 international': 'CC-BY-NC-4.0',
    'cc by nc sa 4 0': 'CC-BY-NC-SA-4.0',
    'cc by nc sa 4 0 international': 'CC-BY-NC-SA-4.0',
    'cc by nc 3 0': 'CC-BY-NC-3.0',
};

const SPDX_LIKE = /^[A-Za-z0-9][A-Za-z0-9.+-]*$/;

/** True for what reads as a license identifier: "Apache-2.0", "LicenseRef-Other". */
const isIdentifier = (text) => SPDX_LIKE.test(text) && (text.startsWith('LicenseRef-') || /-\d/.test(text));

/**
 * The license identifier in what a template publishes: its `License` wording
 * and, failing that, the "SPDX-License-Identifier:" line of its LICENSE file.
 * Null when neither names one license.
 */
export function licenseIdOf(wording, licenseText = '') {
    if (typeof wording === 'string' && wording.trim()) {
        const raw = wording.trim();
        if (Object.hasOwn(TEMPLATE_LICENSES, raw)) return raw;
        const alias = raw
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, ' ')
            .trim();
        if (Object.hasOwn(LICENSE_ALIASES, alias)) return LICENSE_ALIASES[alias];
        // An identifier this table does not know yet.
        if (isIdentifier(raw)) return raw;
    }
    const line = typeof licenseText === 'string' && licenseText.match(/^SPDX-License-Identifier:[ \t]*(\S+)[ \t]*$/m);
    return line && SPDX_LIKE.test(line[1]) ? line[1] : null;
}

/**
 * What to show and record for a license:
 *   { id, label, url, commercial, derivatives, summary }
 * `license` is an identifier, or the wording of a template that names no
 * license ("See LICENSE file"), or null. For a wording `id` is null and
 * `label` is the wording; nothing is claimed about what it allows, nor about
 * an identifier this table does not hold.
 */
export function describeLicense(license) {
    const text = typeof license === 'string' ? license.trim() : '';
    if (Object.hasOwn(TEMPLATE_LICENSES, text)) {
        const known = TEMPLATE_LICENSES[text];
        return {
            id: text,
            label: known.label,
            url: known.url,
            commercial: known.commercial,
            derivatives: known.derivatives,
            summary: known.summary || '',
        };
    }
    const named = isIdentifier(text);
    return {
        id: named ? text : null,
        label: text || 'not stated',
        url: named && !text.startsWith('LicenseRef-') ? `https://spdx.org/licenses/${text}.html` : null,
        commercial: null,
        derivatives: null,
        summary: '',
    };
}

/**
 * What niBuild shows and records as the license of a template's file:
 * describeLicense() of the identifier the template publishes (`licenseId`),
 * else of its own wording, with
 *   caution      see licenseCaution()
 */
export function templateLicenseInfo({ licenseId = null, wording = null } = {}) {
    const described = describeLicense(licenseId || wording);
    return { ...described, caution: licenseCaution(described) };
}

/** A short note for the cases a user has to know before using a file, or ''. */
export function licenseCaution(info) {
    if (info.derivatives === false) return 'no changed or shared copies without the authors’ consent';
    if (info.commercial === false) return 'non-commercial use only';
    return '';
}
