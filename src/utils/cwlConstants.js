/**
 * Shared constants used by NodeComponent and CustomWorkflowParamPanel.
 */
import { DOCKER_IMAGES, DOCKER_TAGS } from './toolAnnotations.js';

export const VALID_OPERATORS = ['==', '!=', '>=', '<=', '>', '<'];

export const LIBRARY_MAP = {
    fsl: 'FSL',
    afni: 'AFNI',
    ants: 'ANTs',
    freesurfer: 'FreeSurfer',
    mrtrix3: 'MRtrix3',
    fmriprep: 'fMRIPrep',
    mriqc: 'MRIQC',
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
