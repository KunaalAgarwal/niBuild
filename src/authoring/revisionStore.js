// The request receipt and the snapshot it identifies commit in one IndexedDB transaction.
// A second tab can hold a separate connection. Read/write transactions on these
// stores are serialized by IndexedDB across both connections.
export function authoringError(code, message, status, extra = {}) {
    return Object.assign(new Error(message), { code, status, ...extra });
}

export function canonicalJSON(value) {
    return JSON.stringify(value, (_, item) =>
        item && typeof item === 'object' && !Array.isArray(item)
            ? Object.fromEntries(
                  Object.keys(item)
                      .sort()
                      .map((key) => [key, item[key]]),
              )
            : item,
    );
}

// A revision records the workflow's execution settings as `execution`, {} when
// none are set. A revision that was stored before they were recorded has no
// such key: it says nothing about them, which is not the same as none set.
const settingsOf = (snapshot) => canonicalJSON(snapshot.execution ?? {});

function requestValue(request) {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

export function createRevisionStore(databaseName = 'niBuild-authoring-v1') {
    let connection;

    function open() {
        if (connection) return connection;
        connection = new Promise((resolve, reject) => {
            const request = indexedDB.open(databaseName, 1);
            request.onupgradeneeded = () => {
                const db = request.result;
                db.createObjectStore('heads');
                db.createObjectStore('revisions');
                db.createObjectStore('receipts');
            };
            request.onsuccess = () => {
                const db = request.result;
                db.onversionchange = () => {
                    db.close();
                    connection = undefined;
                };
                resolve(db);
            };
            request.onerror = () => reject(request.error);
        }).catch((error) => {
            connection = undefined;
            throw error;
        });
        return connection;
    }

    async function write(signal, change) {
        const db = await open();
        signal?.throwIfAborted();
        const tx = db.transaction(['heads', 'revisions', 'receipts'], 'readwrite');
        const abort = () => {
            try {
                tx.abort();
            } catch {
                // Completion may already have been queued.
            }
        };
        signal?.addEventListener('abort', abort, { once: true });
        const complete = new Promise((resolve, reject) => {
            tx.oncomplete = resolve;
            tx.onabort = () =>
                reject(signal?.reason ?? tx.error ?? new Error('The workspace transaction was aborted.'));
        });
        try {
            // Await only requests from this transaction while it is active.
            const result = await change(
                tx.objectStore('heads'),
                tx.objectStore('revisions'),
                tx.objectStore('receipts'),
            );
            await complete;
            return result;
        } catch (error) {
            abort();
            await complete.catch(() => {});
            throw error;
        } finally {
            signal?.removeEventListener('abort', abort);
        }
    }

    function createWithStatus(snapshot, { existing = false, signal, owner = null } = {}) {
        return write(signal, async (heads, revisions, receipts) => {
            const id = snapshot.workflow.workflowId;
            const head = await requestValue(heads.get(id));
            if (head) {
                const saved = await requestValue(revisions.get([id, existing ? head.revision : 1]));
                if (!existing) {
                    const creator = await requestValue(receipts.get([id, 0]));
                    // Compare author-supplied creation content. The build installed
                    // in this tab may have changed since the original request.
                    const initial = {
                        ...snapshot,
                        workflow: { ...snapshot.workflow, builderVersion: saved.workflow.builderVersion },
                    };
                    // The same request made again of a revision that predates the settings.
                    if (!Object.hasOwn(saved, 'execution') && settingsOf(initial) === settingsOf({}))
                        delete initial.execution;
                    if ((creator?.owner ?? null) !== owner || canonicalJSON(saved) !== canonicalJSON(initial))
                        throw authoringError('WORKFLOW_EXISTS', 'A different workflow already uses this ID.', 409);
                }
                return { snapshot: saved, created: false };
            }
            revisions.add(snapshot, [id, 1]);
            heads.add(snapshot.workflow, id);
            receipts.add({ owner }, [id, 0]);
            return { snapshot, created: true };
        });
    }

    async function create(snapshot, options) {
        return (await createWithStatus(snapshot, options)).snapshot;
    }

    function commit(id, payload, apply, { signal } = {}) {
        return write(signal, async (heads, revisions, receipts) => {
            const key = [id, payload.requestId];
            const digest = canonicalJSON(payload);
            const receipt = await requestValue(receipts.get(key));
            if (receipt) {
                if (receipt.digest !== digest)
                    throw authoringError('REQUEST_ID_REUSED', 'This request ID belongs to another edit.', 409);
                return { snapshot: await requestValue(revisions.get([id, receipt.revision])), replayed: true };
            }
            const head = await requestValue(heads.get(id));
            if (!head) throw authoringError('WORKFLOW_NOT_FOUND', 'The workflow does not exist.', 404);
            if (payload.baseRevision !== head.revision)
                throw authoringError('REVISION_CONFLICT', 'The workflow changed. Read the latest revision.', 409, {
                    currentRevision: head.revision,
                });
            const current = await requestValue(revisions.get([id, head.revision]));
            const updated = apply(current, payload.operations);
            let snapshot = current;
            if (
                updated.name !== head.name ||
                updated.notes !== head.notes ||
                canonicalJSON(updated.graph) !== canonicalJSON(current.graph) ||
                settingsOf(updated) !== settingsOf(current)
            ) {
                const workflow = { ...head, name: updated.name, notes: updated.notes, revision: head.revision + 1 };
                snapshot = { ...current, workflow, graph: updated.graph, execution: updated.execution ?? {} };
                revisions.add(snapshot, [id, workflow.revision]);
                heads.put(workflow, id);
            }
            receipts.add({ digest, revision: snapshot.workflow.revision }, key);
            return { snapshot, replayed: false };
        });
    }

    async function get(id, revision) {
        const db = await open();
        const tx = db.transaction(['heads', 'revisions']);
        const head = await requestValue(tx.objectStore('heads').get(id));
        if (!head) throw authoringError('WORKFLOW_NOT_FOUND', 'The workflow does not exist.', 404);
        const snapshot = await requestValue(tx.objectStore('revisions').get([id, revision ?? head.revision]));
        if (!snapshot) throw authoringError('REVISION_NOT_FOUND', 'The workflow revision does not exist.', 404);
        return snapshot;
    }

    async function list() {
        const db = await open();
        return requestValue(db.transaction('heads').objectStore('heads').getAll());
    }

    return { create, createWithStatus, commit, get, list };
}
