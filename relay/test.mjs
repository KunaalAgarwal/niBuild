import { mkdtemp, writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { digest, secret } from './bridge.mjs';
import { createRelay } from './server.mjs';
import { tools as authoringTools } from '../src/authoring/tools.js';

const gui = 'https://canvas.example',
    issuer = 'http://127.0.0.1:7345',
    redirect = 'https://client.example/callback',
    name = 'nibuild_get_workflow';
const descriptors = [...authoringTools].sort((a, b) => a.name.localeCompare(b.name));
const snapshot = (workflowId) => ({
    schemaVersion: 1,
    workflow: {
        workflowId,
        name: 'received-in-tab',
        kind: 'workflow',
        revision: 1,
        catalogVersion: 'fixture',
        builderVersion: 'fixture',
    },
    graph: { nodes: [], edges: [], outputs: null },
});
const json = { 'Content-Type': 'application/json' },
    form = { 'Content-Type': 'application/x-www-form-urlencoded' },
    auth = (s) => ({ Authorization: 'Bearer ' + s });
async function setup(t) {
    let time = Date.now();
    const srv = createRelay({
        publicOrigin: issuer,
        guiOrigins: [gui],
        redirects: [redirect, 'http://localhost/callback'],
        signingKey: secret(),
        tools: descriptors,
        now: () => time,
        pollMs: 1800,
        callMs: 2500,
    });
    srv.listen(0, '127.0.0.1');
    await once(srv, 'listening');
    t.after(() => {
        srv.closeAllConnections();
        return new Promise((resolve) => srv.close(resolve));
    });
    const port = srv.address().port;
    function request(method, path, body, headers = {}) {
        return new Promise((resolve, reject) => {
            const req = http.request(
                { hostname: '127.0.0.1', port, path, method, headers: { Host: new URL(issuer).host, ...headers } },
                (res) => {
                    const data = [];
                    res.on('data', (c) => data.push(c));
                    res.on('end', () => {
                        const raw = Buffer.concat(data).toString('utf8');
                        resolve({
                            status: res.statusCode,
                            raw,
                            data: res.headers['content-type']?.includes('application/json')
                                ? JSON.parse(raw)
                                : undefined,
                            headers: res.headers,
                        });
                    });
                },
            );
            req.on('error', reject);
            req.end(
                body instanceof URLSearchParams
                    ? body.toString()
                    : body === undefined
                      ? undefined
                      : JSON.stringify(body),
            );
        });
    }
    const post = (path, body, headers = {}) => request('POST', path, body, { ...json, ...headers });
    const pair = async () => {
        const r = await post('/bridge/pair', {}, { Origin: gui });
        assert.equal(r.status, 201);
        return r.data;
    };
    const browser = (token) => ({ ...auth(token), Origin: gui });
    const poll = (p) => request('GET', '/bridge/poll', undefined, browser(p.browserToken));
    const toolCall = (s, id, args) =>
        post('/mcp', { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }, auth(s));
    const exchange = (params) => request('POST', '/oauth/token', new URLSearchParams(params), form);
    async function login(p, approved = true) {
        const client = await post('/oauth/register', { redirect_uris: [redirect], token_endpoint_auth_method: 'none' });
        assert.equal(client.status, 201);
        const id = client.data.client_id,
            verifier = secret(),
            query = new URLSearchParams({
                response_type: 'code',
                client_id: id,
                redirect_uri: redirect,
                resource: issuer + '/mcp',
                scope: 'nibuild.author',
                state: 'case-A',
                code_challenge: digest(verifier),
                code_challenge_method: 'S256',
            });
        const page = await request('GET', '/oauth/authorize?' + query);
        assert.equal(page.status, 200);
        const flow = /name="flow" value="([^"]+)"/.exec(page.raw)[1],
            cookie = page.headers['set-cookie'][0].split(';')[0];
        const pending = poll(p);
        const reply = request('POST', '/oauth/authorize', new URLSearchParams({ flow, pairingCode: p.pairingCode }), {
            ...form,
            Origin: issuer,
            Cookie: cookie,
        });
        const event = (await pending).data.event;
        assert.equal(event.type, 'authorization');
        assert.equal(event.clientName, 'client.example');
        assert.equal((await post('/bridge/confirm', { id: event.id, approved }, browser(p.browserToken))).status, 200);
        const callback = await reply;
        assert.equal(callback.status, 303);
        const u = new URL(callback.headers.location);
        assert.equal(u.origin, 'https://client.example');
        assert.equal(u.searchParams.get('state'), 'case-A');
        assert.equal(u.searchParams.get('iss'), issuer);
        if (!approved) {
            assert.equal(u.searchParams.get('error'), 'access_denied');
            return;
        }
        const body = {
            grant_type: 'authorization_code',
            client_id: id,
            code: u.searchParams.get('code'),
            redirect_uri: redirect,
            resource: issuer + '/mcp',
            code_verifier: verifier,
        };
        assert.equal((await exchange({ ...body, code_verifier: secret() })).status, 400);
        assert.equal((await exchange({ ...body, scope: 'other' })).data.error, 'invalid_scope');
        assert.equal((await exchange({ ...body, resource: 'https://other.example/mcp' })).status, 400);
        const tok = await exchange(body);
        assert.equal(tok.status, 200);
        assert.equal((await exchange(body)).status, 400);
        return { ...tok.data, client_id: id };
    }
    return { port, request, post, pair, poll, login, toolCall, browser, exchange, advance: (ms) => (time += ms) };
}

