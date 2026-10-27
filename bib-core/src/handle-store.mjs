// A FileSystemDirectoryHandle structured-clones into IndexedDB but not chrome.storage/localStorage, so chosen folders are persisted here and re-hydrated each open; permission is still re-verified per browser session.

/**
 * The database name is the address the handle is filed under; changing it strands the handle, so each consumer names its own once and keeps it.
 * @param {{dbName: string, storeName?: string, key?: string}} options
 */
export function createHandleStore({
  dbName,
  storeName = "handles",
  key = "libraryDir",
}) {
  if (!dbName) throw new Error("createHandleStore needs a dbName");

  function openDb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(storeName))
          req.result.createObjectStore(storeName);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () =>
        reject(new Error("Folder storage upgrade is blocked by another page"));
    });
  }

  /** Read and write in ONE transaction, so two windows' changes can't overwrite each other: `transform` gets the stored value (null when there is none) and returns the value to store, which this resolves to. */
  async function update(transform) {
    const db = await openDb();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, "readwrite");
        const store = tx.objectStore(storeName);
        const req = store.get(key);
        let value = null;
        req.onsuccess = () => {
          value = transform(req.result || null);
          store.put(value, key);
        };
        req.onerror = () => reject(req.error);
        tx.oncomplete = () => resolve(value);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () =>
          reject(tx.error || new Error("Folder storage transaction aborted"));
      });
    } finally {
      db.close();
    }
  }

  async function load() {
    const db = await openDb();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, "readonly");
        const req = tx.objectStore(storeName).get(key);
        let value = null;
        req.onsuccess = () => {
          value = req.result || null;
        };
        req.onerror = () => reject(req.error);
        tx.oncomplete = () => resolve(value);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () =>
          reject(tx.error || new Error("Folder storage transaction aborted"));
      });
    } finally {
      db.close();
    }
  }

  return { load, update };
}

/** Readwrite permission on the stored handle for THIS session; `interactive` prompts, and must be called from a user gesture. */
export async function verifyPermission(handle, interactive) {
  const opts = { mode: "readwrite" };
  if ((await handle.queryPermission(opts)) === "granted") return true;
  if (interactive && (await handle.requestPermission(opts)) === "granted")
    return true;
  return false;
}
