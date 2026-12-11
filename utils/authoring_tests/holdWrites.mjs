// Used with page.evaluate to place two independent writers behind the same
// lock. IndexedDB permits more requests on a transaction from its callbacks.
export function holdWrites() {
    return new Promise((resolve, reject) => {
        const opening = indexedDB.open('niBuild-authoring-v1', 1);
        opening.onerror = () => reject(opening.error);
        opening.onsuccess = () => {
            const db = opening.result;
            const tx = db.transaction('heads', 'readwrite');
            let held = true;
            window.releaseRevisionTestLock = () => {
                held = false;
            };
            const next = () => {
                tx.objectStore('heads').get('__test_lock__').onsuccess = () => {
                    resolve();
                    if (held) next();
                };
            };
            tx.oncomplete = () => db.close();
            next();
        };
    });
}
