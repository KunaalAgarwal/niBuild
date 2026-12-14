// Checks of the execution settings and of everything they reach in an exported
// crate. Needs neither a browser nor Toil nor a connection.
//
//     node utils/execution_tests/test_settings.mjs            every checks file in this folder
//     node utils/execution_tests/test_settings.mjs script     the files whose name starts with "script"
//
// A *_checks.js file imports the app's own modules: it is bundled first, with
// Vite's build-time constants, as in utils/parameter_tests. A *_checks.mjs file
// only uses what Node can import as it is.
import { build } from 'esbuild';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
// The checks read public/ and the scripts by their path from the repository root.
process.chdir(join(here, '..', '..'));

const wanted = process.argv.slice(2);
const files = readdirSync(here)
    .filter((name) => /_checks\.m?js$/.test(name))
    .filter((name) => wanted.length === 0 || wanted.some((start) => name.startsWith(start)))
    .sort();
if (files.length === 0) {
    console.error(`No checks file starts with: ${wanted.join(', ')}`);
    process.exit(1);
}

const dir = mkdtempSync(join(tmpdir(), 'nibuild-execution-'));
try {
    const bundled = files.filter((name) => name.endsWith('.js'));
    if (bundled.length > 0) {
        await build({
            entryPoints: bundled.map((name) => join(here, name)),
            bundle: true,
            platform: 'node',
            format: 'cjs',
            define: { 'import.meta.env.DEV': 'false', 'import.meta.env.BASE_URL': '"/"' },
            outdir: dir,
            outExtension: { '.js': '.cjs' },
            logLevel: 'error',
        });
    }
    // Each import registers the tests of one file; node:test runs them in this order.
    for (const name of files) {
        const file = name.endsWith('.mjs') ? join(here, name) : join(dir, `${basename(name, '.js')}.cjs`);
        await import(pathToFileURL(file).href);
    }
} finally {
    rmSync(dir, { recursive: true, force: true });
}
