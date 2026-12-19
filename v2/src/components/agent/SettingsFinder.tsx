import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronRight, Search, X, type LucideIcon } from 'lucide-react'
import { configurationResults, gatewayResults, preferenceResults } from '../../settingsSearch'
import { matchWords, words } from '../../shared/agent'
import { isRemote } from '../../shared/availability'
import { openGateways } from '../../native'
import { useHQ, type SettingsRoute } from '../../store'
import { navigationIcons } from '../NavigationIcon'
import { configurationIcon } from '../SettingsIcons'
import { Button } from '../ui'
import { useSavedGateways } from '../Gateways'

export type Destination = { name: string; icon: LucideIcon; route: SettingsRoute }
type Result = { name: string; detail: string; icon: LucideIcon; open: () => void }

export function SettingsFinder({
  groups,
  bot,
  visit,
  children,
}: {
  groups: { name: string; items: Destination[] }[]
  bot: string
  visit: (route: SettingsRoute) => void
  children: ReactNode
}) {
  const directory = useSavedGateways()
  const prefs = useHQ((s) => s.prefs)
  const host = useHQ((s) => s.host)
  const status = useHQ((s) => s.status)
  const [text, change] = useState('')
  const [index, highlight] = useState(0)
  const field = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const id = useId()
  const term = text.trim()
  const gateway = host?.gatewayName || 'Local Hermes'
  const state = window.hq.utility
    ? 'Open in chat window'
    : status === 'online'
      ? 'Connected'
      : status === 'connecting'
        ? 'Connecting…'
        : 'Offline'
  const results = useMemo(() => {
    const results: Result[] = []
    if (!term) return results
    const query = words(term)
    function add(result: Result) {
      if (!results.some((item) => item.name === result.name && item.detail === result.detail))
        results.push(result)
    }
    const gatewayName = query.replace(/^(?:switch to |switch |open )/, '').replace(/ gateways?$/, '')
    if (gatewayName.length > 1) {
      for (const saved of directory.others) {
        if (!matchWords(saved.name, gatewayName)) continue
        add({
          name: 'Switch to ' + saved.name,
          detail: saved.base,
          icon: navigationIcons.gateway,
          open: () => void directory.open(saved),
        })
      }
    }
    for (const { name, entry, detail } of gatewayResults(term, host))
      add({ name, detail, icon: navigationIcons.gateway, open: () => openGateways(entry) })
    const scope = (name: string) => (name === 'This Mac' ? name : name + ' · ' + bot)
    for (const { name, items } of groups) {
      for (const item of items) {
        if (matchWords(item.name, query))
          add({
            ...item,
            detail: scope(name),
            open: () => visit(item.route),
          })
      }
    }
    for (const { tab, name, focus } of preferenceResults(term, prefs, host)) {
      if (results.some((item) => item.name === name)) continue
      const ownsTab = ({ route }: Destination) => route.page === 'preferences' && route.tab === tab
      const group = groups.find(({ items }) => items.some(ownsTab))
      const owner = group?.items.find(ownsTab)
      if (owner && group)
        add({
          name,
          icon: owner.icon,
          detail: name === owner.name ? scope(group.name) : owner.name,
          open: () => visit({ page: 'preferences', tab, focus }),
        })
    }
    for (const { name, section, route } of configurationResults(term, host)) {
      if (section === 'Chat' || results.some((item) => item.name === name)) continue
      add({ name, detail: section + ' · ' + bot, icon: configurationIcon(route), open: () => visit(route) })
    }
    const rank = (name: string) => (words(name) === query ? 0 : words(name).startsWith(query) ? 1 : 2)
    results.sort((a, b) => rank(a.name) - rank(b.name))
    if (term.length > 1 && !isRemote(host) && !term.startsWith('#'))
      add({
        name: 'Search Hermes settings',
        detail: bot + ' · “' + term + '”',
        icon: Search,
        open: () => visit({ page: 'settings', query: term }),
      })
    return results
  }, [term, prefs, host, bot, groups, directory, visit])
  const selected = Math.min(index, results.length - 1)
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [selected, term])
  function clear() {
    change('')
    highlight(0)
    field.current?.focus()
  }
  function choose(result: Result) {
    clear()
    result.open()
  }
  return (
    <>
      <div className="search-field settings-finder">
        <Search size={15} />
        <input
          ref={field}
          type="search"
          role="combobox"
          placeholder="Search settings"
          aria-label="Search settings"
          aria-autocomplete="list"
          aria-expanded={!!term}
          aria-controls={term ? id : undefined}
          aria-activedescendant={selected >= 0 ? id + '-' + selected : undefined}
          value={text}
          onChange={(event) => {
            change(event.target.value)
            highlight(0)
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Escape' && text) {
              event.preventDefault()
              clear()
            }
            if (!results.length) return
            if (event.key === 'Enter') {
              event.preventDefault()
              choose(results[selected])
            }
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              highlight((selected + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length)
            }
          }}
        />
        {text && <Button icon={X} label="Clear settings search" size={14} plain onClick={clear} />}
      </div>
      {term ? (
        <div ref={list} className="settings-results" role="listbox" aria-label="Settings results" id={id}>
          {results.map(({ name, detail, icon: Icon }, i) => (
            <button
              role="option"
              key={name + detail}
              id={id + '-' + i}
              aria-selected={i === selected}
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(results[i])}
            >
              <Icon className={Icon === Search || Icon === navigationIcons.gateway ? undefined : 'setting-mark'} size={20} />
              <span>
                {name}
                <small>{detail}</small>
              </span>
            </button>
          ))}
          {!results.length && (
            <p className="hint" role="status">
              No matching settings. Try a page or control name.
            </p>
          )}
        </div>
      ) : (
        <>
          <button
            className="settings-gateway"
            title={'Manage gateways · ' + gateway}
            onClick={() => openGateways()}
          >
            <navigationIcons.gateway size={23} />
            <span>
              <span className="ellipsis">
                <span className="sr-only">Gateways · </span>
                {gateway}
              </span>
              <small data-status={window.hq.utility ? undefined : status}>{state}</small>
            </span>
            <ChevronRight size={15} />
          </button>
          {children}
        </>
      )}
    </>
  )
}
