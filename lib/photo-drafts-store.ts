import type { PhotoDrafts } from './recipe-import/drafts';

// Keeps a half-checked batch of photographed Recipes in this browser, so closing
// the page does not lose it. IndexedDB because it holds photos, which are too big
// for localStorage.
//
// Best effort: a browser that refuses storage still imports, and only loses the
// batch when the page closes. Keyed by user, so two people sharing a browser do
// not see each other's photos.
const STORE = 'photo-drafts';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('big-shop', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest): Promise<PhotoDrafts | undefined> {
  try {
    const db = await open();
    try {
      return await new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE, mode);
        const request = action(transaction.objectStore(STORE));
        transaction.oncomplete = () => resolve(request.result);
        transaction.onabort = () => reject(transaction.error);
      });
    } finally {
      db.close();
    }
  } catch {
    return undefined;
  }
}

export const loadPhotoDrafts = (userId: string) => run('readonly', (store) => store.get(userId));

export const savePhotoDrafts = (userId: string, drafts: PhotoDrafts) =>
  run('readwrite', (store) => (drafts.photos.length || drafts.drafts.length
    ? store.put(drafts, userId)
    : store.delete(userId)));
