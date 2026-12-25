import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Download, RefreshCw } from 'lucide-react'
import { errorText } from '../shared/identity'
import { uiText } from '../shared/localization'
import { pageFile, pageTime } from '../shared/taskPageHtml'
import { webLink } from '../shared/tiles'
import { openWebLink, toast } from '../store'
import { staticPage } from './TilePreview'
import { Spinner } from './ui'

// Read the add-on's page as inert data: note its web links, write its times, then keep only
// styles and static markup. Nothing in it can run, load anything or reach the app.
function draw(source: string) {
  const template = document.createElement('template')
  template.innerHTML = source
  const page = template.content
  const links: string[] = []
  page.querySelectorAll('.ask').forEach((node) => node.remove())
  page.querySelectorAll('[data-task-link]').forEach((node) => node.removeAttribute('data-task-link'))
  for (const time of page.querySelectorAll('time[datetime]')) {
    const words = pageTime(time.getAttribute('datetime') || '')
    if (words) time.textContent = (time.getAttribute('data-lead') || '') + words
  }
  for (const link of page.querySelectorAll('a[href]')) {
    const url = webLink(link.getAttribute('href') || '')
    if (!url) continue
    link.setAttribute('data-task-link', String(links.length))
    link.setAttribute('role', 'link')
    links.push(url.href)
  }
  return {
    links,
    text:
      staticPage(template.innerHTML).text.replace('<!doctype html>', '<!doctype html><html data-app="1">') +
      '<style>body{padding:0 2px 12px!important;max-width:none!important;height:auto!important;min-height:0!important}' +
      '[data-task-link]{cursor:pointer}[data-task-link]:focus-visible{outline:2px solid var(--accent);outline-offset:2px}</style>',
  }
}

// The app's colours, under the names every HQ page kit uses.
const colours = [
  ['--foreground', '--text'],
  ['--muted-foreground', '--muted'],
  ['--accent', '--blue'],
  ['--border', '--line'],
  ['--card', '--surface'],
  ['--hq-radius', '--radius-group'],
] as const
function paint(page: HTMLElement, host: Element) {
  const style = getComputedStyle(host)
  for (const [name, token] of colours) page.style.setProperty(name, style.getPropertyValue(token))
  page.style.colorScheme = getComputedStyle(document.documentElement).colorScheme
  page.style.fontSize = getComputedStyle(document.body).fontSize
}

export function TaskPageView({
  title,
  html,
  update,
  children,
  goal,
}: {
  title: string
  /** The page is a goal's. */
  goal?: boolean
  html: string
  /** Asks the task's Bot to bring the page up to date, in the task's own chat. */
  update?: () => Promise<void>
  /** Other actions for this result, on the same line. */
  children?: ReactNode
}) {
  const page = useMemo(() => draw(html), [html])
  const frame = useRef<HTMLIFrameElement>(null)
  const release = useRef<() => void>(undefined)
  const [height, size] = useState(320)
  const [asking, ask] = useState(false)
  useEffect(() => () => release.current?.(), [])

  function ready() {
    release.current?.()
    const element = frame.current
    const content = element?.contentDocument
    if (!element || !content?.body) return
    const theme = () => paint(content.documentElement, element)
    const fit = () => size(Math.ceil(content.body.getBoundingClientRect().height) + 2)
    const follow = (event: Event) => {
      const key = event as KeyboardEvent
      if (event.type === 'keydown' && key.key !== 'Enter') return
      const link = (event.target as Element | null)?.closest?.('[data-task-link]')
      const url = link && page.links[Number(link.getAttribute('data-task-link'))]
      if (!url) return
      event.preventDefault()
      openWebLink(url)
    }
    content.querySelectorAll('[data-task-link]').forEach((link) => link.setAttribute('tabindex', '0'))
    content.addEventListener('click', follow)
    content.addEventListener('keydown', follow)
    theme()
    fit()
    const resized = new ResizeObserver(fit)
    resized.observe(content.body)
    const themed = new MutationObserver(theme)
    themed.observe(document.documentElement, { attributes: true })
    release.current = () => {
      resized.disconnect()
      themed.disconnect()
    }
  }

  return (
    <>
      <div className="task-inline">
        {update && (
          <button
            type="button"
            className="secondary"
            disabled={asking}
            onClick={() => {
              ask(true)
              update()
                .then(
                  () => toast(uiText('Asked for an update')),
                  (e) => toast(errorText(e)),
                )
                .finally(() => ask(false))
            }}
          >
            {asking ? <Spinner size={14} /> : <RefreshCw size={14} />} {uiText('Ask for an Update')}
          </button>
        )}
        <button
          type="button"
          className="secondary"
          onClick={() =>
            void window.hq
              .call('export', { name: pageFile(title, goal ? 'Goal Page' : undefined), content: html })
              .catch(toast)
          }
        >
          <Download size={14} /> {goal ? uiText('Save Goal Page…') : uiText('Save Task Page…')}
        </button>
        {children}
      </div>
      <iframe
        ref={frame}
        className="task-page-frame"
        title={goal ? uiText('Goal Page') : uiText('Task Page')}
        srcDoc={page.text}
        sandbox="allow-same-origin"
        referrerPolicy="no-referrer"
        style={{ height }}
        onLoad={ready}
      />
    </>
  )
}