test('OAuth, two isolated tabs, modern and legacy discovery, delivery, revoke and offline', async (t) => {
    const { request, post, pair, poll, login, browser, exchange, toolCall, advance } = await setup(t);
    assert.equal((await post('/bridge/pair', {}, { Origin: 'https://untrusted.example' })).status, 403);
    const noauth = await post('/mcp', {});
    assert.equal(noauth.status, 401);
    assert.match(noauth.headers['www-authenticate'], /resource_metadata=/);
    const meta = await request('GET', '/.well-known/oauth-protected-resource/mcp');
    assert.equal(meta.data.resource, issuer + '/mcp');
    assert.equal((await post('/oauth/register', { redirect_uris: ['https://untrusted.example'] })).status, 400);
    assert.equal(
        (
            await post('/oauth/register', {
                redirect_uris: ['http://localhost:56789/callback'],
                token_endpoint_auth_method: 'none',
            })
        ).status,
        201,
    );
    assert.equal(
        (
            await post('/oauth/register', {
                redirect_uris: ['http://localhost:56789/other'],
                token_endpoint_auth_method: 'none',
            })
        ).status,
        400,
    );
    assert.equal(
        (await post('/oauth/register', { redirect_uris: [redirect], scope: 'extra.admin' })).data.error,
        'invalid_scope',
    );
    const a = await pair(),
        b = await pair();
    await login(a, false);
    const ta = await login(a),
        tb = await login(b);
    assert.equal((await post('/mcp', {}, auth(a.browserToken))).status, 401);
    assert.equal((await request('GET', '/bridge/poll', undefined, browser(ta.access_token))).status, 401);
    const init = await post(
        '/mcp',
        {
            jsonrpc: '2.0',
            id: 1,
            method: 'initialize',
            params: { protocolVersion: '2025-06-18', clientInfo: { name: 'tester', version: '1' }, capabilities: {} },
        },
        auth(ta.access_token),
    );
    assert.equal(init.data.result.protocolVersion, '2025-06-18');
    assert.equal(
        (await post('/mcp', { jsonrpc: '2.0', method: 'notifications/initialized' }, auth(ta.access_token))).status,
        202,
    );
    const hdr = { ...auth(ta.access_token), 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'server/discover' };
    const _meta = {
        'io.modelcontextprotocol/protocolVersion': '2026-07-28',
        'io.modelcontextprotocol/clientCapabilities': {},
    };
    const discover = await post('/mcp', { jsonrpc: '2.0', id: 2, method: 'server/discover', params: { _meta } }, hdr);
    assert.equal(discover.data.result.resultType, 'complete');
    const list = await post(
        '/mcp',
        { jsonrpc: '2.0', id: 3, method: 'tools/list', params: { _meta } },
        { ...hdr, 'Mcp-Method': 'tools/list' },
    );
    assert.deepEqual(list.data.result.tools, descriptors);
    const mismatch = await post('/mcp', { jsonrpc: '2.0', id: 3, method: 'tools/list', params: { _meta } }, hdr);
    assert.equal(mismatch.data.error.code, -32020);
    const offline = await toolCall(ta.access_token, 4, { workflowId: 'A' });
    assert.equal(offline.data.result.structuredContent.error.code, 'SERVICE_UNAVAILABLE');
    const waitA = poll(a);
    const pending = toolCall(ta.access_token, 5, { workflowId: 'A' });
    const event = (await waitA).data.event;
    assert.equal(event.type, 'call');
    assert.equal(event.name, name);
    assert.deepEqual(event.arguments, { workflowId: 'A' });
    assert.equal(typeof event.expiresAt, 'number');
    const ans = { id: event.id, payload: snapshot('A') };
    assert.equal((await post('/bridge/result', ans, browser(b.browserToken))).status, 404);
    assert.equal((await post('/bridge/result', ans, browser(a.browserToken))).status, 200);
    assert.deepEqual((await pending).data.result.structuredContent, ans.payload);
    assert.equal((await post('/bridge/result', ans, browser(a.browserToken))).status, 404);
    const refresh = {
        grant_type: 'refresh_token',
        refresh_token: tb.refresh_token,
        resource: issuer + '/mcp',
        client_id: tb.client_id,
    };
    assert.equal((await exchange({ ...refresh, scope: 'extra.admin' })).data.error, 'invalid_scope');
    const rotated = await exchange(refresh);
    assert.equal(rotated.status, 200);
    assert.equal((await exchange(refresh)).status, 400);
    const waitB = poll(b),
        pendingB = toolCall(rotated.data.access_token, 7, { workflowId: 'B' });
    assert.equal((await waitB).data.event.type, 'call');
    assert.equal((await request('DELETE', '/bridge/pair', undefined, browser(b.browserToken))).status, 200);
    assert.equal((await pendingB).data.result.isError, true);
    assert.equal((await toolCall(rotated.data.access_token, 6, {})).status, 401);
    advance(91000);
    assert.equal((await toolCall(ta.access_token, 9, {})).status, 401);
});

