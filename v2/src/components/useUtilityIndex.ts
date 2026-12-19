import { useEffect, useMemo, useReducer, useRef } from 'react'
import type { Message } from '../shared/types'
import { indexEntry, indexInput, RevisionIndex, type Entry, type IndexMode } from './utilityIndex'

// One batch in flight per open view. Changing the streaming tail must not
// restart an in-progress history scan or accumulate a backlog of old tails.
export function useUtilityIndex(mode: IndexMode, pages: Message[][]) {
  const index = useMemo(() => new RevisionIndex(mode), [mode])
  const [version, refresh] = useReducer((n) => n + 1, 0)
  const { hits, missing } = useMemo(() => index.read(pages), [pages, index, version])
  const pending = useRef<Message[]>([])
  useEffect(() => {
    pending.current = missing
  }, [missing])
  const loading = missing.length > 0
  useEffect(() => {
    if (!loading) return
    let worker: Worker | undefined
    let timer: ReturnType<typeof setTimeout>
    let active = true
    let batch: Message[]
    let queue = pending.current
    let offset = 0
    function done(entries: Entry[]) {
      if (!active) return
      entries.forEach((entry, i) => index.commit(batch[i], entry))
      if (offset < queue.length) run()
      else {
        // Reconcile against the latest rows, including edits and deletions
        // during the scan, before scheduling any additional work.
        worker?.terminate()
        refresh()
      }
    }
    function fallback() {
      if (!active || !worker) return
      worker.terminate()
      worker = undefined
      offset -= batch.length
      run()
    }
    function run() {
      const start = offset
      let size = 0
      while (offset < queue.length && offset - start < (worker ? 128 : 8) && size < 256000) {
        const row = queue[offset++]
        size += row.role === 'tool' ? (row.result?.length ?? 0) : row.text.length
      }
      batch = queue.slice(start, offset)
      if (!worker) {
        timer = setTimeout(() => done(batch.map((m) => indexEntry(mode, indexInput(mode, m)))), 0)
        return
      }
      try {
        worker.postMessage({ mode, rows: batch.map((m) => indexInput(mode, m)) })
      } catch {
        fallback()
      }
    }
    try {
      worker = new Worker(new URL('./utilityIndex.worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = (e) => done(e.data)
      worker.onmessageerror = fallback
      worker.onerror = (e) => {
        e.preventDefault()
        fallback()
      }
    } catch {
      /* A packaged renderer may disallow workers. Yield between small batches. */
    }
    run()
    return () => {
      active = false
      clearTimeout(timer)
      worker?.terminate()
      queue = []
    }
  }, [index, loading, mode, version])
  return { hits, loading }
}
