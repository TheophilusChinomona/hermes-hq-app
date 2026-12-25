import { buildNotes } from '../../buildNotes'
import { openRail, railItem, retiredTools } from '../../rail'
import { clawPlaces } from '../../shared/clawSections'
import { hqLinks } from '../../shared/desktop'
import { gatewayTools } from '../../shared/gatewayTools'
import { uiText } from '../../shared/localization'
import { placeOfPage } from '../../shared/pageIds'
import { canOpenWork, isOpenClaw } from '../../shared/availability'
import { filesPlaces, isWork, railAvailable, settingsPlaces } from '../../shared/rail'
import { pluginPageId, pluginRows } from '../../shared/pluginPages'
import type { HostInfo } from '../../shared/types'
import { get, modal, navigate, settings, toast } from '../../store'
import { workPages } from '../../workspace'

/** iPhone's More rows that aren't places in this sidebar. */
const extras: Record<string, { label: string; available: () => boolean; open: () => void }> = {
  // Older cards for the plan limits, which iPhone still opens. Not a page of its own in More.
  'usage-limits': {
    label: 'Usage limits',
    available: () => !isOpenClaw(get().host),
    open: () => settings('Usage'),
  },
  'hq2-guide': { label: 'HQ 2 guide', available: () => true, open: () => modal('hq2Guide') },
  'build-notes': {
    label: 'What Changed',
    available: () => buildNotes.length > 0,
    open: () => modal('buildNotes'),
  },
  'discord-invite': {
    label: 'Discord',
    available: () => true,
    open: () => void window.hq.call('external', { url: hqLinks.discord }).catch(toast),
  },
}

/** This window's id for a saved page. */
export const pagePlace = (page = '', host = get().host) => placeOfPage(page, isOpenClaw(host))

export function pageAvailable(page: string | undefined, host?: HostInfo) {
  const place = pagePlace(page, host)
  if (Object.hasOwn(extras, place)) return extras[place].available()
  return (
    !!place &&
    (isWork(place) ? canOpenWork(host, place) || railAvailable(place, host) : railAvailable(place, host))
  )
}
export const pageName = (place: string): string =>
  Object.hasOwn(extras, place) ? extras[place].label : railItem(place).label

/** Every page More has on this gateway, in its order. */
export function pageChoices(host?: HostInfo): [string, string][] {
  const places = [
    ...workPages,
    'sessions',
    'bots',
    ...filesPlaces,
    'usage',
    'command-center',
    ...gatewayTools.filter((id) => !retiredTools.some((tool) => tool === id)),
    ...Object.keys(settingsPlaces),
    ...pluginRows(host?.pluginPages).map((page) => pluginPageId(page.name)),
    ...(isOpenClaw(host) ? Object.keys(clawPlaces) : []),
    'gateway',
    'settings',
    ...Object.keys(extras).filter((id) => id !== 'usage-limits'),
  ]
  return [...new Set(places)].filter((id) => pageAvailable(id, host)).map((id) => [id, uiText(pageName(id))])
}

export function openPage(page: string | undefined, profile: string) {
  const { host } = get()
  const place = pagePlace(page)
  if (!pageAvailable(page, host)) throw Error('This page is unavailable here.')
  if (Object.hasOwn(extras, place)) return extras[place].open()
  // Work pages belong to the card's Bot. The rest open where More would open them.
  if (isWork(place) && canOpenWork(host, place)) return navigate(place, profile)
  openRail(place)
}
