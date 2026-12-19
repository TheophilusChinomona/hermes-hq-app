import { savedURL } from '../src/shared/browser'

// One budget per gateway window across all of its chats. Check memory when
// the working set changes, never with a background timer.
export function livePageLimit(memory: { free: number; available?: number; purgeable?: number }) {
  const available = memory.available ?? memory.free + (memory.purgeable ?? 0)
  return available < 512 * 1024 ? 4 : 8 // Electron reports KiB
}

export type PageActivity = {
  detached?: unknown
  sharing?: boolean
  preview?: unknown
  edited?: boolean
  playing?: boolean
  token?: string
}

export function canSuspend(tab: PageActivity) {
  return !!tab.token && !(tab.detached || tab.sharing || tab.preview || tab.edited || tab.playing)
}

// Never keep Chromium's opaque pageState (can contain form data), or
// reconstruct a partial history across a sign-in callback or unsafe URL.
export function resumeHistory(entries: { url: string; title: string }[], index: number, url: string) {
  if (entries.length > 100 || entries[index]?.url !== url || entries.some((entry) => !savedURL(entry.url)))
    return
  return { index, entries: entries.map(({ url, title }) => ({ url, title: title.slice(0, 512) })) }
}

// Installed alongside the document token, only once per isolated world.
// Track edits without exporting the input event or storing field values.
export const trackEdits = `if (globalThis.hqEdited === undefined) {
  globalThis.hqEdited = false
  for (const type of ['beforeinput','input','change','drop','paste','submit'])
    window.addEventListener(type, () => { globalThis.hqEdited = true }, { capture: true, once: true })
}`

// A missing marker, embedded editor, non-default form value (including
// browser autofill) or playing video keeps the page live. Only a boolean
// crosses the isolation boundary.
export const idlePage = `globalThis.hqEdited === false && document.designMode === 'off' &&
  !document.querySelector('[contenteditable],canvas,iframe,frame,object,embed') &&
  !Array.from(document.querySelectorAll('input:not([type=hidden]),textarea,option')).some(field =>
    field instanceof HTMLOptionElement ? field.selected !== field.defaultSelected :
    field.value !== field.defaultValue || field.checked !== field.defaultChecked) &&
  !Array.from(document.querySelectorAll('audio,video')).some(media => !media.paused && !media.ended)`

// Snapshot order is oldest first. An asynchronous check can race re-selection,
// a new document, a control change, closing a chat or playing media.
export async function trimPages<T extends PageActivity & { id: string; version: number }>(
  pages: Map<string, T>,
  limit: number,
  idle: (page: T) => boolean,
  inspect: (page: T) => Promise<boolean>,
  suspend: (page: T) => void,
) {
  for (const page of [...pages.values()]) {
    if (pages.size <= limit) break
    if (pages.get(page.id) !== page || !canSuspend(page) || !idle(page)) continue
    const version = page.version
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const safe = await Promise.race([
        inspect(page),
        new Promise<false>((resolve) => {
          timer = setTimeout(() => resolve(false), 1000)
        }),
      ])
      if (
        safe === true &&
        version === page.version &&
        pages.size > limit &&
        pages.get(page.id) === page &&
        canSuspend(page) &&
        idle(page)
      )
        suspend(page)
    } catch {
      // Leave a busy, unresponsive or changing page alone.
    } finally {
      clearTimeout(timer)
    }
  }
}
