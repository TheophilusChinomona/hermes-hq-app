import { useSyncExternalStore } from 'react'
import { get } from './store'

// The state of an interactive tile someone chose as its picture. It belongs to that exact file, so a new
// copy of the page draws itself again. Pictures stay on this Mac.
const name = 'hq-tile-pictures',
  kept = 60
type Saved = { key: string; hash: string; at: number; image: Blob }
const urls = new Map<string, { hash: string; url: string } | null>()
const listeners = new Set<() => void>()
const tell = () => {
  for (const notify of listeners) notify()
}
const slot = (id: string) => JSON.stringify([get().host?.gatewayId ?? '', id])

function open() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 1)
    request.onupgradeneeded = () => request.result.createObjectStore('pictures', { keyPath: 'key' })
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}
async function run<T>(mode: IDBTransactionMode, use: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await open()
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = use(db.transaction('pictures', mode).objectStore('pictures'))
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  } finally {
    db.close()
  }
}
export async function contentHash(source: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}
function show(key: string, saved?: Saved) {
  const old = urls.get(key)
  if (old) URL.revokeObjectURL(old.url)
  urls.set(key, saved ? { hash: saved.hash, url: URL.createObjectURL(saved.image) } : null)
  tell()
}
export async function savePicture(id: string, source: string, image: Blob) {
  const saved: Saved = { key: slot(id), hash: await contentHash(source), at: Date.now(), image }
  await run('readwrite', (store) => store.put(saved))
  show(saved.key, saved)
  const all = await run('readonly', (store) => store.getAll() as IDBRequest<Saved[]>)
  for (const old of all.sort((a, b) => b.at - a.at).slice(kept))
    await run('readwrite', (store) => store.delete(old.key))
}
export async function clearPicture(id: string) {
  const key = slot(id)
  await run('readwrite', (store) => store.delete(key))
  show(key)
}

const hashes = new Map<string, string>()
/** The chosen picture for this exact page, once it has been read. */
export function useTilePicture(id: string, source: string | undefined) {
  const key = slot(id)
  const url = useSyncExternalStore(
    (notify) => {
      listeners.add(notify)
      return () => void listeners.delete(notify)
    },
    () => {
      if (!source) return
      const found = urls.get(key)
      if (found === undefined) {
        urls.set(key, null)
        void run('readonly', (store) => store.get(key) as IDBRequest<Saved | undefined>).then(
          (saved) => {
            if (saved) show(key, saved)
          },
          () => {},
        )
        return
      }
      if (!found) return
      const hash = hashes.get(source)
      if (hash === undefined) {
        hashes.set(source, '')
        if (hashes.size > kept * 2) hashes.delete(hashes.keys().next().value!)
        void contentHash(source).then((value) => {
          hashes.set(source, value)
          tell()
        })
        return
      }
      return hash === found.hash ? found.url : undefined
    },
  )
  return url
}