test(
    'official Python SDK initializes, lists tools and calls the paired tab',
    { skip: !process.env.MCP_TEST_PYTHON },
    async (t) => {
        const { port, pair, login, poll, post, browser } = await setup(t);
        const p = await pair(),
            token = await login(p),
            waiting = poll(p);
        const program = [
            'import asyncio, httpx, os',
            'from mcp import ClientSession',
            'from mcp.client.streamable_http import streamable_http_client',
            'async def main():',
            ' async with httpx.AsyncClient(headers={"Authorization":"Bearer "+os.environ["TEST_MCP_TOKEN"],"Host":"127.0.0.1:7345"}) as h:',
            '  async with streamable_http_client(os.environ["TEST_MCP_ENDPOINT"],http_client=h) as (r,w,_):',
            '   async with ClientSession(r,w) as s:',
            '    await s.initialize(); tools=await s.list_tools(); assert "nibuild_get_workflow" in [tool.name for tool in tools.tools]',
            '    result=await s.call_tool("nibuild_get_workflow",{"workflowId":"verified"}); assert result.structuredContent["workflow"]["workflowId"]=="verified"',
            'asyncio.run(main())',
        ].join('\n');
        const child = spawn(process.env.MCP_TEST_PYTHON, ['-c', program], {
            env: {
                ...process.env,
                TEST_MCP_TOKEN: token.access_token,
                TEST_MCP_ENDPOINT: 'http://127.0.0.1:' + port + '/mcp',
            },
        });
        let logs = '';
        child.stderr.on('data', (c) => (logs += c));
        const exited = once(child, 'exit');
        let next = waiting;
        let event = null;
        for (let i = 0; !event && i < 4; i++) {
            event = (await next).data.event;
            if (!event) next = poll(p);
        }
        assert.equal(event?.type, 'call', logs);
        await post(
            '/bridge/result',
            { id: event.id, payload: snapshot(event.arguments.workflowId) },
            browser(p.browserToken),
        );
        assert.equal((await exited)[0], 0, logs);
    },
);

