import { isObject } from './bridge.mjs';

const modern = '2026-07-28';
const legacy = ['2025-11-25', '2025-06-18', '2025-03-26'];
const versions = [modern, ...legacy];
const info = { name: 'nibuild', version: '1.0.0' };

export async function rpc(request, headers, tools, invoke) {
    const id = request?.id;
    const error = (status, code, message, data) => [
        status,
        { jsonrpc: '2.0', id: id ?? null, error: { code, message, ...(data && { data }) } },
    ];
    if (
        !isObject(request) ||
        request.jsonrpc !== '2.0' ||
        typeof request.method !== 'string' ||
        (id !== undefined && typeof id !== 'string' && !Number.isSafeInteger(id))
    )
        return error(400, -32600, 'Invalid request.');
    const { method, params = {} } = request;
    if (!isObject(params)) return error(400, -32602, 'Expected object parameters.');
    const metaVersion = params._meta?.['io.modelcontextprotocol/protocolVersion'];
    const headerVersion = headers['mcp-protocol-version'];
    const isModern = !!metaVersion || method === 'server/discover' || headerVersion === modern;
    if (isModern) {
        if (
            typeof metaVersion !== 'string' ||
            !isObject(params._meta?.['io.modelcontextprotocol/clientCapabilities'])
        ) {
            return error(400, -32602, 'Missing per-request protocol version or client capabilities.');
        }
        let name = headers['mcp-name'];
        if (typeof name === 'string' && name.startsWith('=?base64?') && name.endsWith('?='))
            name = Buffer.from(name.slice(9, -2), 'base64').toString('utf8');
        if (
            metaVersion !== headerVersion ||
            headers['mcp-method'] !== method ||
            (['tools/call', 'prompts/get', 'resources/read'].includes(method) && name !== (params.name ?? params.uri))
        )
            return error(400, -32020, 'MCP headers do not match the request.');
        if (metaVersion !== modern)
            return error(400, -32022, 'Unsupported protocol version.', { supported: versions, requested: metaVersion });
    } else if (headerVersion && !legacy.includes(headerVersion)) {
        return error(400, -32022, 'Unsupported protocol version.', { supported: versions, requested: headerVersion });
    }
    const ok = (payload) => [
        200,
        {
            jsonrpc: '2.0',
            id,
            result: isModern
                ? { resultType: 'complete', _meta: { 'io.modelcontextprotocol/serverInfo': info }, ...payload }
                : payload,
        },
    ];
    if (id === undefined)
        return method.startsWith('notifications/') ? [202, null] : error(400, -32600, 'Request ID required.');
    if (method === 'initialize' && !isModern) {
        if (
            typeof params.protocolVersion !== 'string' ||
            !isObject(params.capabilities) ||
            !isObject(params.clientInfo)
        )
            return error(400, -32602, 'Malformed initialize parameters.');
        return ok({
            protocolVersion: legacy.includes(params.protocolVersion) ? params.protocolVersion : legacy[0],
            capabilities: { tools: {} },
            serverInfo: info,
        });
    }
    if (method === 'server/discover' && isModern)
        return ok({ supportedVersions: versions, capabilities: { tools: {} } });
    if (method === 'ping') return ok({});
    if (method === 'tools/list') return ok({ tools });
    if (method !== 'tools/call') return error(isModern ? 404 : 200, -32601, 'Method not found.');
    if (typeof params.name !== 'string' || (params.arguments !== undefined && !isObject(params.arguments)))
        return error(400, -32602, 'Malformed tools/call parameters.');
    if (!tools.some((tool) => tool.name === params.name)) return error(200, -32602, 'Unknown tool.');
    const payload = await invoke(params.name, params.arguments || {});
    return ok({
        isError: !!payload.error,
        structuredContent: payload,
        content: [{ type: 'text', text: JSON.stringify(payload) }],
    });
}
