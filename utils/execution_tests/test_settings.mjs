// Checks of the execution settings. Needs neither a browser nor Toil. From the repository root:
//
//     node utils/execution_tests/test_settings.mjs
//
// The production modules are bundled with Vite's build-time constants first, as in utils/parameter_tests.
import { build } from 'esbuild';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = mkdtempSync(join(tmpdir(), 'nibuild-execution-'));
const out = join(dir, 'checks.cjs');
try {
    await build({
        entryPoints: [fileURLToPath(new URL('./settings_checks.js', import.meta.url))],
        bundle: true,
        platform: 'node',
        format: 'cjs',
        define: { 'import.meta.env.DEV': 'false', 'import.meta.env.BASE_URL': '"/"' },
        outfile: out,
        logLevel: 'error',
    });
    await import(out);
} finally {
    rmSync(dir, { recursive: true, force: true });
}
