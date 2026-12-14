/**
 * Shared constants used by NodeComponent and CustomWorkflowParamPanel.
 */
import { DOCKER_IMAGES, DOCKER_TAGS } from './toolAnnotations.js';
import { IMAGE_DIGESTS } from './imageDigests.js';

export const VALID_OPERATORS = ['==', '!=', '>=', '<=', '>', '<'];

export const LIBRARY_MAP = {
    fsl: 'FSL',
    afni: 'AFNI',
    ants: 'ANTs',
    freesurfer: 'FreeSurfer',
    mrtrix3: 'MRtrix3',
    fmriprep: 'fMRIPrep',
    mriqc: 'MRIQC',
    fmripost_aroma: 'fMRIPost-AROMA',
    connectome_workbench: 'Connectome Workbench',
    amico: 'AMICO',
};

// Pre-computed inverse lookup: docker image base → library display name (O(1))
export const IMAGE_TO_LIBRARY = new Map(Object.entries(DOCKER_IMAGES).map(([key, img]) => [img, LIBRARY_MAP[key]]));

export const getLibraryFromDockerImage = (dockerImage) => {
    const baseImage = dockerImage.split(':')[0];
    return IMAGE_TO_LIBRARY.get(baseImage) || null;
};

/**
 * The image tag picked on a node, or null. Every node starts with `latest`
 * as its `dockerVersion`, so `latest` reads as "none picked".
 */
export const pickedDockerTag = (dockerVersion) => {
    const tag = typeof dockerVersion === 'string' ? dockerVersion.trim() : '';
    return tag && tag !== 'latest' ? tag : null;
};

/**
 * The image tag a node runs with: the tag picked on it, else the tag its
 * tool's CWL file names, else `latest`.
 */
export const dockerTagFor = (dockerVersion, tool) => pickedDockerTag(dockerVersion) || tool?.dockerTag || 'latest';

/**
 * The tags to offer for a tool: the known tags of its library, with the
 * tool's own tag among them. `latest` is left out where the tool's file
 * names another tag, because picking it would read as "none picked".
 */
export const dockerTagChoices = (tool) => {
    const own = tool?.dockerTag || 'latest';
    const known = (tool?.dockerImage && DOCKER_TAGS[getLibraryFromDockerImage(tool.dockerImage)]) || [];
    const offered = own === 'latest' ? known : known.filter((tag) => tag !== 'latest');
    return offered.includes(own) ? offered : [own, ...offered];
};

/**
 * How an exported workflow names an image: by the build its tag stood for when
 * niBuild was built, where the digest table knows it, and by the tag otherwise.
 * A reference never carries a tag and a digest together.
 * Returns
 *   {
 *     image, tag,  as given
 *     reference,   what to write: 'image@sha256:…', or 'image:tag' when not pinned
 *     tagged,      'image:tag', the tag as it was picked
 *     digest,      'sha256:…', or null when the table does not know the tag
 *     sameAs,      for `latest`: another tag of the same build, or null
 *     pinned,      whether `reference` names one build
 *   }
 * The tag picker and the CWL preview show the tag; everything that is exported
 * goes through here.
 */
export function imageReference(image, tag, table = IMAGE_DIGESTS) {
    const tagged = `${image}:${tag}`;
    const tags = Object.hasOwn(table.images, image) ? table.images[image] : null;
    const known = tags && Object.hasOwn(tags, tag) ? tags[tag] : null;
    if (!known) return { image, tag, reference: tagged, tagged, digest: null, sameAs: null, pinned: false };
    return {
        image,
        tag,
        reference: `${image}@${known.digest}`,
        tagged,
        digest: known.digest,
        sameAs: known.sameAs ?? null,
        pinned: true,
    };
}
