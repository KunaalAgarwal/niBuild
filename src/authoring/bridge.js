// A browser credential exists only in this closure. Nothing is retried after losing a
// connection. A request already committed when its response is lost can replay its receipt.
export function openBridge(origin, call, { onApproval, onState }) {
    const lifetime = new AbortController();
    let token,
        closed = false;
    const pending = new Map();
    const headers = () => ({ 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) });
    async function http(path, body, options = {}) {
        const response = await fetch(origin + '/bridge/' + path, {
            method: body === undefined ? 'GET' : 'POST',
            headers: headers(),
            credentials: 'omit',
            cache: 'no-store',
            ...(body !== undefined && { body: JSON.stringify(body) }),
            signal: lifetime.signal,
            ...options,
        });
        if (!response.ok) throw new Error('Relay request failed (HTTP ' + response.status + ').');
        return response.json();
    }
    const revoke = () => {
        if (token)
            fetch(origin + '/bridge/pair', {
                method: 'DELETE',
                headers: headers(),
                credentials: 'omit',
                keepalive: true,
            }).catch(() => {});
        token = undefined;
    };
    function disconnect() {
        if (closed) return;
        closed = true;
        lifetime.abort();
        revoke();
        window.removeEventListener('pagehide', disconnect);
    }
    async function handle(event) {
        if (closed || Date.now() >= event.expiresAt) return;
        if (event.type === 'authorization') {
            pending.set(event.id, event);
            onApproval(event);
            return;
        }
        if (event.type !== 'call') return;
        const signal = AbortSignal.any([
            lifetime.signal,
            AbortSignal.timeout(Math.max(1, event.expiresAt - Date.now())),
        ]);
        let payload = await call(event.name, event.arguments, { signal });
        if (signal.aborted || closed) return;
        const size = new Blob([JSON.stringify({ id: event.id, payload })]).size;
        if (size > 4 * 1024 * 1024)
            payload = {
                error: {
                    code: 'RESULT_TOO_LARGE',
                    message:
                        'This response exceeds the 4 MiB relay limit. Page the inventory or read the workflow in the browser.',
                },
            };
        await http('result', { id: event.id, payload });
    }
    async function start() {
        try {
            const grant = await http('pair', {});
            token = grant.browserToken;
            if (closed) {
                revoke();
                return;
            }
            onState({
                status: 'waiting',
                code: grant.pairingCode,
                mcpUrl: grant.mcpUrl,
                expires: grant.pairingExpiresAt,
            });
            while (!closed) {
                const { event } = await http('poll');
                if (event) void handle(event).catch(() => {}); // A lost reply never replays a mutation.
            }
        } catch (e) {
            if (!closed) {
                disconnect();
                onState({ status: 'error', message: e.message });
            }
        }
    }
    window.addEventListener('pagehide', disconnect);
    void start();
    return {
        disconnect,
        async confirm(id, approved) {
            const event = pending.get(id);
            pending.delete(id);
            if (!event || Date.now() >= event.expiresAt) throw new Error('Approval expired. Start pairing again.');
            await http('confirm', { id, approved });
            if (approved) onState({ status: 'connected', clientName: event.clientName, mcpUrl: origin + '/mcp' });
        },
    };
}
