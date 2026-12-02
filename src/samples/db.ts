/**
 * Tiny IndexedDB wrapper for the sample library. Two stores: small metadata
 * records (listed on startup) and the original file bytes (read only when a
 * sample is played, previewed or exported).
 */

const DB_NAME = 'pixel-synth'
const DB_VERSION = 1
export const META = 'sample-meta'
export const DATA = 'sample-data'

let dbPromise: Promise<IDBDatabase> | null = null

function open(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: 'id' })
      if (!db.objectStoreNames.contains(DATA)) db.createObjectStore(DATA, { keyPath: 'id' })
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  return dbPromise
}

const done = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })

const finished = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })

export async function getAll<T>(store: string): Promise<T[]> {
  const db = await open()
  return done(db.transaction(store).objectStore(store).getAll()) as Promise<T[]>
}

export async function get<T>(store: string, id: string): Promise<T | undefined> {
  const db = await open()
  return done(db.transaction(store).objectStore(store).get(id)) as Promise<T | undefined>
}

/** Writes records to several stores in one transaction (all or nothing). */
export async function putAll(records: { store: string; value: unknown }[]): Promise<void> {
  const db = await open()
  const tx = db.transaction([...new Set(records.map((r) => r.store))], 'readwrite')
  for (const r of records) tx.objectStore(r.store).put(r.value)
  await finished(tx)
}

export async function removeFrom(stores: string[], id: string): Promise<void> {
  const db = await open()
  const tx = db.transaction(stores, 'readwrite')
  for (const s of stores) tx.objectStore(s).delete(id)
  await finished(tx)
}
