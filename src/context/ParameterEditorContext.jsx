import { createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore } from 'react';
const Context = createContext(null);
export const sessionKey = (ws, node) => JSON.stringify([ws, node]);
const fresh = () => ({
    edits: {},
    ui: { open: { Required: true }, query: '', changed: false },
    error: null,
    saved: false,
    closing: false,
});
function createDraftStore() {
    const entries = new Map();
    function get(key) {
        if (!entries.has(key)) entries.set(key, { state: fresh(), listeners: new Set(), position: {} });
        return entries.get(key);
    }
    function update(key, fn) {
        const entry = get(key);
        entry.state = fn(entry.state);
        entry.listeners.forEach((f) => f());
    }
    return { entries, get, update };
}
export function ParameterProvider({ children, commit, ready, workspaces }) {
    const [store] = useState(createDraftStore);
    useEffect(() => {
        const guard = (e) => {
            if ([...store.entries.values()].some((v) => Object.keys(v.state.edits).length)) {
                e.preventDefault();
                e.returnValue = '';
            }
        };
        window.addEventListener('beforeunload', guard);
        return () => window.removeEventListener('beforeunload', guard);
    }, [store]);
    useEffect(() => {
        for (const key of store.entries.keys()) {
            const [ws, id] = JSON.parse(key);
            if (!workspaces.find((w) => w.id === ws)?.nodes.some((n) => n.id === id)) store.entries.delete(key);
        }
    }, [store, workspaces]);
    return <Context.Provider value={{ store, commit, ready }}>{children}</Context.Provider>;
}
export const useParameterService = () => useContext(Context);
export function useParameterDraft(key) {
    const { store } = useParameterService();
    const entry = store.get(key);
    const subscribe = useCallback(
        (fn) => {
            entry.listeners.add(fn);
            return () => entry.listeners.delete(fn);
        },
        [entry],
    );
    const draft = useSyncExternalStore(subscribe, () => entry.state);
    const update = useCallback((fn) => store.update(key, fn), [store, key]);
    return [draft, update, entry.position];
}
