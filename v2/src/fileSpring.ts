import type { DragEvent } from 'react'
import { SpringHold, springDelay } from './shared/springHold'
import { uiText } from './shared/localization'
import type { Attachment } from './shared/types'
import { readOnlyMessage } from './shared/readOnly'
import { addFiles, get, toast, useHQ, type State } from './store'

export type DropChat = { profile: string; sid?: string; draftKey?: string }

// Files from the Finder held over a chat's row open that chat under the drag. Let go on the row and the chat opens
// with them attached. There is only ever one drag, so one hold serves every list.
const hold = new SpringHold()
let lit: HTMLElement | undefined
let timer: ReturnType<typeof setTimeout> | undefined
let moved = 0
let inside = false
if (typeof document !== 'undefined') {
  // A picture dragged from inside HQ also carries a file. Leave it to the list's own handling.
  document.addEventListener(
    'dragstart',
    () => {
      inside = true
      // The dragged element can go away before its dragend. The pointer only moves again once a drag is over.
      document.addEventListener(
        'pointermove',
        () => {
          inside = false
        },
        { capture: true, once: true },
      )
    },
    true,
  )
  document.addEventListener(
    'dragend',
    () => {
      inside = false
    },
    true,
  )
}

function light(next?: HTMLElement) {
  if (lit !== next) delete lit?.dataset.fileDrop
  lit = next
  if (lit) lit.dataset.fileDrop = 'over'
}
function clear() {
  clearTimeout(timer)
  timer = undefined
  hold.reset()
  light()
}
function tick(open: () => unknown) {
  // A drag that ended without telling this row stops sending dragover.
  if (performance.now() - moved > 600) return clear()
  const key = hold.due(performance.now())
  if (key !== undefined) {
    hold.didOpen(key)
    if (lit) lit.dataset.fileDrop = 'open'
    void Promise.resolve(open()).catch(toast)
  }
  timer = setTimeout(() => tick(open), key === undefined ? springDelay : 300)
}

const chatOf = (s: State, chat: DropChat) => {
  const t = s.threads[s.key]
  if (s.noChat || !t || t.profile !== chat.profile) return
  if (chat.draftKey) return s.key === chat.draftKey ? t : undefined
  return chat.sid
    ? t.sid === chat.sid || t.requested === chat.sid
      ? t
      : undefined
    : !t.requested && !s.key.includes('::draft-')
      ? t
      : undefined
}
/** Resolves with the chat's key once it is the one on screen and has loaded. */
function shown(chat: DropChat, wait = 6000) {
  const ready = (s: State) => {
    const t = chatOf(s, chat)
    return t && !t.loading && (t.sid || !t.requested || t.error) ? s.key : undefined
  }
  return new Promise<string | undefined>((resolve) => {
    const now = ready(get())
    if (now) return resolve(now)
    const done = (key?: string) => {
      off()
      clearTimeout(limit)
      resolve(key)
    }
    const off = useHQ.subscribe((s) => {
      const key = ready(s)
      if (key) done(key)
    })
    const limit = setTimeout(() => done(), wait)
  })
}
export async function dropOnChat(files: File[], chat: DropChat, open: () => unknown) {
  if (get().host?.readOnly) return toast(readOnlyMessage)
  let staged: Attachment[] | undefined
  let failed: unknown
  const staging = Promise.all(files.map((file) => window.hq.dropped(file))).then(
    (all) => {
      staged = all
    },
    (e) => {
      failed = e
    },
  )
  await open()
  await staging
  if (!staged) return toast(failed)
  const key = await shown(chat)
  if (!key) return toast(uiText('The chat didn’t open. Drop the files on it again.'))
  await addFiles(staged, key)
}

export function fileSpring(chat: DropChat, open: () => unknown) {
  const id = JSON.stringify([chat.profile, chat.sid, chat.draftKey])
  const files = (e: DragEvent<HTMLElement>) => !inside && e.dataTransfer.types.includes('Files')
  return {
    onDragOver(e: DragEvent<HTMLElement>) {
      if (!files(e)) return
      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer.dropEffect = 'copy'
      moved = performance.now()
      if (!hold.over(id, moved)) return
      clearTimeout(timer)
      light(e.currentTarget)
      timer = setTimeout(() => tick(open), springDelay)
    },
    onDragLeave(e: DragEvent<HTMLElement>) {
      if (
        lit === e.currentTarget &&
        !(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))
      )
        clear()
    },
    onDrop(e: DragEvent<HTMLElement>) {
      if (!files(e)) return
      e.preventDefault()
      e.stopPropagation()
      const dropped = [...e.dataTransfer.files]
      clear()
      if (dropped.length) void dropOnChat(dropped, chat, open).catch(toast)
    },
  }
}
