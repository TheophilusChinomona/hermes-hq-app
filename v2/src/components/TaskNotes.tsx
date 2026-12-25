import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { uiText } from '../shared/localization'
import { linkPaths, readable } from '../shared/readable'
import { toast } from '../store'
import { MarkdownBody } from './Message'

// A task's notes as a page: links open and formatting is drawn. A click on the words, or Tab, starts writing.
export function TaskNotes({
  value,
  change,
  open: openFile,
}: {
  value: string
  change: (notes: string) => void
  /** Opens a file the notes name, from the task's own chat. */
  open: (path: string) => void
}) {
  const [writing, write] = useState(false)
  const [open, unfold] = useState(false)
  const [long, measure] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  const page = useRef<HTMLDivElement>(null)
  const pressed = useRef(false)
  const shown = !writing && !!value.trim()
  const text = useMemo(() => (shown ? linkPaths(readable(value)) : ''), [shown, value])

  useLayoutEffect(() => {
    const element = page.current
    if (!element) return
    const read = () => {
      if (!open) measure(element.scrollHeight > element.clientHeight + 1)
    }
    read()
    const observer = new ResizeObserver(read)
    observer.observe(element)
    return () => observer.disconnect()
  }, [text, open])

  // Leaving with a click must not move the button under the pointer before the click lands.
  useEffect(() => {
    if (!writing) return
    const down = () => {
      pressed.current = true
    }
    const up = () => {
      pressed.current = false
      setTimeout(() => {
        if (document.activeElement !== box.current) write(false)
      })
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', up, true)
    return () => {
      pressed.current = false
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', up, true)
    }
  }, [writing])

  // The page sits in the task's form. A button in it, like Copy on a code block, must not save the task.
  function follow(event: MouseEvent<HTMLElement>) {
    const target = event.target as Element
    if (target.closest('button')) return event.preventDefault()
    const path = target.closest('a[href]')?.getAttribute('href') || ''
    if (!/^(?:file:\/\/|sandbox:)?~?\//.test(path)) return
    event.preventDefault()
    event.stopPropagation()
    try {
      openFile(decodeURIComponent(path.replace(/^(?:file:\/\/|sandbox:)/, '')))
    } catch {
      toast(uiText('Invalid file path'))
    }
  }
  function start(event: MouseEvent<HTMLElement>) {
    if ((event.target as Element).closest('a,button,dialog') || !window.getSelection()?.isCollapsed) return
    box.current?.focus()
  }
  return (
    <div className="task-notes task-note">
      {/* The box stays reachable by Tab while the page covers it. */}
      <label className={shown ? 'sr-only' : undefined}>
        {uiText('Notes')}
        <textarea
          ref={box}
          className="field"
          maxLength={4000}
          value={value}
          onFocus={() => write(true)}
          onBlur={() => {
            if (!pressed.current) write(false)
          }}
          onChange={(event) => change(event.target.value)}
        />
      </label>
      {shown && (
        <>
          <div className="task-note-head">
            <span aria-hidden="true">{uiText('Notes')}</span>
            {(long || open) && (
              <button
                type="button"
                aria-expanded={open}
                aria-label={open ? uiText('Show Less of the Notes') : uiText('Show All the Notes')}
                onClick={() => unfold(!open)}
              >
                {open ? uiText('Less') : uiText('More')}{' '}
                {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              </button>
            )}
          </div>
          <div
            ref={page}
            className={'markdown task-note-page' + (open ? ' open' : long ? ' folded' : '')}
            title={uiText('Click to edit')}
            onClickCapture={follow}
            onClick={start}
          >
            <MarkdownBody text={text} />
          </div>
        </>
      )}
    </div>
  )
}
