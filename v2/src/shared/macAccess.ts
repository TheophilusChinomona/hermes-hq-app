// Keys match hermes-hq-push. These grants are local to this Mac and gateway.
// Never include them in the settings sync schema or a configuration export.
export const macSharing = {
  contacts: {
    title: 'Contacts',
    note: 'Look up a person by name, email address or phone number. A search returns up to 10 matches.',
    choices: {
      phone: 'Phone numbers',
      email: 'Email addresses',
      birthday: 'Birthdays',
      address: 'Postal addresses',
    },
  },
  location: {
    title: 'Location',
    note: 'Choose the most detail a Bot can request. By default, HQ must be visible on an unlocked Mac.',
    choices: {
      city: 'City',
      address: 'Street address',
      exact: 'Exact coordinates',
      locked: 'Also while locked or in the background',
    },
  },
  reminders: {
    title: 'Reminders',
    note: 'Bots can work with lists in Apple Reminders. Importing a list into Tasks is separate.',
    choices: { read: 'See reminders and lists', write: 'Add, edit and complete reminders' },
  },
  calendar: {
    title: 'Calendar',
    note: 'Bots can search your events or add new ones. Existing events stay unchanged.',
    choices: { read: 'See events and calendars', write: 'Add events' },
  },
  photos: {
    title: 'Photos',
    note: 'Searches can include approximate photo locations even when Location is off. Sending shares a JPEG copy.',
    choices: { find: 'Find photos and videos', send: 'Send a photo from search results' },
  },
  music: {
    title: 'Music',
    note: 'Open Music on this Mac before enabling access. Allow song details and playback controls separately.',
    choices: { nowPlaying: 'See what’s playing', control: 'Play, pause and skip music' },
  },
  drafts: {
    title: 'Email drafts',
    note: 'Review the recipients, text and any attachments. Only you can send in Mail.',
    choices: { email: 'Prepare email drafts' },
  },
} as const

export type AccessKind = keyof typeof macSharing
export const accessKinds = Object.keys(macSharing) as AccessKind[]
export const isAccessKind = (key: unknown): key is AccessKind =>
  typeof key === 'string' && Object.hasOwn(macSharing, key)
export type AccessGrant = {
  [K in AccessKind]: `${K}.${Extract<keyof (typeof macSharing)[K]['choices'], string>}`
}[AccessKind]
export const accessGrants = accessKinds.flatMap((kind) =>
  Object.keys(macSharing[kind].choices).map((key) => (kind + '.' + key) as AccessGrant),
)
const levels: AccessGrant[] = ['location.city', 'location.address', 'location.exact']
export function toggleGrant(current: AccessGrant[], grant: AccessGrant, on: boolean) {
  const next = new Set(current)
  const level = levels.indexOf(grant)
  if (level >= 0) {
    if (on) levels.slice(0, level + 1).forEach((item) => next.add(item))
    else levels.slice(level).forEach((item) => next.delete(item))
    if (!next.has('location.city')) next.delete('location.locked')
  } else if (on) {
    if (grant === 'location.locked' && !next.has('location.city')) return current
    if (grant === 'photos.send') next.add('photos.find')
    next.add(grant)
  } else {
    next.delete(grant)
    if (grant === 'photos.find') next.delete('photos.send')
  }
  return accessGrants.filter((item) => next.has(item))
}

export const macRequests = {
  'contacts.search': 'Find a contact',
  'location.get': 'Get location',
  'reminders.list': 'List reminders',
  'reminders.create': 'Add a reminder',
  'reminders.update': 'Change a reminder',
  'calendar.list': 'List events',
  'calendar.create': 'Add an event',
  'photos.search': 'Find photos',
  'photos.get': 'Send a photo',
  'music.now': 'See what’s playing',
  'music.control': 'Control playback',
  'drafts.create': 'Prepare an email',
} as const
export type MacRequest = keyof typeof macRequests
export type MacRequestEvent = {
  op: MacRequest
  profile: string
  at: number
  outcome: 'answered' | 'failed' | 'unavailable' | 'undelivered'
  count?: number
}
export type MacMail = {
  id: string
  profile: string
  at: number
  to: string[]
  cc: string[]
  subject: string
  body: string
  attachments?: { name: string; bytes: number }[]
}
export type AccessPermission = 'allowed' | 'limited' | 'denied' | 'unknown' | 'unavailable'
export type AccessView = {
  grants: AccessGrant[]
  revision: string
  permissions: Partial<Record<AccessKind, AccessPermission>>
  available: boolean
  recent: MacRequestEvent[]
  drafts: MacMail[]
  notice?: string
}
export type MacAccessInput =
  | { action: 'status' | 'sync' | 'stop' | 'clear' }
  | { action: 'save'; grants: AccessGrant[]; revision: string }
  | { action: 'privacy'; kind: AccessKind }
  | { action: 'compose' | 'discard'; id: string }
export type MacAccessOps = { macAccess: [MacAccessInput, AccessView] }
