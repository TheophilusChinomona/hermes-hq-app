import { uiText } from '../shared/localization'
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, MessageCircle, Pin, RefreshCw, Search, SquarePen, X } from 'lucide-react'
import { searchText } from '../shared/searchText'
import type { LinkedView } from '../shared/linkedBots'
import { Button, Feedback, highlightMatch, Row, Section } from './ui'

type DirectoryProps = {
  name: string
  source: string
  face: ReactNode
  view?: LinkedView
  busy: boolean
  error: string
  back?: () => void
  reload: (more?: boolean, search?: boolean) => void
  select: (session?: string) => void
  create: () => void
}

// The ordinary Sessions panel reads the active gateway and its local threads.
// Reuse its controls with only the rows offered by this private linked client.
export function LinkedDirectory({
  name,
  source,
  face,
  view,
  busy,
  error,
  back,
  reload,
  select,
  create,
}: DirectoryProps) {
  const [query, type] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLFieldSetElement>(null)
  const searched = useRef('')
  const q = searchText(query.trim())
  const ready = !!view && !view.disconnected
  const more = !!view?.more
  const loaded = !!view?.sessions
  const load = useEffectEvent(reload)
  useLayoutEffect(() => {
    if (matchMedia('(pointer: fine)').matches) input.current?.focus()
  }, [])
  useEffect(() => {
    if (!ready || busy || error) return
    if (!loaded) return load()
    // Search older pages too. The query stays in this window and never goes
    // to a gateway-wide message index or a different linked account.
    if (!q) searched.current = ''
    if (!q || !more || searched.current === q) return
    const timer = setTimeout(() => {
      searched.current = q
      load(true, true)
    }, 180)
    return () => clearTimeout(timer)
  }, [ready, loaded, busy, error, q, more])
  const main = searchText('Main chat Bot Chat ' + name).includes(q)
  const matches = (view?.sessions ?? []).filter(
    (row) => !q || searchText(row.title).includes(q) || searchText(row.id).includes(q),
  )
  const placeholder = 'Search chats with ' + name
  return (
    <>
      <header>
        {back && <Button plain label={uiText("Back to chat")} icon={ArrowLeft} onClick={back} />}
        {face}
        <div className="chat-labels">
          <h2 className="ellipsis">Chats with {name}</h2>
          <small className="ellipsis" title={source}>
            {source}
          </small>
        </div>
        {view?.writable && (
          <Button label={uiText("New chat")} icon={SquarePen} plain disabled={busy} onClick={create} />
        )}
      </header>
      <div className="info-scroll library other-sessions linked-sessions">
        <div className="library-search">
          <label className="search-field">
            <Search size={16} />
            <input
              ref={input}
              type="search"
              data-focus={matchMedia('(pointer: fine)').matches || undefined}
              aria-label={placeholder}
              placeholder={placeholder}
              maxLength={200}
              value={query}
              onChange={(e) => type(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || busy) return
                const first = list.current?.querySelector<HTMLButtonElement>('button')
                if (e.key === 'ArrowDown') {
                  e.preventDefault()
                  first?.focus()
                } else if (e.key === 'Enter') {
                  e.preventDefault()
                  first?.click()
                }
              }}
            />
            {query && (
              <Button
                label={uiText("Clear search")}
                icon={X}
                plain
                size={15}
                onClick={() => {
                  type('')
                  input.current?.focus()
                }}
              />
            )}
          </label>
          <Button
            label={uiText("Refresh sessions")}
            icon={RefreshCw}
            size={16}
            plain
            disabled={busy || !ready}
            onClick={() => reload()}
          />
        </div>
        {view?.blocked && !view.approval && (
          <p className="linked-status" role="status">
            {view.blocked}
          </p>
        )}
        {ready && (main || matches.length > 0) && (
          <fieldset
            ref={list}
            disabled={busy}
            aria-label={'Chats with ' + name}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
              e.preventDefault()
              const buttons = Array.from(e.currentTarget.querySelectorAll('button'))
              const next = buttons.indexOf(e.target as HTMLButtonElement) + (e.key === 'ArrowDown' ? 1 : -1)
              if (next < 0) input.current?.focus()
              else buttons[next]?.focus()
            }}
          >
            <Section>
              {main && (
                <Row icon={MessageCircle} current={!!back && !view.session} action={() => select()}>
                  {highlightMatch('Main chat', query.trim())}
                </Row>
              )}
              {matches.map((row) => {
                const detail = [
                  row.pinned && 'Pinned',
                  row.running && 'Running',
                  row.updated && new Date(row.updated).toLocaleDateString(),
                ]
                  .filter(Boolean)
                  .join(' · ')
                return (
                  <Row
                    key={row.id}
                    icon={row.pinned ? Pin : MessageCircle}
                    label={row.title}
                    current={view.session?.id === row.id}
                    detail={detail}
                    action={() => select(row.id)}
                  >
                    {highlightMatch(row.title, query.trim())}
                  </Row>
                )
              })}
            </Section>
          </fieldset>
        )}
        <Feedback loading={busy || (!view && !error)} error={error} reload={() => reload()} />
        {view?.disconnected && (
          <button className="secondary" onClick={() => reload()}>
            {uiText("Reconnect")}
          </button>
        )}
        {!error && !busy && ready && loaded && !more && !matches.length && (!q || !main) && (
          <div className="library-empty" role="status">
            {q ? uiText("No matching chats") : 'No other chats yet'}
          </div>
        )}
        {more && ready && (
          <button className="earlier" disabled={busy} onClick={() => reload(true, !!q)}>
            {uiText("Load more chats")}
          </button>
        )}
      </div>
    </>
  )
}
