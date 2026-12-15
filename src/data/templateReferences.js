/**
 * The papers behind the reference templates, in words.
 *
 * A template lists its references as links, most of them DOIs, and those links
 * are what niBuild records. This table adds the citation in words for the DOIs
 * whose record was looked up in Crossref (api.crossref.org), in the month
 * given. Add an entry only after looking the DOI up: nothing here is written
 * from memory. A DOI without an entry is shown as its link.
 *
 * Keys are DOIs in lower case, without "https://doi.org/".
 */
export const TEMPLATE_CITATIONS = {
    // Crossref, December 2026
    '10.1038/s41592-022-01681-2':
        'Ciric R, Thompson WH, Lorenz R, Goncalves M, MacNicol EE, Markiewicz CJ, Halchenko YO, Ghosh SS, Gorgolewski KJ, Poldrack RA, Esteban O. TemplateFlow: FAIR-sharing of multi-scale, multi-species brain models. Nature Methods 19(12):1568–1571 (2022).',
    '10.1016/j.neuroimage.2012.01.024':
        'Evans AC, Janke AL, Collins DL, Baillet S. Brain templates and atlases. NeuroImage 62(2):911–922 (2012).',
    '10.1016/j.neuroimage.2010.07.033':
        'Fonov V, Evans AC, Botteron K, Almli CR, McKinstry RC, Collins DL. Unbiased average age-appropriate atlases for pediatric studies. NeuroImage 54(1):313–327 (2011).',
    '10.1016/s1053-8119(09)70884-5':
        'Fonov VS, Evans AC, McKinstry RC, Almli CR, Collins DL. Unbiased nonlinear average age-appropriate brain templates from birth to adulthood. NeuroImage 47(Supplement 1):S102 (2009).',
    '10.1002/(sici)1097-0193(1999)8:4<272::aid-hbm10>3.0.co;2-4':
        'Fischl B, Sereno MI, Tootell RBH, Dale AM. High-resolution intersubject averaging and a coordinate system for the cortical surface. Human Brain Mapping 8(4):272–284 (1999).',
    '10.1016/j.neuroimage.2010.09.025':
        'Avants BB, Tustison NJ, Song G, Cook PA, Klein A, Gee JC. A reproducible evaluation of ANTs similarity metric performance in brain image registration. NeuroImage 54(3):2033–2044 (2011).',
    '10.1162/jocn.2007.19.9.1498':
        'Marcus DS, Wang TH, Parker J, Csernansky JG, Morris JC, Buckner RL. Open Access Series of Imaging Studies (OASIS): Cross-sectional MRI Data in Young, Middle Aged, Nondemented, and Demented Older Adults. Journal of Cognitive Neuroscience 19(9):1498–1507 (2007).',
    '10.1093/cercor/bhr291':
        'Van Essen DC, Glasser MF, Dierker DL, Harwell J, Coalson T. Parcellations and Hemispheric Asymmetries of Human Cerebral Cortex Analyzed on Surface-Based Atlases. Cerebral Cortex 22(10):2241–2262 (2012).',
    '10.1093/cercor/bhx179':
        'Schaefer A, Kong R, Gordon EM, Laumann TO, Zuo XN, Holmes AJ, Eickhoff SB, Yeo BTT. Local-Global Parcellation of the Human Cerebral Cortex from Intrinsic Functional Connectivity MRI. Cerebral Cortex 28(9):3095–3114 (2018).',
    // The four papers TemplateFlow lists for the Harvard-Oxford atlases.
    '10.1016/j.schres.2005.11.020':
        'Makris N, Goldstein JM, Kennedy D, Hodge SM, Caviness VS, Faraone SV, Tsuang MT, Seidman LJ. Decreased volume of left and total anterior insular lobule in schizophrenia. Schizophrenia Research 83(2–3):155–171 (2006).',
    '10.1176/appi.ajp.162.7.1256':
        'Frazier JA, Chiu S, Breeze JL, Makris N, Lange N, Kennedy DN, Herbert MR, Bent EK, Koneru VK, Dieterich ME, Hodge SM, Rauch SL, Grant PE, Cohen BM, Seidman LJ, Caviness VS, Biederman J. Structural Brain Magnetic Resonance Imaging of Limbic and Thalamic Volumes in Pediatric Bipolar Disorder. American Journal of Psychiatry 162(7):1256–1265 (2005).',
    '10.1016/j.neuroimage.2006.01.021':
        'Desikan RS, Ségonne F, Fischl B, Quinn BT, Dickerson BC, Blacker D, Buckner RL, Dale AM, Maguire RP, Hyman BT, Albert MS, Killiany RJ. An automated labeling system for subdividing the human cerebral cortex on MRI scans into gyral based regions of interest. NeuroImage 31(3):968–980 (2006).',
    '10.1016/j.biopsych.2006.06.027':
        'Goldstein JM, Seidman LJ, Makris N, Ahern T, O’Brien LM, Caviness VS Jr, Kennedy DN, Faraone SV, Tsuang MT. Hypothalamic Abnormalities in Schizophrenia: Sex Effects and Genetic Vulnerability. Biological Psychiatry 61(8):935–945 (2007).',
};

