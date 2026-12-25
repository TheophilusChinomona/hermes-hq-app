import { uiText } from '../shared/localization'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Maximize2, Minimize2, Play, Square } from 'lucide-react'
import type { PageSendResult } from '../shared/pageAsk'
import { inlinePageURL } from '../shared/inlinePage'
import { linkTarget } from '../shared/linkTarget'
import { openWebLink } from '../store'

export function RunPageButton({
  active,
  name,
  controls,
  onClick,
}: {
  active: boolean
  name: string
  controls?: string
  onClick: () => void
}) {
  return (
    <button
      className="secondary inline-page-run"
      aria-description={active ? name : name + ' · Runs offline'}
      aria-expanded={active}
      aria-controls={active ? controls : undefined}
      onClick={onClick}
    >
      {active ? <Square size={14} /> : <Play size={14} />}
      {active ? uiText("Stop") : 'Run in chat'}
    </button>
  )
}

export function FencedPage({ html, source }: { html: string; source: ReactNode }) {
  const [approved, run] = useState<string>()
  const active = approved === html
  if (approved && !active) run(undefined)
  return (
    <div className="inline-attachment">
      {source}
      <RunPageButton active={active} name="HTML reply" onClick={() => run(active ? undefined : html)} />
      {active && <InlinePage name="HTML reply" source={html} />}
    </div>
  )
}

// Keep one frame in one place in the tree. Opening its containing dialog in
// the top layer resizes the viewport without restarting the page or the game.
export function InlinePage({ source, name, previewFallback, talk, dismissParentOnEscape = false }: {
  source: string
  name: string
  previewFallback?: ReactNode
  /** Gives the page hermes.send. Every prompt comes here to be checked and confirmed. */
  talk?: (prompt: unknown) => Promise<PageSendResult>
  dismissParentOnEscape?: boolean
}) {
  const preview = previewFallback !== undefined
  const dialog = useRef<HTMLDialogElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const sent = useRef<HTMLIFrameElement | null>(null)
  const [expanded, expand] = useState(false)
  const [ended, end] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const timer = useRef<number>(undefined)
  const talking = useRef(talk)
  const [links] = useState(() => crypto.randomUUID())
  useLayoutEffect(() => { talking.current = talk })
  useLayoutEffect(() => {
    // Starting a game can grow the reply below the visible chat. Reveal the
    // footer once, without following a delayed read after focus has moved.
    const reply = dialog.current?.closest('.inline-attachment')
    if (reply?.querySelector('.inline-page-run') === document.activeElement)
      toggle.current?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
    const receive = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow) return
      if (event.data === 'hq-collapse-page') {
        if (dialog.current?.open) dialog.current.close()
        else if (dismissParentOnEscape && document.activeElement === frame.current)
          dialog.current?.closest<HTMLDialogElement>('dialog[open]')?.requestClose()
      }
      if (event.data === 'hq-page-running') window.clearTimeout(timer.current)
      if (preview && event.data === 'hq-page-empty') end(true)
      const { hqSend: id, prompt, hqOpen, links: proof } = (typeof event.data === 'object' && event.data) || {}
      // Only a click the reader made carries the proof. A script in the page cannot open an address.
      if (!preview && proof === links && typeof hqOpen === 'string' && linkTarget(hqOpen)?.kind === 'web') openWebLink(hqOpen)
      if (talking.current && Number.isSafeInteger(id)) {
        const page = frame.current.contentWindow
        void talking.current(prompt).then((result) => page?.postMessage({ hqSent: id, result }, '*'))
      }
    }
    window.addEventListener('message', receive)
    return () => {
      window.clearTimeout(timer.current)
      window.removeEventListener('message', receive)
    }
  }, [preview, links, dismissParentOnEscape])
  const runner = (
    <iframe
      ref={frame}
      title={preview ? name : 'Interactive page · ' + name}
      tabIndex={preview ? -1 : undefined}
      allow={preview ? "autoplay 'none'" : undefined}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      src={inlinePageURL}
      onLoad={(event) => {
        // A sandbox without allow-same-origin has an opaque origin. Send
        // once to this specific frame, never after a subsequent load.
        if (sent.current === event.currentTarget) {
          // Replacing the parser can fire load again. A blocked navigation
          // also fires it, but leaves an empty document without our listener.
          window.clearTimeout(timer.current)
          timer.current = window.setTimeout(() => end(true), 1500)
          event.currentTarget.contentWindow?.postMessage('hq-page-check', '*')
          return
        }
        sent.current = event.currentTarget
        event.currentTarget.contentWindow?.postMessage(preview ? { tile: source } : talk ? { talks: source, links } : { page: source, links }, '*')
      }}
    />
  )
  if (preview) return ended ? <>{previewFallback}</> : runner
  return (
    <div className="inline-page-slot" data-keep-history="">
      <dialog
        ref={dialog}
        className="inline-page"
        role={expanded ? 'dialog' : 'group'}
        aria-label={name}
        onClose={() => {
          expand(false)
          toggle.current?.focus({ preventScroll: true })
        }}
      >
        {ended ? (
          <div className="inline-page-ended" role="status">
            This page can’t open another address in chat.
            <button className="secondary" onClick={() => end(false)}>
              {uiText("Restart")}
            </button>
          </div>
        ) : (
          runner
        )}
        <div className="inline-page-footer">
          <small>{uiText("Offline")}</small>
          <button
            ref={toggle}
            className="secondary"
            onClick={() => {
              if (dialog.current?.open) dialog.current.close()
              else {
                dialog.current?.showModal()
                expand(true)
              }
            }}
          >
            {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            {expanded ? uiText("Collapse") : uiText("Expand")}
          </button>
        </div>
      </dialog>
    </div>
  )
}
