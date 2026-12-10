// Vite embeds fingerprints of the bundled catalog and workflow builder at build time.
export const CATALOG_VERSION = import.meta.env?.VITE_NIBUILD_CATALOG_VERSION ?? 'source-catalog-v1';
export const BUILDER_VERSION = import.meta.env?.VITE_NIBUILD_BUILDER_VERSION ?? 'source-builder-v1';