test(
    'Claude Code lists the relay tools and reads through MCP',
    { skip: !process.env.MCP_TEST_CLAUDE, timeout: 40000 },
    async (t) => {
        const { port, pair, login, poll, post, browser } = await setup(t);
        const p = await pair(),
            tok = await login(p);
        const tmp = await mkdtemp(join(tmpdir(), 'nibuild-cli-'));
        const config = join(tmp, 'case.json');
        await writeFile(
            config,
            JSON.stringify({
                mcpServers: {
                    nibuild: {
                        type: 'http',
                        url: 'http://127.0.0.1:' + port + '/mcp',
                        headers: { Host: new URL(issuer).host, Authorization: 'Bearer ' + tok.access_token },
                    },
                },
            }),
            { mode: 0o600 },
        );
        t.after(() => unlink(config).catch(() => {}));
        let listed = false,
            completed = false;
        // Local Messages fixture selects a read-only tool, then checks its result.
        // Claude Code handles MCP negotiation, discovery and the actual tool call.
        const model = http.createServer(async (req, res) => {
            const data = [];
            for await (const part of req) data.push(part);
            if (!req.url.startsWith('/v1/messages')) {
                res.writeHead(404);
                res.end();
                return;
            }
            const query = JSON.parse(Buffer.concat(data).toString()),
                key = 'mcp__nibuild__' + name;
            listed ||= !!query.tools?.some((x) => x.name === key);
            const found = query.messages?.some(
                (m) =>
                    Array.isArray(m.content) &&
                    m.content.some(
                        (c) => c.type === 'tool_result' && JSON.stringify(c.content).includes('received-in-tab'),
                    ),
            );
            if (found) completed = true;
            const block = found
                ? { type: 'text', text: 'Read complete.' }
                : { type: 'tool_use', id: 'tool_local_check', name: key, input: { workflowId: 'case-1' } };
            const stop = found ? 'end_turn' : 'tool_use';
            const message = {
                id: 'msg_local',
                type: 'message',
                role: 'assistant',
                content: [],
                model: query.model,
                stop_reason: null,
                stop_sequence: null,
                usage: { input_tokens: 4, output_tokens: 4 },
            };
            if (!query.stream) {
                res.setHeader('content-type', 'application/json');
                res.end(JSON.stringify({ ...message, content: [block], stop_reason: stop }));
                return;
            }
            res.setHeader('Content-Type', 'text/event-stream');
            const emit = (type, d) =>
                res.write('event: ' + type + '\ndata: ' + JSON.stringify({ type, ...d }) + '\n\n');
            emit('message_start', { message });
            emit('content_block_start', {
                index: 0,
                content_block: found ? { type: 'text', text: '' } : { ...block, input: {} },
            });
            emit('content_block_delta', {
                index: 0,
                delta: found
                    ? { type: 'text_delta', text: block.text }
                    : { type: 'input_json_delta', partial_json: JSON.stringify(block.input) },
            });
            emit('content_block_stop', { index: 0 });
            emit('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 4 } });
            emit('message_stop', {});
            res.end();
        });
        model.listen(0, '127.0.0.1');
        await once(model, 'listening');
        t.after(() => {
            model.closeAllConnections();
            model.close();
        });
        const args = [
            '--bare',
            '-p',
            '--strict-mcp-config',
            '--mcp-config',
            config,
            '--no-session-persistence',
            '--setting-sources',
            '',
            '--tools',
            '',
            '--allowedTools',
            'mcp__nibuild__' + name,
            '--max-turns',
            '2',
            '--model',
            'claude-sonnet-4-5',
            '--',
            'Read workflow case-1 using the connected niBuild tool.',
        ];
        const child = spawn(process.env.MCP_TEST_CLAUDE, args, {
            cwd: tmp,
            env: {
                PATH: process.env.PATH,
                CLAUDE_CONFIG_DIR: tmp,
                ANTHROPIC_BASE_URL: 'http://127.0.0.1:' + model.address().port,
                ANTHROPIC_API_KEY: 'local-test-only',
                CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
                ENABLE_TOOL_SEARCH: 'false',
                NO_PROXY: '127.0.0.1,localhost',
                HTTP_PROXY: 'http://127.0.0.1:1',
                HTTPS_PROXY: 'http://127.0.0.1:1',
            },
        });
        t.after(() => {
            child.kill();
        });
        let log = '';
        child.stdout.on('data', (c) => (log += c));
        child.stderr.on('data', (c) => (log += c));
        let done = false;
        const stopped = once(child, 'exit').then(([code]) => {
            done = true;
            return code;
        });
        let call;
        for (let k = 0; k < 12 && !done; k++) {
            const event = (await poll(p)).data.event;
            if (!event) continue;
            call = event;
            await post(
                '/bridge/result',
                { id: event.id, payload: snapshot(event.arguments.workflowId) },
                browser(p.browserToken),
            );
            break;
        }
        if (!call) child.kill();
        const code = await stopped;
        assert.equal(listed, true, log.slice(-1500));
        assert.equal(call?.name, name, log.slice(-1500));
        assert.equal(completed, true, log.slice(-1500));
        assert.equal(code, 0, log.slice(-1500));
    },
);
