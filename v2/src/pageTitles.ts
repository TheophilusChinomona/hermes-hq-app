import { useSyncExternalStore } from 'react'
import { pageTitle } from './shared/pageOrder'
import { get } from './store'

// A page's own title, learned when someone opens or previews it. Naming a page in a reply
// never reads the file, so its card shows the file name until then.
const titles = new Map<string, string>()
const watching = new Set<() => void>()
const id = (profile: string, path: string) => {
  const { host } = get()
  return JSON.stringify([host?.gatewayId, host?.account?.user, profile, path])
}

export function learnTitle(profile: string, path: string | undefined, html: string | undefined) {
  if (!path || !html || !/\.html?$/i.test(path)) return
  const key = id(profile, path)
  const title = pageTitle(html) ?? ''
  if ((titles.get(key) ?? '') === title) return
  titles.delete(key)
  titles.set(key, title)
  while (titles.size > 500) titles.delete(titles.keys().next().value!)
  for (const tell of watching) tell()
}

const watch = (tell: () => void) => {
  watching.add(tell)
  return () => void watching.delete(tell)
}
export function usePageTitle(profile: string | undefined, path: string | undefined) {
  return useSyncExternalStore(watch, () => (profile && path ? titles.get(id(profile, path)) : undefined))
}
