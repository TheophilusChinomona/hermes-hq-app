import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Ellipsis, Maximize2, Minimize2, PanelRight, Plus } from 'lucide-react'
import { uiText } from '../../shared/localization'
import { errorWords } from '../../shared/errorWords'
import { errorText } from '../../shared/identity'
import type { ClawAction, ClawGroup, ClawPanel, ClawRow, ClawWidget } from '../../shared/clawTools'
import { anchor, Button, Menu, Spinner, type Action, type MenuPoint } from '../ui'
import './clawDashboard.css'

const smallest = 240,
  tallest = 640
/**
 * One live widget. Its document is sandboxed with its own origin and no
 * network, so it can only post messages here. HQ passes a request on to main,
 * which holds the view ticket and asks before anything is sent or run.
 */
function WidgetFrame({
  widget,
  profile,
  page,
  title,
}: {
  widget: ClawWidget
  profile: string
  page: string
  title: string
}) {
  const frame = useRef<HTMLIFrameElement>(null)
  // A refresh gives the dashboard a new page. The open frame stays as it is.
  const latest = useRef(page)
  const [open, show] = useState<{ frame: string; url: string }>()
  const [error, fail] = useState('')
  const [attempt, retry] = useState(0)
  const [height, size] = useState(260)
  useLayoutEffect(() => {
    latest.current = page
  })
  useEffect(() => {
    let closed = false
    let id: string | undefined
    const close = (frame: string) =>
      void window.hq.call('clawFrame', { profile, action: 'close', frame }).catch(() => {})
    show(undefined)
    fail('')
    async function start() {
      // The dashboard may refresh while this asks. Ask its new page once more.
      for (let n = 0; ; n++) {
        const asked = latest.current
        try {
          return await window.hq.call('clawFrame', {
            profile,
            action: 'open',
            page: asked,
            widget: widget.id,
          })
        } catch (e) {
          if (closed || n > 2 || asked === latest.current) throw e
        }
      }
    }
    void start().then(
      (result) => {
        if (closed) {
          if (result.frame) close(result.frame)
          return
        }
        id = result.frame
        if (result.frame && result.url) show({ frame: result.frame, url: result.url })
      },
      (e) => {
        if (!closed) fail(errorText(e))
      },
    )
    return () => {
      closed = true
      if (id) close(id)
    }
  }, [widget.id, profile, attempt])
  useEffect(() => {
    if (!open) return
    let port: MessagePort | undefined
    // The widget never sees the gateway's ticket. This only marks its own channel.
    const channel = crypto.randomUUID()
    const receive = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow) return
      const data = event.data
      if (data?.type === 'openclaw:widget-size' && Number.isFinite(data.height)) {
        size(Math.min(tallest, Math.max(smallest, data.height)))
        return
      }
      if (data?.type !== 'openclaw:widget-bridge-port-offer' || !event.ports[0]) return
      // A widget that reloads itself offers a new port. Only the latest one is connected.
      port?.close()
      const offered = event.ports[0]
      port = offered
      offered.onmessage = async ({ data: ask }) => {
        if (ask?.type !== 'openclaw:widget-bridge-request' || (ask.ticket && ask.ticket !== channel)) return
        const answer = await window.hq
          .call('clawFrame', {
            profile,
            action: 'ask',
            frame: open.frame,
            method: String(ask.method),
            params: ask.params,
          })
          .catch(() => undefined)
        offered.postMessage({
          type: 'openclaw:widget-bridge-response',
          id: ask.id,
          ...(answer?.ok
            ? { ok: true, result: answer.result }
            : {
                ok: false,
                error: 'Request unavailable or declined. Refresh the dashboard and try again.',
              }),
        })
      }
      offered.start()
      offered.postMessage({ type: 'openclaw:widget-host-init', ticket: channel })
    }
    window.addEventListener('message', receive)
    return () => {
      window.removeEventListener('message', receive)
      port?.close()
    }
  }, [open, profile])
  if (error)
    return (
      <div className="claw-widget-note" role="alert">
        <strong>{uiText('Interactive widget unavailable')}</strong>
        <span>{errorWords(error)}</span>
        <button type="button" className="secondary" onClick={() => retry(attempt + 1)}>
          {uiText('Try again')}
        </button>
      </div>
    )
  if (!open)
    return (
      <div className="claw-widget-note">
        <Spinner />
      </div>
    )
  return (
    <iframe
      ref={frame}
      className="claw-widget-frame"
      style={{ height }}
      title={title}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      src={open.url}
    />
  )
}
function More({ label, items, note }: { label: string; items: Action[]; note?: string }) {
  const [at, show] = useState<MenuPoint>()
  if (!items.length) return null
  return (
    <>
      <Button
        plain
        icon={Ellipsis}
        label={label}
        title={note || label}
        aria-haspopup="menu"
        aria-expanded={!!at}
        onClick={(e) => show(at ? undefined : anchor(e, false, true))}
      />
      {at && <Menu at={at} close={() => show(undefined)} items={items} />}
    </>
  )
}
type Props = {
  panel: ClawPanel
  profile: string
  // A form or review has taken the page. Keep the widgets running behind it.
  hidden: boolean
  begin: (action: ClawAction) => void
  row: (row: ClawRow, i: number) => ReactNode
}
export function ClawDashboard({ panel, profile, hidden, begin, row }: Props) {
  const board = panel.dashboard!
  const dialog = useRef<HTMLDialogElement>(null)
  const [chosen, choose] = useState(board.tab)
  const [folded, fold] = useState<string[]>([])
  const [focus, expand] = useState(false)
  const [panelOpen, beside] = useState(false)
  const [side, pick] = useState<'chat' | 'progress'>('progress')
  const [tabMenu, showTabMenu] = useState<{ at: MenuPoint; id: string }>()
  const tab = board.tabs.some((t) => t.id === chosen) ? chosen : board.tab
  const current = board.tabs.find((t) => t.id === tab)
  const cards = panel.groups.filter((g): g is ClawGroup & { widget: ClawWidget } => g.widget?.tab === tab)
  const all = panel.groups.filter((g) => g.widget)
  useEffect(
    () =>
      window.hq.clawLiveListen((packet) => {
        if (packet.page === panel.id && packet.data.kind === 'tab') choose(packet.data.tab)
      }),
    [panel.id],
  )
  // Forms open in the page below, so leave focus view before one starts.
  const start = (action: ClawAction) => {
    if (dialog.current?.open) dialog.current.close()
    begin(action)
  }
  const entry = (a: ClawAction): Action => ({
    label: uiText(a.label),
    danger: a.danger,
    action: () => start(a),
  })
  const ownProgress = board.progress && !all.some((g) => g.widget?.progress)
  const count = uiText(cards.length === 1 ? '%@ widget' : '%@ widgets').replace('%@', String(cards.length))
  return (
    <div className="claw-dashboard" hidden={hidden}>
      <dialog
        ref={dialog}
        className="claw-dashboard-stage"
        role={focus ? 'dialog' : 'group'}
        aria-label={panel.title}
        // Settings is a dialog around this one. Escape leaves only focus view.
        onCancel={(e) => e.stopPropagation()}
        onClose={() => expand(false)}
      >
        <header className="claw-dashboard-top">
          <span className="claw-dashboard-name">
            <strong>{panel.title}</strong>
            {(board.author || board.updated) && (
              <small className="muted">
                {[
                  board.author && uiText('By %@').replace('%@', () => board.author),
                  board.updated && uiText('Updated %@').replace('%@', () => board.updated),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
            )}
          </span>
          {board.running && (
            <span className="claw-chip" data-tone="good">
              {uiText('Live')}
            </span>
          )}
          <Button
            plain
            icon={focus ? Minimize2 : Maximize2}
            label={focus ? uiText('Close focus view') : uiText('Open dashboard in focus view')}
            onClick={() => {
              if (dialog.current?.open) dialog.current.close()
              else {
                dialog.current?.showModal()
                expand(true)
              }
            }}
          />
          <Button
            plain
            icon={PanelRight}
            label={uiText('Side panel')}
            aria-pressed={panelOpen && !focus}
            disabled={focus}
            onClick={() => beside(!panelOpen)}
          />
          <More
            label={uiText('Dashboard actions')}
            items={[
              ...(current?.add ? [entry(current.add)] : []),
              ...(board.newTab ? [entry(board.newTab)] : []),
              ...(board.open ? [entry(board.open)] : []),
            ]}
          />
        </header>
        {(board.tabs.length > 1 || board.newTab) && (
          <div className="agent-pills claw-dashboard-tabs" role="group" aria-label={uiText('Dashboard tabs')}>
            {board.tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                aria-pressed={t.id === tab}
                onClick={() => choose(t.id)}
                onContextMenu={(e) => {
                  if (!t.menu.length) return
                  e.preventDefault()
                  showTabMenu({ id: t.id, at: { x: e.clientX, y: e.clientY } })
                }}
              >
                {t.title}
              </button>
            ))}
            {board.newTab && (
              <Button plain icon={Plus} label={uiText('New tab')} onClick={() => start(board.newTab!)} />
            )}
            {!!current?.menu.length && <More label={uiText('Tab actions')} items={current.menu.map(entry)} />}
            <small className="muted">{count}</small>
            {tabMenu && (
              <Menu
                at={tabMenu.at}
                close={() => showTabMenu(undefined)}
                items={(board.tabs.find((t) => t.id === tabMenu.id)?.menu ?? []).map(entry)}
              />
            )}
          </div>
        )}
        <div className="claw-dashboard-body">
          <div className="claw-dashboard-main">
            {!cards.length && (
              <div className="claw-widget-note">
                <span>{all.length ? uiText('No widgets on this tab') : uiText('No widgets yet')}</span>
                {current?.add && (
                  <button type="button" className="secondary" onClick={() => start(current.add!)}>
                    {uiText('Add widget')}
                  </button>
                )}
              </div>
            )}
            <div className="claw-dashboard-grid">
              {cards.map(({ title, widget }) => {
                const shut = folded.includes(widget.key)
                const toggle = () =>
                  fold(shut ? folded.filter((key) => key !== widget.key) : [...folded, widget.key])
                return (
                  <section
                    key={widget.id}
                    className="claw-widget"
                    aria-label={title}
                    style={{ '--span': widget.width } as React.CSSProperties}
                  >
                    <header>
                      <h3>{title}</h3>
                      {widget.state && (
                        <span className="claw-chip" data-tone={widget.state === 'Waiting' ? 'wait' : 'bad'}>
                          {uiText(widget.state)}
                        </span>
                      )}
                      <More
                        label={uiText('Actions for') + ' ' + title}
                        note={widget.detail}
                        items={[
                          ...(widget.state
                            ? []
                            : [{ label: uiText(shut ? 'Show widget' : 'Hide widget'), action: toggle }]),
                          ...widget.menu.map(entry),
                        ]}
                      />
                    </header>
                    {shut ? (
                      <div className="claw-widget-note">
                        <button type="button" className="secondary" onClick={toggle}>
                          {uiText('Show widget')}
                        </button>
                      </div>
                    ) : widget.live ? (
                      <WidgetFrame widget={widget} profile={profile} page={panel.id} title={title} />
                    ) : (
                      widget.body.map(row)
                    )}
                  </section>
                )
              })}
            </div>
            {ownProgress && !focus && !panelOpen && (
              <section className="claw-widget" aria-label={uiText('Session progress')}>
                {board.progress!.map(row)}
              </section>
            )}
          </div>
          {panelOpen && !focus && (
            <aside className="claw-dashboard-side" aria-label={uiText('Side panel')}>
              <div className="agent-pills" role="group" aria-label={uiText('Side panel')}>
                {(['chat', 'progress'] as const).map((key) => (
                  <button key={key} type="button" aria-pressed={side === key} onClick={() => pick(key)}>
                    {uiText(key === 'chat' ? 'Chat' : 'Progress')}
                  </button>
                ))}
              </div>
              {side === 'chat' ? (
                <div className="claw-widget-note">
                  {board.running && <span>{board.bot + ' ' + uiText('is working')}</span>}
                  <span>{uiText('Talk to this Bot about the dashboard in the task’s chat.')}</span>
                  {board.open && (
                    <button type="button" className="primary" onClick={() => start(board.open!)}>
                      {uiText(board.open.label)}
                    </button>
                  )}
                </div>
              ) : board.progress ? (
                board.progress.map(row)
              ) : (
                <div className="claw-widget-note">{uiText('This gateway does not keep progress cards.')}</div>
              )}
            </aside>
          )}
        </div>
      </dialog>
    </div>
  )
}
