#!/usr/bin/env node
/**
 * Copy the bundled reference templates into public/templates/, so that the app
 * serves them from its own origin and a bundled template exports without
 * TemplateFlow being reachable.
 *
 * Which bytes: the versions pinned in src/data/standardTemplatePins.js. Each
 * file is downloaded from TemplateFlow's storage by its version id and checked
 * against the pinned size and SHA-256. A copy already in public/templates/ is
 * checked the same way and kept when it matches, replaced when it does not.
 * Besides the templates this covers their companions (an atlas's label table)
 * and the license texts, which go to public/templates/licenses/.
 *
 * Usage, from the repository root (`npm run build` runs this first):
 *
 *   node scripts/downloadStandardTemplates.mjs
 *
 * Exits with status 1, and with it `npm run build`, when a file is not pinned,
 * cannot be downloaded or does not match its pin: a build that cannot say
 * which templates it holds is not deployed. A declared template without a pin
 * is fixed by `npm run templates:pin`.
 */

import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { bundledFiles } from '../src/data/standardTemplates.js';
import { getBytes, sha256 } from './lib/templateflowS3.mjs';

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
export const OUT_DIR = join(projectRoot, 'public', 'templates');

/** True when `bytes` are the pinned version of `file`. */
const matches = (bytes, file) => bytes.length === file.size && sha256(bytes) === file.sha256;

/**
 * Make sure `outDir` holds the pinned bytes of one file (see bundledFiles()).
 * Returns 'verified' when the copy there was right and 'downloaded' when it
 * was fetched; throws an Error that says what is wrong otherwise.
 */
export async function ensureFile(file, outDir, options = {}) {
    if (!file.versionId || !file.sha256) throw new Error('not pinned: run `npm run templates:pin`');
    const dest = join(outDir, file.dest);
    const existing = await readFile(dest).catch(() => null);
    if (existing && matches(existing, file)) return 'verified';

    const bytes = await getBytes(file.path, file.versionId, options);
    if (!matches(bytes, file)) {
        throw new Error(`the ${bytes.length} bytes that arrived are not the pinned version (${file.size} bytes)`);
    }
    await mkdir(dirname(dest), { recursive: true });
    const partial = `${dest}.tmp`;
    try {
        await writeFile(partial, bytes);
        await rename(partial, dest);
    } catch (error) {
        await unlink(partial).catch(() => {});
        throw error;
    }
    return 'downloaded';
}

/**
 * Run the script: returns its exit status. What a test replaces: `files` (see
 * bundledFiles()), `outDir`, `fetch` (stands in for the bucket) and `print`.
 */
export async function main(
    _args,
    { files = bundledFiles(), outDir = OUT_DIR, fetch = globalThis.fetch, print = console } = {},
) {
    const counts = { verified: 0, downloaded: 0 };
    const failures = [];
    for (const file of files) {
        try {
            const outcome = await ensureFile(file, outDir, { fetch });
            counts[outcome]++;
            print.log(`[${outcome}] ${file.dest} (${file.size} bytes)`);
        } catch (error) {
            failures.push({ file, reason: error.message });
            print.log(`[FAILED] ${file.dest}: ${error.message}`);
        }
    }
    print.log(
        `\nReference templates: ${counts.verified} verified, ${counts.downloaded} downloaded, ${failures.length} failed`,
    );
    if (failures.length > 0) {
        print.error('\nThe build stops here: the site would otherwise serve templates it cannot vouch for.');
        for (const { file, reason } of failures) print.error(`  ${file.path}  ${reason}`);
        return 1;
    }
    return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    process.exit(await main(process.argv.slice(2)));
}
