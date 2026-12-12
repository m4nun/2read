/**
 * Raw, zero-dependency IndexedDB cache (`contextread-offline-v1`).
 *
 * Stores:
 *  - `books`: downloaded book binaries so a book can be opened fully
 *    offline; kept as ArrayBuffer (no Blob/ObjectURL churn on the hot path).
 *  - `syncQueue`: FIFO of progress/session mutations made while offline,
 *    drained in insertion order when connectivity returns. Items are only
 *    deleted after their processor succeeds, so a failure mid-drain never
 *    loses data.
 */

export interface CachedBookRecord {
  id: string;
  blob: ArrayBuffer;
  mimeType: string;
  cachedAt: number;
  size: number;
}

export interface SyncQueueRecord {
  id?: number;
  type: 'progress' | 'session';
  payload: unknown;
  createdAt: number;
}

const DB_NAME = 'contextread-offline-v1';
const DB_VERSION = 1;
const BOOKS_STORE = 'books';
const SYNC_STORE = 'syncQueue';

let dbPromise: Promise<IDBDatabase> | null = null;

function indexedDbAvailable(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(BOOKS_STORE)) {
        db.createObjectStore(BOOKS_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(SYNC_STORE)) {
        db.createObjectStore(SYNC_STORE, { keyPath: 'id', autoIncrement: true });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      dbPromise = null;
      reject(request.error ?? new Error('IndexedDB open failed'));
    };
    request.onblocked = () => {
      dbPromise = null;
      reject(new Error('IndexedDB open blocked'));
    };
  });
  return dbPromise;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

async function withStore<T>(
  storeName: string,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => Promise<T> | T,
): Promise<T> {
  const db = await openDb();
  const tx = db.transaction(storeName, mode);
  const store = tx.objectStore(storeName);
  const result = await run(store);
  // Read-only transactions finish as soon as requests drain; awaiting
  // completion also flushes writes before callers continue.
  await transactionDone(tx);
  return result;
}

/* ------------------------------------------------------------------ */
/* Books                                                               */
/* ------------------------------------------------------------------ */

export async function getCachedBookFile(
  bookId: string,
): Promise<{ buffer: ArrayBuffer; mimeType: string } | null> {
  if (!indexedDbAvailable()) return null;
  try {
    const record = await withStore(BOOKS_STORE, 'readonly', (store) =>
      requestToPromise(store.get(bookId) as IDBRequest<CachedBookRecord | undefined>),
    );
    if (!record) return null;
    return { buffer: record.blob, mimeType: record.mimeType };
  } catch {
    return null;
  }
}

export async function putCachedBookFile(
  bookId: string,
  buffer: ArrayBuffer,
  mimeType: string,
): Promise<void> {
  if (!indexedDbAvailable()) return;
  const record: CachedBookRecord = {
    id: bookId,
    blob: buffer,
    mimeType,
    cachedAt: Date.now(),
    size: buffer.byteLength,
  };
  await withStore(BOOKS_STORE, 'readwrite', (store) =>
    // `put` performs the structured clone; the caller's buffer stays usable.
    requestToPromise(store.put(record)),
  );
}

export async function deleteCachedBookFile(bookId: string): Promise<void> {
  if (!indexedDbAvailable()) return;
  await withStore(BOOKS_STORE, 'readwrite', (store) =>
    requestToPromise(store.delete(bookId)),
  );
}

export async function getCacheStats(): Promise<{ count: number; totalBytes: number }> {
  if (!indexedDbAvailable()) return { count: 0, totalBytes: 0 };
  return withStore(BOOKS_STORE, 'readonly', (store) =>
    new Promise<{ count: number; totalBytes: number }>((resolve, reject) => {
      let count = 0;
      let totalBytes = 0;
      const cursorReq = store.openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor) {
          resolve({ count, totalBytes });
          return;
        }
        const record = cursor.value as CachedBookRecord;
        count += 1;
        totalBytes += record.size ?? record.blob?.byteLength ?? 0;
        cursor.continue();
      };
      cursorReq.onerror = () =>
        reject(cursorReq.error ?? new Error('IndexedDB cursor failed'));
    }),
  );
}

export async function clearBookCache(): Promise<void> {
  if (!indexedDbAvailable()) return;
  await withStore(BOOKS_STORE, 'readwrite', (store) =>
    requestToPromise(store.clear()),
  );
}

/* ------------------------------------------------------------------ */
/* Offline sync queue                                                  */
/* ------------------------------------------------------------------ */

export async function enqueueOfflineSync(
  type: 'progress' | 'session',
  payload: unknown,
): Promise<void> {
  if (!indexedDbAvailable()) return;
  const record: SyncQueueRecord = { type, payload, createdAt: Date.now() };
  await withStore(SYNC_STORE, 'readwrite', (store) =>
    requestToPromise(store.add(record)),
  );
}

async function collectSyncQueue(): Promise<Array<Required<SyncQueueRecord>>> {
  return withStore(SYNC_STORE, 'readonly', (store) =>
    new Promise<Array<Required<SyncQueueRecord>>>((resolve, reject) => {
      const items: Array<Required<SyncQueueRecord>> = [];
      const cursorReq = store.openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor) {
          resolve(items);
          return;
        }
        const value = cursor.value as SyncQueueRecord;
        if (value.id !== undefined) {
          items.push({ ...value, id: value.id } as Required<SyncQueueRecord>);
        }
        cursor.continue();
      };
      cursorReq.onerror = () =>
        reject(cursorReq.error ?? new Error('IndexedDB cursor failed'));
    }),
  );
}

async function deleteSyncItem(id: number): Promise<void> {
  await withStore(SYNC_STORE, 'readwrite', (store) =>
    requestToPromise(store.delete(id)),
  );
}

let activeDrain: Promise<void> | null = null;

/**
 * Processes queued items strictly in FIFO order, deleting each item only
 * after `processor` resolves. Stops at the first failure (that item and
 * everything after it stay queued) and rejects so the caller can decide
 * whether to retry later. Concurrent calls share a single drain.
 */
export function drainOfflineSyncQueue(
  processor: (item: { type: 'progress' | 'session'; payload: unknown }) => Promise<void>,
): Promise<void> {
  if (activeDrain) return activeDrain;
  if (!indexedDbAvailable()) return Promise.resolve();

  const run = (async (): Promise<void> => {
    const items = await collectSyncQueue();
    for (const item of items) {
      await processor({ type: item.type, payload: item.payload });
      await deleteSyncItem(item.id);
    }
  })();

  activeDrain = run;
  const clear = (): void => {
    if (activeDrain === run) activeDrain = null;
  };
  void run.then(clear, clear);
  return run;
}
