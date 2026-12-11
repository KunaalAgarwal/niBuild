import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { test } from 'node:test';

import { createRelay } from './server.mjs';
import { digest, secret } from './bridge.mjs';
import { tools } from '../src/authoring/tools.js';

const listen = async (server) => {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return server.address().port;
};
const close = (server) => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
};

test(
    'Chromium sends the same origin on the consent form POST; the callback receives only an authorization code',
    { skip: !process.env.PLAYWRIGHT_MODULE, timeout: 20000 },
    async (t) => {
        const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE);
        const callback = http.createServer((_req, res) => res.end('Returned to client.'));
        const callbackPort = await listen(callback);
        t.after(() => close(callback));
        const redirect = 'http://127.0.0.1:' + callbackPort + '/callback';
        const reservation = http.createServer();
        const port = await listen(reservation);
        await close(reservation);
        const origin = 'http://127.0.0.1:' + port;
        const relay = createRelay({
            publicOrigin: origin,
            guiOrigins: [origin],
            redirects: [redirect],
            signingKey: secret(),
            tools,
            pollMs: 8000,
        });
        relay.listen(port, '127.0.0.1');
        await once(relay, 'listening');
        t.after(() => close(relay));
        const origins = [];
        const routes = [];
        relay.prependListener('request', (req) => {
            routes.push(req.method + ' ' + req.url.split('?')[0]);
            if (req.method === 'POST' && req.url === '/oauth/authorize') origins.push(req.headers.origin);
        });
        const post = (path, body, headers = {}) =>
            fetch(origin + path, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Origin: origin, ...headers },
                body: JSON.stringify(body),
            });
        const pairing = await (await post('/bridge/pair', {})).json();
        const client = await (
            await post('/oauth/register', { redirect_uris: [redirect], token_endpoint_auth_method: 'none' })
        ).json();
        const authUrl =
            origin +
            '/oauth/authorize?' +
            new URLSearchParams({
                response_type: 'code',
                client_id: client.client_id,
                redirect_uri: redirect,
                resource: origin + '/mcp',
                scope: 'nibuild.author',
                state: 'browser-test',
                code_challenge: digest(secret()),
                code_challenge_method: 'S256',
            });
        const browser = await chromium.launch({
            ...(process.env.CHROME_EXECUTABLE && { executablePath: process.env.CHROME_EXECUTABLE }),
        });
        t.after(() => browser.close());
        const page = await browser.newPage();
        await page.goto(authUrl);
        await page.getByLabel('niBuild pairing code').fill(pairing.pairingCode);
        const headers = { Origin: origin, Authorization: 'Bearer ' + pairing.browserToken };
        const polling = fetch(origin + '/bridge/poll', { headers });
        const navigation = page.getByRole('button', { name: 'Request access' }).click({ noWaitAfter: true });
        const answer = await polling;
        assert.equal(answer.status, 200);
        const { event } = await answer.json();
        assert.deepEqual(origins, [origin], JSON.stringify(routes));
        assert.equal(event?.type, 'authorization');
        assert.equal((await post('/bridge/confirm', { id: event.id, approved: true }, headers)).status, 200);
        await navigation;
        await page.waitForURL((url) => url.origin === new URL(redirect).origin);
        const returned = new URL(page.url());
        assert(returned.searchParams.get('code'));
        assert.equal(returned.searchParams.get('state'), 'browser-test');
        assert.equal(returned.searchParams.get('iss'), origin);
        assert.equal(returned.searchParams.has('access_token'), false);
    },
);
