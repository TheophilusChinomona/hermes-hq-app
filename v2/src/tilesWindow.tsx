import { language, uiText } from './shared/localization'
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import './tokens.css'
import './base.css'
import './components/tileWindow.css'
import { NativeTile } from './components/NativeTile'
import type { ReportPage } from './shared/tileWindow'

function WindowPage({ page }: { page: ReportPage | null }) {
  const [report, expand] = useState(false)
  if (!page) return null
  if (page.widget) {
    const [item] = page.items
    return (
      <main className="tile-widget">
        {item.data && <NativeTile data={item.data} />}
      </main>
    )
  }
  return (
    <main className="tile-window" data-expanded={report}>
      <header className="tile-window-header">
        <h1>{page.name}</h1>
        <button className="secondary" aria-pressed={report} onClick={() => expand(!report)}>
          Report view
        </button>
      </header>
      {!page.items.length && <p>Show previews for dashboard files on this page to see them here.</p>}
      <div className="tile-window-grid">
        {page.items.map(({ title, owner, data, html, error }, index) => (
          <article key={index}>
            <header>
              <h2>{title}</h2>
              <small>
                {owner}
                {error ? ' · Refresh failed' : ''}
              </small>
            </header>
            {data ? (
              <NativeTile data={data} full={report} />
            ) : html ? (
              <iframe sandbox="" title={title} referrerPolicy="no-referrer" srcDoc={html} />
            ) : (
              <p>{error ? uiText("Preview unavailable") : uiText("Loading…")}</p>
            )}
          </article>
        ))}
      </div>
    </main>
  )
}
document.documentElement.lang = language
const root = createRoot(document.getElementById('root')!)
const feed = (window as unknown as { tileFeed: (show: (p: ReportPage | null) => void) => void }).tileFeed
let painted: string[] = []
feed((page) => {
  if (!page) {
    document.title = uiText('Tiles')
    flushSync(() => root.render(<WindowPage page={null} />))
    return
  }
  document.documentElement.dataset.theme = page.dark ? 'dark' : 'light'
  document.documentElement.dataset.contrast = page.contrast ? 'high' : 'standard'
  const style = document.documentElement.style
  for (const name of painted) style.removeProperty(name)
  painted = Object.keys(page.tokens ?? {})
  for (const name of painted) style.setProperty(name, page.tokens![name])
  document.title = page.name + ' · ' + uiText('Tiles')
  root.render(<WindowPage page={page} />)
})
