import type { ShareChat } from './macShare'

/** Where a share can go, in the order and words of the iPhone's share sheet. */
export type ShareOwner = {
  profile: string
  name: string
  gateway?: string
  gatewayName?: string
  pinned?: boolean
  last?: number
}
export type SharePlace = {
  /** Unique in one list, for drawing it. Never an address. */
  key: string
  gateway?: string
  profile: string
  /** The Bot's name, with its handle when two share a name and its gateway when several are listed. */
  owner: string
  title: string
  /** The Bot's own chat. */
  main?: boolean
  /** A chat that starts with this share. */
  fresh?: boolean
  chat?: ShareChat
  pinned?: boolean
  last?: number
}
export const shareSections = ['Pinned', 'Recent chats', 'New chat'] as const

const count = <T>(rows: T[], key: (row: T) => string) => {
  const seen = new Map<string, number>()
  for (const row of rows) seen.set(key(row), (seen.get(key(row)) ?? 0) + 1)
  return (row: T) => seen.get(key(row)) ?? 0
}
export const shareOwnerKey = ({ gateway = '', profile }: { gateway?: string; profile: string }) =>
  JSON.stringify([gateway, profile])

export function shareDirectory(owners: ShareOwner[], chats: ReadonlyMap<string, ShareChat[]>): SharePlace[] {
  const gateways = new Set(owners.map((row) => row.gateway ?? '')).size
  const names = count(owners, (row) => JSON.stringify([row.gateway ?? '', row.name.toLowerCase()]))
  const rows = owners.flatMap((bot): SharePlace[] => {
    const owner =
      bot.name +
      (names(bot) > 1 ? ' @' + bot.profile : '') +
      (gateways > 1 && bot.gatewayName ? ' · ' + bot.gatewayName : '')
    const base = { gateway: bot.gateway, profile: bot.profile, owner },
      id = shareOwnerKey(bot)
    const side = chats.get(id) ?? []
    const titles = count(side, (chat) => chat.title.toLowerCase()),
      ends = count(side, (chat) => chat.sid.slice(-6))
    return [
      { ...base, key: id + ':', title: 'Bot Chat', main: true, pinned: bot.pinned, last: bot.last },
      ...side.map((chat): SharePlace => {
        // Two chats with one title stay apart, also in the words beside Send.
        const same = titles(chat) > 1 || /^(bot|new) chat$/i.test(chat.title)
        return {
          ...base,
          key: id + ':' + chat.sid,
          chat,
          pinned: chat.pinned,
          last: chat.last,
          title: same ? chat.title + ' · ' + (ends(chat) > 1 ? chat.sid : chat.sid.slice(-6)) : chat.title,
        }
      }),
      { ...base, key: id + ':new', title: 'New Chat', fresh: true, last: bot.last },
    ]
  })
  const group = (row: SharePlace) => (row.fresh ? 2 : row.pinned ? 0 : 1)
  return rows.sort((a, b) => group(a) - group(b) || (b.last ?? 0) - (a.last ?? 0))
}

export function matchShares<T extends Pick<SharePlace, 'owner' | 'title' | 'profile'>>(
  rows: T[],
  query: string,
) {
  const fold = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase()
  const words = fold(query).split(/\s+/).filter(Boolean)
  if (!words.length) return rows
  return rows.filter((row) => {
    const text = fold(row.owner + ' · ' + row.title + ' @' + row.profile)
    return words.every((word) => text.includes(word))
  })
}
/** The sheet's headings. A search is one list. */
export function shareGroups<T extends Pick<SharePlace, 'fresh' | 'pinned'>>(
  rows: T[],
  searching: boolean,
): { title: string; rows: T[] }[] {
  if (searching) return rows.length ? [{ title: 'Results', rows }] : []
  return shareSections
    .map((title, at) => ({ title, rows: rows.filter((row) => (row.fresh ? 2 : row.pinned ? 0 : 1) === at) }))
    .filter((group) => group.rows.length)
}

/** The web address a share brings, as its own row. The message still carries it. */
export function sharedLinks(message: string) {
  const found = new Set<string>()
  for (const [text] of message.matchAll(/https?:\/\/[^\s<>"]+/gi)) {
    // A bracket that closes the sentence isn't part of the address. One the address opened itself is.
    let link = text.replace(/[.,;:!?]+$/, '')
    while (
      /[)\]]$/.test(link) &&
      link.split(link.at(-1) === ')' ? '(' : '[').length < link.split(link.at(-1)!).length
    )
      link = link.slice(0, -1).replace(/[.,;:!?]+$/, '')
    const url = URL.parse(link)
    if (url?.hostname) found.add(url.href)
    if (found.size === 3) break
  }
  return [...found].map((href) => ({ href, host: new URL(href).hostname }))
}
