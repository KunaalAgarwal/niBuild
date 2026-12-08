// Bundle the production modules with Vite's build-time constants, then run from the repository root.
import { build } from 'esbuild';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = mkdtempSync(join(tmpdir(), 'nibuild-params-'));
const out = join(dir, 'checks.cjs');
try {
    await build({
        entryPoints: [fileURLToPath(new URL('./type_checks.js', import.meta.url))],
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
