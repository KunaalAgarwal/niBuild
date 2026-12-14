import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

function fingerprint(paths) {
    const hash = createHash('sha256');
    function add(path) {
        if (!existsSync(path)) {
            hash.update(path).update('\0missing\0');
            return;
        }
        if (statSync(path).isDirectory()) {
            for (const file of readdirSync(path).sort()) add(join(path, file));
        } else hash.update(path).update('\0').update(readFileSync(path)).update('\0');
    }
    paths.forEach(add);
    return JSON.stringify(hash.digest('hex').slice(0, 16));
}

/**
 * The image digest table that `npm run build` writes before Vite starts
 * (scripts/fetchImageDigests.mjs). Without the file, or with one that is not
 * JSON, the app gets no table and exports every image by its tag.
 */
function imageDigests(path) {
    try {
        return JSON.stringify(JSON.parse(readFileSync(path, 'utf8')));
    } catch {
        return 'null';
    }
}

export default defineConfig({
    plugins: [react()],
    base: '/niBuild/',
    define: {
        'import.meta.env.VITE_NIBUILD_IMAGE_DIGESTS': imageDigests('public/image-digests.json'),
        'import.meta.env.VITE_NIBUILD_CATALOG_VERSION': fingerprint([
            'public/cwl',
            'src/data',
            'public/templates',
            'src/utils/cwlParser.js',
            'src/utils/toolAnnotations.js',
            'src/utils/toolRegistry.js',
        ]),
        'import.meta.env.VITE_NIBUILD_BUILDER_VERSION': fingerprint([
            'src/hooks/buildWorkflow.js',
            'src/hooks/generateWorkflow.js',
            'src/authoring/compilation.js',
            'src/authoring/graph.js',
            'src/authoring/ports.js',
            'src/authoring/edits.js',
            'src/utils',
            'public/scripts/resolve_bids.py',
            'public/scripts/toil-constraints.txt',
        ]),
    },
});
