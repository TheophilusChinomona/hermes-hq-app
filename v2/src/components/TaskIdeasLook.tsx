import { errorWords } from '../shared/errorWords'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { errorText } from '../shared/identity'
import { uiText } from '../shared/localization'
import type { IdeasLook } from '../shared/tasks'
import { lookedWords } from '../shared/ideasLook'
import { set, toast, useHQ } from '../store'
import { useToday } from './useToday'
import { Spinner } from './ui'

// When the Bots last looked for ideas, and Look Now. While they look, HQ reads again every few seconds until
// they answer, for ten minutes at most.
export function useIdeasLook(on: boolean, reload: () => void) {
  const readOnly = useHQ((s) => !!s.host?.readOnly)
  const online = useHQ((s) => s.status === 'online')
  const language = useHQ((s) => s.prefs.language)
  const timezone = useHQ((s) => s.prefs.timezone)
  useToday(timezone)
  const [page, show] = useState<IdeasLook>()
  const [error, fail] = useState('')
  const [asking, wait] = useState(false)
  const refresh = useRef(reload)
  refresh.current = reload
  const looking = !!page?.looking
  useEffect(() => {
    if (!on || !online) return
    let live = true
    window.hq.call('taskIdeas', undefined).then(
      (next) => {
        if (live) {
          show(next)
          fail('')
        }
      },
      (e) => {
        if (live) fail(errorText(e))
      },
    )
    return () => {
      live = false
    }
  }, [on, online])
  useEffect(() => {
    if (!looking || !online) return
    let live = true
    let timer = 0
    const until = Date.now() + 600_000
    const read = async () => {
      let next: IdeasLook | undefined
      try {
        next = await window.hq.call('taskIdeas', undefined)
      } catch {
        /* The next read tries again. */
      }
      if (!live) return
      if (next && !next.looking) {
        show(next)
        refresh.current()
      } else if (Date.now() < until) timer = window.setTimeout(read, 4000)
      else show((old) => old && { ...old, looking: false })
    }
    timer = window.setTimeout(read, 4000)
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [looking, online])
  async function look() {
    if (asking || looking) return
    wait(true)
    fail('')
    try {
      await window.hq.call('taskIdeasLook', undefined)
      show((old) => ({ on: true, at: old?.at ?? '07:30', ranAt: old?.ranAt ?? '', looking: true }))
    } catch (e) {
      fail(uiText('Couldn’t look now.') + ' ' + errorWords(errorText(e)))
    } finally {
      wait(false)
    }
  }
  const words = page && lookedWords(page, language, timezone)
  return {
    looking,
    at: words?.at ?? '',
    error,
    head: on ? (
      <span className="task-inline">
        {looking ? (
          <>
            <Spinner size={13} /> <small role="status">{uiText('Looking…')}</small>
          </>
        ) : (
          <>
            {words && <small>{words.looked}</small>}
            {!readOnly && (
              <button type="button" disabled={asking || !online} onClick={() => void look()}>
                {uiText('Look Now')}
              </button>
            )}
          </>
        )}
      </span>
    ) : undefined,
  }
}

/** Undo for a dismissed idea, offered for a few seconds. */
export function useIdeaUndo(reload: () => void) {
  const [gone, note] = useState<{ id: string }>()
  const [busy, wait] = useState(false)
  useEffect(() => {
    if (!gone || busy) return
    const timer = window.setTimeout(() => note(undefined), 6000)
    return () => window.clearTimeout(timer)
  }, [gone, busy])
  async function restore() {
    if (!gone || busy) return
    wait(true)
    try {
      await window.hq.call('taskIdeaRestore', { id: gone.id })
      note(undefined)
      reload()
    } catch (e) {
      note(undefined)
      toast(uiText('Couldn’t bring it back.') + ' ' + errorWords(errorText(e)))
    } finally {
      wait(false)
    }
  }
  return {
    dismissed: (id: string) => {
      set({ notice: undefined })
      note({ id })
    },
    view:
      gone &&
      createPortal(
        <div className="toast task-undo" role="status">
          {uiText('Dismissed')}
          <button type="button" disabled={busy} onClick={() => void restore()}>
            {uiText('Undo')}
          </button>
        </div>,
        document.body,
      ),
  }
}
