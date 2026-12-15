/**
 * Getting the bytes of a reference template for an export, and making sure
 * they are the version the crate says they are.
 *
 * A template is read from this copy of niBuild (public/templates/) and checked
 * against its pin: the SHA-256 of the version of TemplateFlow's file that
 * `npm run templates:pin` recorded.
 *
 * One host behaves differently: Vite's development server sends a ".gz" file
 * as a gzip-encoded answer, so the browser hands over the unpacked image. Its
 * SHA-256 is pinned too (`contentSha256`), and the image is packed again, so
 * that the crate holds a ".nii.gz" that is one on either host.
 */

const isGzip = (bytes) => bytes[0] === 0x1f && bytes[1] === 0x8b;

/** The SHA-256 of `bytes` as 64 hexadecimal digits. */
export async function sha256Hex(bytes) {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function gzip(bytes) {
    const packed = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
    return new Uint8Array(await new Response(packed).arrayBuffer());
}

const unavailable = (message) => Object.assign(new Error(message), { code: 'ASSET_UNAVAILABLE' });

/** Throws when `bytes` cannot be the kind of file that `name` says. */
function checkKind(name, bytes, response) {
    const head = new TextDecoder().decode(bytes.subarray(0, 4096));
    if (
        !bytes.length ||
        response.headers.get('content-type')?.includes('text/html') ||
        (name.endsWith('.gz') && !isGzip(bytes)) ||
        (name.endsWith('.gii') && !/<GIFTI\b/i.test(head))
    ) {
        throw new Error('the answer is not the expected file');
    }
}

/** The file as this copy of niBuild holds it, checked against its pin. */
async function fromSite(file, { base, signal, fetch }) {
    const url = `${base}templates/${file.filename}`;
    let repacked = false;
    // A copy the browser kept from before the site moved to new bytes is asked for again, once.
    for (const cache of ['default', 'reload']) {
        const response = await fetch(url, { signal, cache });
        // A development server answers a missing file with the app's own page.
        if (!response.ok || response.headers.get('content-type')?.includes('text/html')) {
            throw new Error('it is missing from this copy of niBuild');
        }
        let bytes = new Uint8Array(await response.arrayBuffer());
        const unpacked = file.filename.endsWith('.gz') && bytes.length > 0 && !isGzip(bytes);
        const expected = unpacked ? file.contentSha256 : file.sha256;
        if (expected && (await sha256Hex(bytes)) !== expected) {
            if (cache === 'default') continue;
            throw new Error(
                'this copy of niBuild holds other bytes than the pinned version. Run `npm run templates:download`.',
            );
        }
        if (unpacked) {
            bytes = await gzip(bytes);
            repacked = true;
        }
        checkKind(file.filename, bytes, response);
        return { bytes, repacked };
    }
    throw new Error('unreachable');
}

/**
 * The bytes of one file of a template, checked.
 *
 * `file` is the template's `source`, a companion or a license text, with
 * `filename`: its name under public/templates/ and in the crate.
 * Returns { bytes, sha256, repacked }: `sha256` of the bytes as staged, and
 * `repacked` true when they were packed again here (see above). Throws an
 * Error with code 'ASSET_UNAVAILABLE' that names the file and says why.
 */
export async function fetchTemplateFile(file, { base = '/', signal, fetch = globalThis.fetch } = {}) {
    try {
        const { bytes, repacked } = await fromSite(file, { base, signal, fetch });
        return { bytes, sha256: await sha256Hex(bytes), repacked };
    } catch (error) {
        if (error.name === 'AbortError') throw error;
        throw unavailable(`Missing template ${file.filename}: ${error.message}`);
    }
}
