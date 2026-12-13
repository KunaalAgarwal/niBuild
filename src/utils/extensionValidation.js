/**
 * Extension validation utilities for neuroimaging file compatibility.
 * Used to validate that output file extensions are compatible with input requirements.
 */

// Extension categories for neuroimaging file types
export const EXTENSION_CATEGORIES = {
    nifti: ['.nii', '.nii.gz'],
    afni: ['+orig.HEAD', '+orig.BRIK', '+tlrc.HEAD', '+tlrc.BRIK', '+orig.BRIK.gz', '+tlrc.BRIK.gz'],
    freesurfer: ['.mgz', '.mgh'],
    surface: ['.vtk', '.stl', '.gii', '.pial', '.white', '.inflated', '.sphere', '.sulc'],
    transform_fsl: ['.mat'],
    transform_ants: ['.mat', 'Warp.nii.gz', 'InverseWarp.nii.gz', 'GenericAffine.mat'],
    transform_fs: ['.lta', '.xfm', '.dat'],
    text: ['.txt', '.csv', '.1D', '.par', '.tsv'],
    log: ['.log'],
};

// Compatibility matrix: which categories can connect to each other
// Categories in the array are compatible with the key category
const COMPATIBLE_CATEGORIES = {
    nifti: ['nifti', 'afni', 'freesurfer'],
    afni: ['nifti', 'afni'],
    freesurfer: ['nifti', 'freesurfer'],
    surface: ['surface'],
    transform_fsl: ['transform_fsl', 'transform_ants'],
    transform_ants: ['transform_fsl', 'transform_ants'],
    transform_fs: ['transform_fs'],
    text: ['text'],
    log: ['log'],
};

/**
 * Get the category for a set of extensions.
 *
 * @param {string[]} extensions - Array of file extensions
 * @returns {string|null} - Category name or null if no match
 */
export function getExtensionCategory(extensions) {
    if (!extensions || extensions.length === 0) return null;

    for (const [category, categoryExts] of Object.entries(EXTENSION_CATEGORIES)) {
        for (const ext of extensions) {
            // Direct match
            if (categoryExts.includes(ext)) {
                return category;
            }
            // AFNI pattern match (e.g., +orig.HEAD matches +orig.* pattern)
            if (category === 'afni' && (ext.startsWith('+orig') || ext.startsWith('+tlrc'))) {
                return category;
            }
        }
    }
    return null;
}

/**
 * Check if output extensions are compatible with input accepted extensions.
 * Returns compatibility result with optional warning message.
 *
 * @param {string[]} outputExtensions - Extensions from the output glob patterns
 * @param {string[]} inputAcceptedExtensions - Extensions the input accepts
 * @returns {{compatible: boolean, warning?: boolean, reason?: string}}
 */
export function checkExtensionCompatibility(outputExtensions, inputAcceptedExtensions) {
    // Graceful fallback: if either is missing, allow connection with optional warning
    if (!outputExtensions || outputExtensions.length === 0) {
        return { compatible: true, warning: true, reason: 'Output extension unknown' };
    }
    if (!inputAcceptedExtensions || inputAcceptedExtensions.length === 0) {
        return { compatible: true, warning: true, reason: 'Input accepts any file type' };
    }

    // Check for direct extension match
    const hasDirectMatch = outputExtensions.some((outExt) =>
        inputAcceptedExtensions.some((inExt) => {
            // Exact match
            if (outExt === inExt) return true;
            // AFNI wildcard match: +orig.HEAD matches +orig.*
            if (inExt.includes('*')) {
                const prefix = inExt.replace('*', '');
                return outExt.startsWith(prefix);
            }
            if (outExt.includes('*')) {
                const prefix = outExt.replace('*', '');
                return inExt.startsWith(prefix);
            }
            return false;
        }),
    );

    if (hasDirectMatch) {
        return { compatible: true };
    }

    // Check for category-based compatibility (cross-library)
    const outCategory = getExtensionCategory(outputExtensions);
    const inCategory = getExtensionCategory(inputAcceptedExtensions);

    if (outCategory && inCategory) {
        const compatibleWith = COMPATIBLE_CATEGORIES[outCategory] || [];
        if (compatibleWith.includes(inCategory)) {
            return {
                compatible: true,
                warning: true,
                reason: `Cross-format: ${outCategory} → ${inCategory}`,
            };
        }
    }

    // Not compatible - return mismatch info
    return {
        compatible: false,
        reason: `Extension mismatch: ${outputExtensions.join(', ')} → ${inputAcceptedExtensions.join(', ')}`,
    };
}
