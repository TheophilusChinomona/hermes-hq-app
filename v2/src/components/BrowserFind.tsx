import { uiText } from '../shared/localization'
import { useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react'
import { browserCommand, type BrowserTab } from '../browser'
import type { BrowserMatch, BrowserShortcut } from '../shared/browser'
import { get, toast } from '../store'
import { Button } from './ui'

// Searches belong to one visible page. Only a short-lived ticket and match
// counts come back from Chromium. Queries never enter saved browser state.
export function BrowserFind({ tab }: { tab: BrowserTab }) {
  const [query, setQuery] = useState<string>()
  const [match, setMatch] = useState<BrowserMatch>()
  const ticket = useRef<string | undefined>(undefined)
  const input = useRef<HTMLInputElement>(null)
  const shown = query !== undefined

  function clear() {
    if (!ticket.current) return
    void browserCommand({ action: 'stopFind', id: tab.id, ticket: ticket.current }).catch(() => {})
    ticket.current = undefined
  }

  function close() {
    clear()
    setMatch(undefined)
    setQuery(undefined)
    document.getElementById('browser-address')?.focus({ preventScroll: true })
  }

  function run(text: string, step?: 'next' | 'previous') {
    if (!text || tab.document === undefined) {
      clear()
      setMatch(undefined)
      return
    }
    if (!step) setMatch(undefined)
    ticket.current = crypto.randomUUID()
    void browserCommand({
      action: 'find',
      id: tab.id,
      document: tab.document,
      ticket: ticket.current,
      query: text,
      step,
    }).catch(toast)
  }

  useLayoutEffect(() => {
    function receive(event: Event) {
      const result = (event as CustomEvent<BrowserMatch>).detail
      if (ticket.current === result.ticket) setMatch(result)
    }
    window.addEventListener('hq.browser.match', receive)
    return () => {
      clear()
      window.removeEventListener('hq.browser.match', receive)
    }
  }, [tab.id])

  useLayoutEffect(() => {
    if (shown) input.current?.select()
  }, [shown])

  useLayoutEffect(() => {
    // A same-address reload can keep the find bar. A different URL or tab
    // replaces the component, ending the previous page's search.
    if (shown) run(query)
  }, [tab.document])

  useLayoutEffect(() => {
    function handle(event: Event) {
      const state = get()
      if (
        !state.browserOpen ||
        state.workspace ||
        state.modal ||
        state.sidebarOpen ||
        state.gatewayOpen ||
        document.querySelector('dialog[open],:popover-open')
      )
        return
      const name = (event as CustomEvent<BrowserShortcut>).detail
      if (name === 'refresh') {
        if (!tab.loading) void browserCommand({ action: 'reload', id: tab.id }).catch(toast)
      } else if (name === 'find' || !query) {
        if (!shown) setQuery('')
        else input.current?.select()
      } else run(query, name)
    }
    window.addEventListener('hq.browser.command', handle)
    return () => window.removeEventListener('hq.browser.command', handle)
  })

  if (!shown) return null
  return (
    <div
      className="browser-find"
      role="search"
      aria-label={uiText("Find in page")}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          close()
        }
      }}
    >
      <label className="search-field">
        <Search size={15} />
        <input
          ref={input}
          aria-label={uiText("Find in page")}
          placeholder={uiText("Find in page")}
          spellCheck={false}
          autoComplete="off"
          maxLength={1024}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            run(event.target.value)
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
            event.preventDefault()
            run(query, event.shiftKey ? 'previous' : 'next')
          }}
        />
        <small role="status">{match ? (match.count ? match.ordinal + ' / ' + match.count : '0') : ''}</small>
      </label>
      <Button
        plain
        label={uiText("Previous match")}
        icon={ChevronUp}
        disabled={!query}
        onClick={() => run(query, 'previous')}
      />
      <Button
        plain
        label={uiText("Next match")}
        icon={ChevronDown}
        disabled={!query}
        onClick={() => run(query, 'next')}
      />
      <Button plain data-close-find label={uiText("Close page search")} icon={X} onClick={close} />
    </div>
  )
}
