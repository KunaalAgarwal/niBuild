import { createHmac, timingSafeEqual } from 'node:crypto';
import { digest, fail, isObject, secret } from './bridge.mjs';

export const scope = 'nibuild.author';
const verified = (a, b) => {
    if (typeof a !== 'string' || typeof b !== 'string') return false;
    const first = Buffer.from(a),
        other = Buffer.from(b);
    return first.length === other.length && timingSafeEqual(first, other);
};
function escapeHtml(s) {
    return s.replace(/[&"'<>]/g, (c) => ({ '&': '&amp;', '"': '&quot;', "'": '&#39;', '<': '&lt;', '>': '&gt;' })[c]);
}

export function createOAuth({ publicOrigin, redirects, signingKey, bridge, now = Date.now }) {
    const resource = publicOrigin + '/mcp';
    // Native MCP clients allocate a new loopback port on each login (RFC 8252).
    // A portless loopback callback in the allowlist permits only a port change.
    function allowedRedirect(value) {
        if (redirects.includes(value)) return true;
        try {
            const url = new URL(value);
            if (!url.port || url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
                return false;
            url.port = '';
            return redirects.includes(url.href);
        } catch {
            return false;
        }
    }
    const sig = (body, namespace) =>
        createHmac('sha256', signingKey)
            .update(publicOrigin + ':' + namespace + ':' + body)
            .digest('base64url');
    const seal = (v, ns) => {
        const body = Buffer.from(JSON.stringify(v)).toString('base64url');
        return body + '.' + sig(body, ns);
    };
    const unseal = (v, ns) => {
        if (typeof v !== 'string' || v.length > 6500) return null;
        const [body, tag, extra] = v.split('.');
        if (extra !== undefined || !verified(tag, sig(body, ns))) return null;
        try {
            return JSON.parse(Buffer.from(body, 'base64url').toString());
        } catch {
            return null;
        }
    };
    const oauthError = (status, code, message) => fail(status, message, code);
    const metadata = {
        issuer: publicOrigin,
        authorization_endpoint: publicOrigin + '/oauth/authorize',
        token_endpoint: publicOrigin + '/oauth/token',
        registration_endpoint: publicOrigin + '/oauth/register',
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none', 'client_secret_basic', 'client_secret_post'],
        authorization_response_iss_parameter_supported: true,
        scopes_supported: [scope],
    };
    function verifyScope(requested) {
        if (
            requested != null &&
            requested !== '' &&
            (typeof requested !== 'string' || requested.split(' ').some((part) => part !== scope))
        ) {
            oauthError(400, 'invalid_scope', 'Unsupported authorization scope.');
        }
    }
    function register(body) {
        if (
            !isObject(body) ||
            !Array.isArray(body.redirect_uris) ||
            !body.redirect_uris.length ||
            body.redirect_uris.length > 8 ||
            body.redirect_uris.some((u) => typeof u !== 'string' || !allowedRedirect(u))
        ) {
            oauthError(400, 'invalid_redirect_uri', 'Use an exact callback URL registered with this relay.');
        }
        verifyScope(body.scope);
        const auth = body.token_endpoint_auth_method || 'client_secret_basic';
        if (!metadata.token_endpoint_auth_methods_supported.includes(auth))
            oauthError(400, 'invalid_client_metadata', 'Unsupported token authentication method.');
        const urls = [...new Set(body.redirect_uris)];
        const name =
            typeof body.client_name === 'string'
                ? body.client_name
                      .replace(/[\p{C}]/gu, '')
                      .trim()
                      .slice(0, 60)
                : '';
        const client_id = seal({ urls, auth, name, nonce: secret() }, 'client');
        return {
            client_id,
            redirect_uris: urls,
            token_endpoint_auth_method: auth,
            grant_types: metadata.grant_types_supported,
            response_types: ['code'],
            ...(auth === 'none' ? {} : { client_secret: sig(client_id, 'secret'), client_secret_expires_at: 0 }),
        };
    }
    function start(params) {
        const p = Object.fromEntries(params),
            client = unseal(p.client_id, 'client');
        if (!client?.urls.includes(p.redirect_uri) || !allowedRedirect(p.redirect_uri))
            oauthError(400, 'invalid_client', 'The client or redirect URL is not registered.');
        if (
            p.response_type !== 'code' ||
            p.code_challenge_method !== 'S256' ||
            !/^[A-Za-z0-9_-]{43}$/.test(p.code_challenge || '')
        )
            oauthError(400, 'invalid_request', 'Use an authorization code with PKCE S256.');
        if (p.resource !== undefined && p.resource !== resource)
            oauthError(400, 'invalid_target', 'Unknown protected resource.');
        verifyScope(p.scope);
        const origin = new URL(p.redirect_uri).host;
        const clientName = client.name ? client.name + ' (' + origin + ')' : origin;
        const flow = {
            clientName,
            clientId: p.client_id,
            redirect: p.redirect_uri,
            challenge: p.code_challenge,
            state: p.state || '',
            resource,
            nonce: secret(),
            until: now() + 600000,
        };
        const page =
            '<!doctype html><html lang="en"><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connect to niBuild</title><main><h1>Connect to niBuild</h1><p>Authorize ' +
            escapeHtml(clientName) +
            ' to read and edit the workspace in your open niBuild tab. Enter the pairing code from that tab, then return to niBuild to approve the request.</p><form method="post" action="/oauth/authorize"><input type="hidden" name="flow" value="' +
            seal(flow, 'flow') +
            '"><label>niBuild pairing code <input name="pairingCode" required autocomplete="off" maxlength="32"></label> <button>Request access</button></form></main></html>';
        return { page, nonce: flow.nonce };
    }
    async function authorize(form, cookie) {
        const f = unseal(form.get('flow'), 'flow');
        if (!f || now() >= f.until || !cookie.split(/;\s*/).includes('nibuild_consent=' + f.nonce))
            oauthError(400, 'invalid_request', 'The consent page expired. Start the connection again.');
        const redirect = new URL(f.redirect);
        redirect.searchParams.set('state', f.state);
        redirect.searchParams.set('iss', publicOrigin);
        const session = await bridge.confirm(form.get('pairingCode'), f.clientName);
        if (!session) redirect.searchParams.set('error', 'access_denied');
        else redirect.searchParams.set('code', bridge.issue(session, 'code', f, 60000));
        return redirect.href;
    }
    function token(form, authorization = '') {
        let id = form.get('client_id'),
            pw = form.get('client_secret');
        const basic = /^Basic ([A-Za-z0-9+/=]+)$/i.exec(authorization);
        if (basic) {
            const decoded = Buffer.from(basic[1], 'base64').toString(),
                split = decoded.indexOf(':');
            if (split < 0 || pw) oauthError(401, 'invalid_client', 'Invalid client credentials.');
            const basicId = decodeURIComponent(decoded.slice(0, split));
            if (id && id !== basicId) oauthError(401, 'invalid_client', 'Client identifier mismatch.');
            id = basicId;
            pw = decodeURIComponent(decoded.slice(split + 1));
        }
        const client = unseal(id, 'client');
        if (
            !client ||
            (client.auth === 'none'
                ? !!pw || !!basic
                : !verified(pw, sig(id, 'secret')) || (client.auth === 'client_secret_basic') !== !!basic)
        ) {
            oauthError(401, 'invalid_client', 'Invalid client credentials.');
        }
        if (form.has('resource') && form.get('resource') !== resource)
            oauthError(400, 'invalid_target', 'Unknown protected resource.');
        verifyScope(form.get('scope'));
        const kind = form.get('grant_type'),
            refresh = kind === 'refresh_token';
        if (!refresh && kind !== 'authorization_code') oauthError(400, 'unsupported_grant_type', 'Unsupported grant.');
        const key = form.get(refresh ? 'refresh_token' : 'code') || '';
        const grant = bridge.grant(key, refresh ? 'refresh' : 'code');
        if (!grant || grant.data.clientId !== id || grant.data.resource !== resource)
            oauthError(400, 'invalid_grant', 'Grant expired or invalid.');
        if (!refresh) {
            const verifier = form.get('code_verifier') || '';
            if (
                !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) ||
                !verified(grant.data.challenge, digest(verifier)) ||
                grant.data.redirect !== form.get('redirect_uri')
            )
                oauthError(400, 'invalid_grant', 'Redirect URL or verifier mismatch.');
        }
        bridge.grant(key, refresh ? 'refresh' : 'code', true);
        const binding = { clientId: id, resource, scope };
        return {
            access_token: bridge.issue(grant.session, 'access', binding, 3600000),
            refresh_token: bridge.issue(grant.session, 'refresh', binding, 8 * 3600000),
            token_type: 'Bearer',
            expires_in: Math.max(0, Math.floor((Math.min(now() + 3600000, grant.session.expires) - now()) / 1000)),
            scope,
        };
    }
    return {
        metadata,
        resource,
        protectedMetadata: {
            resource,
            authorization_servers: [publicOrigin],
            scopes_supported: [scope],
            bearer_methods_supported: ['header'],
        },
        register,
        start,
        authorize,
        token,
    };
}
