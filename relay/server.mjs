import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createBridge, fail, isObject, secret } from './bridge.mjs';
import { createOAuth } from './oauth.mjs';
import { rpc } from './mcp.mjs';

async function read(req, type) {
    if (req.headers['content-type']?.split(';')[0].trim() !== type) fail(415, 'Unsupported content type.');
    let size = 0;
    const chunks = [];
    for await (const c of req) {
        size += c.length;
        if (size > 4 * 1024 * 1024) fail(413, 'Request body is too large.');
        chunks.push(c);
    }
    const text = Buffer.concat(chunks).toString('utf8');
    if (type === 'application/x-www-form-urlencoded') return new URLSearchParams(text);
    try {
        return JSON.parse(text);
    } catch {
        fail(400, 'Invalid JSON.', 'parse_error');
    }
}
function bearer(req) {
    return /^Bearer ([A-Za-z0-9_-]+)$/i.exec(req.headers.authorization || '')?.[1] || '';
}
function send(res, status, body, type = 'application/json') {
    if (res.destroyed || res.writableEnded) return;
    if (body === undefined || body === null) {
        res.writeHead(status);
        res.end();
        return;
    }
    res.writeHead(status, { 'Content-Type': type + '; charset=utf-8' });
    res.end(type === 'application/json' ? JSON.stringify(body) : body);
}
export function createRelay({
    publicOrigin,
    guiOrigins,
    redirects,
    signingKey,
    tools,
    pollMs,
    callMs,
    now = Date.now,
}) {
    const origin = new URL(publicOrigin);
    const atLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
    if (publicOrigin !== origin.origin || (!atLoopback && origin.protocol !== 'https:'))
        throw Error('Set an exact HTTPS relay origin, or use localhost for development.');
    if (!guiOrigins?.length || !redirects?.length || !Array.isArray(tools) || !signingKey || signingKey.length < 32)
        throw Error('Configure GUI origins, callback URLs, tools and a signing key of at least 32 characters.');
    for (const url of [...guiOrigins, ...redirects]) {
        const u = new URL(url);
        if (
            u.protocol !== 'https:' &&
            !(u.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(u.hostname))
        )
            throw Error('Use HTTPS or a loopback URL.');
        if (u.username || u.password || u.hash || (guiOrigins.includes(url) && url !== u.origin))
            throw Error('Invalid allowed origin or redirect URI.');
    }
    const bridge = createBridge({ publicOrigin, now, pollMs, callMs });
    const oauth = createOAuth({ publicOrigin, signingKey, redirects, bridge, now });
    const descriptors = [...tools].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const callbackOrigins = [...new Set(redirects.map((u) => new URL(u).origin))];
    const permitted = new Set([publicOrigin, ...guiOrigins, ...callbackOrigins]);
    const callbackDestinations = callbackOrigins.map((value) => {
        const url = new URL(value);
        return url.protocol === 'http:' && !url.port ? value + ':*' : value;
    });
    const sweepTimer = setInterval(bridge.sweep, 30000);
    sweepTimer.unref();
    const server = http.createServer(async (req, res) => {
        let route = '';
        const method = req.method,
            originHeader = req.headers.origin;
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Referrer-Policy', 'no-referrer');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader(
            'Content-Security-Policy',
            `default-src 'none'; form-action 'self' ${callbackDestinations.join(' ')}; frame-ancestors 'none'; base-uri 'none'`,
        );
        try {
            const url = new URL(req.url, publicOrigin);
            route = url.pathname;
            if (req.headers.host !== origin.host) fail(403, 'Invalid relay Host.');
            if (originHeader && !permitted.has(originHeader)) fail(403, 'Origin is not allowed.');
            if (route.startsWith('/bridge/') && !guiOrigins.includes(originHeader))
                fail(403, 'A configured niBuild GUI origin is required.');
            if (originHeader) {
                res.setHeader('Access-Control-Allow-Origin', originHeader);
                res.setHeader('Vary', 'Origin');
                res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
                res.setHeader(
                    'Access-Control-Allow-Headers',
                    'Authorization, Content-Type, Accept, MCP-Protocol-Version, Mcp-Method, Mcp-Name',
                );
                res.setHeader('Access-Control-Expose-Headers', 'WWW-Authenticate');
            }
            if (method === 'OPTIONS') return send(res, 204);
            if (url.search && route !== '/oauth/authorize') fail(400, 'Unexpected request parameters.');
            if (route === '/health' && method === 'GET') return send(res, 200, { ok: true });
            if (route.startsWith('/bridge/')) {
                if (route === '/bridge/pair' && method === 'POST') {
                    if (!isObject(await read(req, 'application/json'))) fail(400, 'Expected an object.');
                    return send(res, 201, bridge.pair());
                }
                const tab = bridge.browser(bearer(req));
                if (route === '/bridge/pair' && method === 'DELETE') {
                    bridge.revoke(tab);
                    return send(res, 200, { ok: true });
                }
                if (route === '/bridge/poll' && method === 'GET')
                    return send(res, 200, { event: await bridge.poll(tab, res) });
                if (['/bridge/confirm', '/bridge/result'].includes(route) && method === 'POST') {
                    const b = await read(req, 'application/json');
                    if (!isObject(b) || typeof b.id !== 'string') fail(400, 'A pending request ID is required.');
                    if (route === '/bridge/confirm') {
                        if (typeof b.approved !== 'boolean') fail(400, 'Supply an approval decision.');
                        bridge.answer(tab, b.id, 'authorization', b.approved);
                    } else {
                        if (!isObject(b.payload)) fail(400, 'Supply a result object.');
                        bridge.answer(tab, b.id, 'call', b.payload);
                    }
                    return send(res, 200, { ok: true });
                }
            }
            if (
                method === 'GET' &&
                ['/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-protected-resource'].includes(route)
            )
                return send(res, 200, oauth.protectedMetadata);
            if (method === 'GET' && route === '/.well-known/oauth-authorization-server')
                return send(res, 200, oauth.metadata);
            if (method === 'POST' && route === '/oauth/register')
                return send(res, 201, oauth.register(await read(req, 'application/json')));
            if (method === 'GET' && route === '/oauth/authorize') {
                const { page, nonce } = oauth.start(url.searchParams);
                // Chromium suppresses even a same-origin form POST's Origin with no-referrer.
                res.setHeader('Referrer-Policy', 'same-origin');
                res.setHeader(
                    'Set-Cookie',
                    'nibuild_consent=' +
                        nonce +
                        '; HttpOnly; SameSite=Lax; Path=/oauth/authorize; Max-Age=600' +
                        (origin.protocol === 'https:' ? '; Secure' : ''),
                );
                return send(res, 200, page, 'text/html');
            }
            if (method === 'POST' && route === '/oauth/authorize') {
                if (originHeader !== publicOrigin) fail(403, 'Open the consent page on the relay.');
                const dest = await oauth.authorize(
                    await read(req, 'application/x-www-form-urlencoded'),
                    req.headers.cookie || '',
                );
                res.setHeader('Location', dest);
                return send(res, 303);
            }
            if (method === 'POST' && route === '/oauth/token')
                return send(
                    res,
                    200,
                    oauth.token(await read(req, 'application/x-www-form-urlencoded'), req.headers.authorization),
                );
            if (route === '/mcp') {
                const access = bridge.grant(bearer(req), 'access');
                if (!access || access.data.resource !== oauth.resource || access.data.scope !== 'nibuild.author') {
                    res.setHeader(
                        'WWW-Authenticate',
                        'Bearer resource_metadata="' +
                            publicOrigin +
                            '/.well-known/oauth-protected-resource/mcp", scope="nibuild.author"',
                    );
                    return send(res, 401, { error: 'invalid_token' });
                }
                if (method !== 'POST') {
                    res.setHeader('Allow', 'POST');
                    return send(res, 405);
                }
                const accept = req.headers.accept || '*/*';
                if (!accept.includes('*/*') && !accept.includes('application/json'))
                    return send(res, 406, { error: 'JSON response is required.' });
                const frame = await read(req, 'application/json');
                if (!bridge.grant(bearer(req), 'access')) {
                    res.setHeader(
                        'WWW-Authenticate',
                        'Bearer error="invalid_token", resource_metadata="' +
                            publicOrigin +
                            '/.well-known/oauth-protected-resource/mcp"',
                    );
                    return send(res, 401, { error: 'invalid_token' });
                }
                const [status, msg] = await rpc(frame, req.headers, descriptors, async (name, args) => {
                    let payload;
                    try {
                        payload = await bridge.call(access.session, name, args);
                    } catch (e) {
                        if (![429, 503].includes(e.status)) throw e;
                    }
                    return (
                        payload || {
                            error: {
                                code: 'SERVICE_UNAVAILABLE',
                                message:
                                    'The paired tab is offline, busy, or did not return a result. Check the saved revision before retrying a write.',
                            },
                        }
                    );
                });
                return send(res, status, msg);
            }
            fail(404, 'Unknown route.');
        } catch (e) {
            if (route === '/mcp' && e.code === 'parse_error')
                return send(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error.' } });
            send(res, e.status || 500, {
                error: e.status ? e.code || 'request_failed' : 'internal_error',
                error_description: e.status ? e.message : 'Internal service error.',
            });
        }
    });
    server.on('close', () => {
        clearInterval(sweepTimer);
        bridge.close();
    });
    return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const { tools } = await import('../src/authoring/tools.js');
    const publicOrigin = process.env.NIBUILD_PUBLIC_ORIGIN || 'http://127.0.0.1:7345';
    const dev = ['localhost', '127.0.0.1', '[::1]'].includes(new URL(publicOrigin).hostname);
    const list = (value) =>
        value
            ?.split(',')
            .map((s) => s.trim())
            .filter(Boolean);
    const server = createRelay({
        publicOrigin,
        tools,
        signingKey: process.env.NIBUILD_RELAY_KEY || (dev ? secret() : undefined),
        guiOrigins:
            list(process.env.NIBUILD_GUI_ORIGINS) || (dev ? ['http://localhost:5173', 'http://127.0.0.1:5173'] : []),
        redirects: list(process.env.NIBUILD_REDIRECT_URIS) || [
            'http://localhost/callback',
            'http://127.0.0.1/callback',
            'https://chatgpt.com/connector_platform_oauth_redirect',
            'https://claude.ai/api/mcp/auth_callback',
        ],
    });
    server.listen(Number(process.env.PORT || 7345), process.env.HOST || '127.0.0.1', () =>
        console.log('niBuild relay listening for ' + publicOrigin),
    );
}
