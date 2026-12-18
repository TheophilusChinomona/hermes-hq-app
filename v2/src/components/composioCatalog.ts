import { useEffect, useState } from 'react'
import type { Toolkit } from '../../electron/composioApi'
import names from '../shared/composioDirectory.json'
import { errorText } from '../shared/identity'
import { searchText } from '../shared/searchText'

const featured = new Map([
  ['gmail', 'Search mail and draft replies'],
  ['googlecalendar', 'Plan meetings and check availability'],
  ['github', 'Review issues and pull requests'],
  ['slack', 'Find messages and follow channels'],
  ['notion', 'Search pages and organize notes'],
  ['googledrive', 'Find files and shared folders'],
  ['linear', 'Track issues and projects'],
  ['dropbox', 'Browse and share files'],
])
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
const compare = (a: Toolkit, b: Toolkit) => byName.compare(a.name, b.name) || a.slug.localeCompare(b.slug)
const index: Record<string, string> = names
const directory = [...featured.keys(), ...Object.keys(index).filter((slug) => !featured.has(slug))].map(
  (slug): Toolkit => ({
    slug,
    name: index[slug],
    description: featured.get(slug) || '',
    noAuth: false,
    custom: false,
    status: '',
  }),
)

export function suggestions(query: string, popular: boolean) {
  if (popular) return directory.slice(0, featured.size)
  const text = searchText(query.trim())
  if (!text) return directory
  return directory.filter((app) =>
    [app.name, app.slug, app.description].some((s) => searchText(s).includes(text)),
  )
}

export function filterApps(apps: Toolkit[], scope: string, letter: string, order: string) {
  const results = apps.filter((app) => {
    const first = searchText(app.name)[0]?.toUpperCase()
    if (letter && letter !== (/^[A-Z]$/.test(first) ? first : '#')) return false
    const linked = ['ACTIVE', 'EXPIRED', 'INACTIVE'].includes(app.status)
    if (scope === 'Connected') return linked
    if (scope === 'Not connected') return !linked
    if (scope === 'No sign-in') return app.noAuth
    return true
  })
  if (order === 'asc') results.sort(compare)
  if (order === 'desc') results.sort((a, b) => compare(b, a))
  return results
}

export const pageSize = 50
type Pages = {
  key: string
  apps: Toolkit[]
  cursor: string
  seen: Set<string>
  error?: string
}
const empty = (key: string): Pages => ({ key, apps: [], cursor: '', seen: new Set() })

// Browse one page at a time by default. A search, filter or sort follows the
// session's cursors automatically, including pages with no matching rows.
export function useComposioPages(
  revision: string | undefined,
  search: string,
  connected: boolean,
  scan: boolean,
  page: number,
) {
  const key = JSON.stringify([revision, search, connected])
  const [stored, setPages] = useState(() => empty(key))
  const pages = stored.key === key ? stored : empty(key)
  const { cursor, error } = pages
  const first = !pages.seen.size
  const loading =
    !!revision && !error && (first || (!!cursor && (scan || pages.apps.length < (page + 1) * pageSize)))

  useEffect(() => {
    if (!revision || !loading) return
    let active = true
    const timer = window.setTimeout(
      async () => {
        try {
          const { catalog } = await window.hq.call('composio', {
            action: 'catalog',
            revision,
            search,
            connected,
            cursor,
            scan: scan && !first,
          })
          if (!active) return
          if (!catalog) throw Error('Composio did not return a catalog.')
          const seen = new Set(pages.seen).add(cursor)
          const repeated = catalog.next && seen.has(catalog.next)
          setPages((old) => {
            const apps = new Map((old.key === key ? old.apps : []).map((item) => [item.slug, item]))
            for (const app of catalog.results) if (!apps.has(app.slug)) apps.set(app.slug, app)
            return {
              key,
              apps: Array.from(apps.values()),
              cursor: catalog.next,
              seen,
              error: repeated ? 'Composio repeated a page. Try loading the list again.' : undefined,
            }
          })
        } catch (e) {
          if (active) setPages((old) => ({ ...(old.key === key ? old : pages), error: errorText(e) }))
        }
      },
      first && search ? 250 : 0,
    )
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [key, cursor, loading, scan])

  function update(app?: Toolkit) {
    if (app) setPages((old) => ({ ...old, apps: old.apps.map((row) => (row.slug === app.slug ? app : row)) }))
  }
  return {
    ...pages,
    loading,
    update,
    retry: () => setPages(pages.seen.has(cursor) ? empty(key) : { ...pages, error: undefined }),
  }
}
