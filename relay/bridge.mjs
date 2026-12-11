import { createHash, randomBytes } from 'node:crypto';

export const secret = () => randomBytes(32).toString('base64url');
export const digest = (s) => createHash('sha256').update(s).digest('base64url');
export function fail(status, message, code) {
    throw Object.assign(new Error(message), { status, code });
}
export const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export function createBridge({ publicOrigin, now = Date.now, pollMs = 20000, callMs = 45000 }) {
    const browsers = new Map();
    const pairing = new Map();
    const grants = new Map();
    const maxLifetime = 8 * 60 * 60 * 1000;

    function revoke(session) {
        browsers.delete(session.key);
        pairing.delete(session.pairingKey);
        for (const key of session.tokens) grants.delete(key);
        for (const task of session.tasks.values()) task.finish(undefined);
        session.poll?.(null);
    }
    function sweep() {
        for (const session of browsers.values()) {
            if (now() >= session.expires || now() - session.lastSeen >= 90000) revoke(session);
            else if (now() >= session.pairingExpires) pairing.delete(session.pairingKey);
        }
    }
    function pair() {
        sweep();
        if (browsers.size >= 512) fail(429, 'The relay is at capacity.');
        const browserToken = secret();
        const pairingCode = randomBytes(8).toString('hex').toUpperCase().match(/.{4}/g).join('-');
        const session = {
            key: digest(browserToken),
            pairingKey: digest(pairingCode),
            expires: now() + maxLifetime,
            pairingExpires: now() + 600000,
            lastSeen: now(),
            tasks: new Map(),
            tokens: new Set(),
        };
        browsers.set(session.key, session);
        pairing.set(session.pairingKey, session);
        return {
            browserToken,
            pairingCode,
            mcpUrl: publicOrigin + '/mcp',
            expiresAt: new Date(session.expires).toISOString(),
            pairingExpiresAt: new Date(session.pairingExpires).toISOString(),
        };
    }
    function browser(token) {
        sweep();
        const session = browsers.get(digest(token));
        if (!session) fail(401, 'Browser pairing has expired.');
        session.lastSeen = now();
        return session;
    }
    function byCode(code) {
        sweep();
        const key = digest(String(code).trim().toUpperCase());
        const session = pairing.get(key);
        if (!session) fail(400, 'Pairing code is invalid or expired.');
        return session;
    }
    function dispatch(session, event, timeout) {
        if (!session.poll) fail(503, 'The niBuild tab is offline or busy. Retry while it is connected.');
        if (session.tasks.size >= 16) fail(429, 'Too many pending requests on this tab.');
        const id = secret();
        return new Promise((resolve) => {
            function finish(value) {
                clearTimeout(timer);
                session.tasks.delete(id);
                resolve(value);
            }
            const timer = setTimeout(() => finish(undefined), timeout);
            const delivery = { ...event, id, expiresAt: now() + timeout };
            session.tasks.set(id, { type: event.type, expiresAt: delivery.expiresAt, finish });
            session.poll(delivery);
        });
    }
    async function poll(session, response) {
        if (session.poll) fail(409, 'A poll is already in progress.');
        return new Promise((resolve) => {
            function finish(value) {
                clearTimeout(timer);
                response.removeListener('close', onClose);
                session.poll = null;
                resolve(value);
            }
            const onClose = () => finish(null);
            const timer = setTimeout(() => finish(null), pollMs);
            session.poll = finish;
            response.once('close', onClose);
        });
    }
    function answer(session, id, type, value) {
        const task = session.tasks.get(id);
        if (!task || task.type !== type || now() >= task.expiresAt) fail(404, 'No such pending request on this tab.');
        task.finish(value);
    }
    async function confirm(code, clientName) {
        const session = byCode(code);
        if (session.awaiting) fail(409, 'A connection request is already pending in this tab.');
        session.awaiting = true;
        try {
            const accepted = await dispatch(session, { type: 'authorization', clientName }, 90000);
            if (accepted !== true || !browsers.has(session.key)) return null;
            pairing.delete(session.pairingKey);
            return session;
        } finally {
            session.awaiting = false;
        }
    }
    function issue(session, kind, data, ttl) {
        const token = secret(),
            key = digest(token);
        // Bound memory even when a client rotates refresh tokens repeatedly.
        if (session.tokens.size >= 16) {
            const oldest = session.tokens.values().next().value;
            grants.delete(oldest);
            session.tokens.delete(oldest);
        }
        session.tokens.add(key);
        grants.set(key, { session, kind, data, expires: Math.min(session.expires, now() + ttl) });
        return token;
    }
    function grant(token, kind, consume = false) {
        sweep();
        const key = digest(token),
            entry = grants.get(key);
        if (!entry || entry.kind !== kind) return null;
        if (consume || now() >= entry.expires) {
            grants.delete(key);
            entry.session.tokens.delete(key);
        }
        return now() < entry.expires ? entry : null;
    }
    return {
        pair,
        browser,
        poll,
        confirm,
        answer,
        revoke,
        issue,
        grant,
        sweep,
        call: (session, name, args) => dispatch(session, { type: 'call', name, arguments: args }, callMs),
        close: () => {
            for (const session of browsers.values()) revoke(session);
        },
    };
}