/** TemplateFlow asks to be cited by whoever uses a file of its archive. */
export const TEMPLATEFLOW_DOI = '10.1038/s41592-022-01681-2';

/** The DOI in a reference link, in lower case, or null for a link that is not a DOI. */
export function doiOf(reference) {
    const match =
        typeof reference === 'string' && reference.match(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:)(10\.\S+)$/i);
    if (!match) return null;
    try {
        return decodeURIComponent(match[1]).toLowerCase();
    } catch {
        // A "%" that starts no escape: the DOI as it is written.
        return match[1].toLowerCase();
    }
}

/** The citation in words for a reference link, or the link itself. */
export function citationOf(reference) {
    const doi = doiOf(reference);
    return doi && Object.hasOwn(TEMPLATE_CITATIONS, doi) ? TEMPLATE_CITATIONS[doi] : reference;
}

/** The references of a file as one text: citations in words where known, links otherwise. */
export function citationText(references = []) {
    return references.map(citationOf).join(' ');
}

/**
 * "Schaefer et al. 2018" for a citation in words as the table above writes
 * them ("Family Initials, …. Title. Journal … (year)."), or null for any
 * other text.
 */
function shortCitation(words) {
    const authors = words.slice(0, Math.max(0, words.indexOf('. '))).split(', ');
    const year = words.match(/\((\d{4})\)\.$/)?.[1];
    // An author is written "Family Initials": the family name is all but the last word.
    const family = (author) => author.split(' ').slice(0, -1).join(' ');
    if (!year || !family(authors[0])) return null;
    if (authors.length === 1) return `${family(authors[0])} ${year}`;
    if (authors.length === 2 && family(authors[1])) return `${family(authors[0])} and ${family(authors[1])} ${year}`;
    return `${family(authors[0])} et al. ${year}`;
}

/** The longest name a link is given before it is cut. */
const LINK_NAME_LENGTH = 40;

/**
 * The references of a file as links for a tooltip, which has no room for the
 * citations in words:
 *   [{ label, url, title }]
 * A paper whose record was looked up is named by its first author and year,
 * any other DOI by the DOI, and any other link by its address without the
 * scheme, cut when long. `title` is the citation in words where known, and
 * the address otherwise. `url` is null for a reference that is no web
 * address, which is then shown as plain text.
 */
export function referenceLinks(references = []) {
    return references.map((reference) => {
        const url = /^https?:\/\/\S+$/i.test(reference) ? reference : null;
        const doi = doiOf(reference);
        if (doi) {
            const words = Object.hasOwn(TEMPLATE_CITATIONS, doi) ? TEMPLATE_CITATIONS[doi] : null;
            return {
                label: (words && shortCitation(words)) || `doi:${doi}`,
                url: url ?? `https://doi.org/${encodeURI(doi)}`,
                title: words ?? reference,
            };
        }
        if (!url) return { label: reference, url: null, title: reference };
        const name = url.replace(/^https?:\/\/(?:www\.)?/i, '').replace(/\/$/, '');
        return {
            label: name.length > LINK_NAME_LENGTH ? `${name.slice(0, LINK_NAME_LENGTH)}…` : name,
            url,
            title: reference,
        };
    });
}
