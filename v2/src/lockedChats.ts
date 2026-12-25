import { persistFiles } from './continuity'
import { get, newDraftKey, setDraft, startDraft, toast, update } from './store'

/** Open a new chat with the same Bot and move the unsent message there. Nothing is sent. */
export function continueLockedChat(key: string) {
  const old = get().threads[key]
  if (!old) return
  const { profile, draft, files, links } = old
  const next = newDraftKey(profile)
  const waiting = get().threads[next]
  const attached = !!(files.length || links?.length)
  if (attached && waiting && (waiting.files.length || waiting.links?.length || waiting.draft))
    return toast('This Bot has an unsent new chat. Finish it first to keep both drafts.')
  startDraft(profile, draft)
  // A guard may have kept the old chat open. The draft stays with it then.
  if (get().key !== next || (draft && get().threads[next]?.draft !== draft)) return
  if (attached) {
    update(next, { files, links })
    void persistFiles(next, profile, files, toast, links).then((saved) => {
      if (saved) void persistFiles(key, profile, [], toast)
    })
    update(key, { files: [], links: undefined })
  }
  setDraft('', key)
}
