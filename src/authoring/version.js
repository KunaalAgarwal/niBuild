// Vite embeds fingerprints of the bundled catalog and workflow builder at build time
// (vite.config.js). The names below stand in where the modules are loaded without Vite.
// Builder v2: a revision records execution settings and step resources, and they are
// compiled into the workflow, with a 4 GB memory baseline for every step.
export const CATALOG_VERSION = import.meta.env?.VITE_NIBUILD_CATALOG_VERSION ?? 'source-catalog-v1';
export const BUILDER_VERSION = import.meta.env?.VITE_NIBUILD_BUILDER_VERSION ?? 'source-builder-v2';
