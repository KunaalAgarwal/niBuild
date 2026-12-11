// Opt in with node --require ./relay/trace-test-protocol.cjs. Intended for local interoperability tests.
const { channel } = require('node:diagnostics_channel');
const revisions = new Set(['2025-03-26', '2025-06-18', '2025-11-25', '2026-07-28']);

channel('http.server.request.start').subscribe(({ request, response }) => {
    if (request.method !== 'POST' || request.url !== '/mcp') return;
    const revision = request.headers['mcp-protocol-version'];
    if (!revisions.has(revision)) return;
    // The relay's tools/call result is the only RPC response with structuredContent and isError.
    // Inspect the result shape in memory so no input, token, RPC ID, tool name or result is printed.
    const end = response.end;
    response.end = function (chunk, ...args) {
        if (this.statusCode === 200 && typeof chunk === 'string' && chunk.includes('"structuredContent":')) {
            try {
                const result = JSON.parse(chunk).result;
                if (
                    typeof result?.isError === 'boolean' &&
                    Array.isArray(result.content) &&
                    Object.hasOwn(result, 'structuredContent')
                ) {
                    console.log('MCP test observation: tools/call ' + revision);
                }
            } catch {
                /* Payloads outside the MCP result format provide no observation. */
            }
        }
        return end.call(this, chunk, ...args);
    };
});
