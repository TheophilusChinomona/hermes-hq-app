// Keep the device-local v1 UIKeyModifierFlags representation. Older desktop
// releases used physical KeyD and KeyM, including on non-US keyboards.
const shift = 1 << 17
const control = 1 << 18
const option = 1 << 19
const command = 1 << 20
const allowed = shift | control | option | command
export const defaultDictationKey = (shift | command) + ':d'

type Input = Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'shiftKey' | 'altKey' | 'ctrlKey'>
type Chord = { flags: number; key: string; value: string; display: string; aria: string }

function chord(flags: number, key: string, mac: boolean): Chord | undefined {
  key = key.normalize('NFC').toLowerCase()
  if (
    !(flags & (command | control | option)) ||
    flags !== (flags & allowed) ||
    [...key].length !== 1 ||
    /[\p{C}\p{Z}\p{M}\s]/u.test(key)
  )
    return
  const display: string[] = []
  const aria: string[] = []
  for (const [flag, glyph, name] of [
    [control, '⌃', 'Control'],
    [option, '⌥', 'Alt'],
    [shift, '⇧', 'Shift'],
    [command, '⌘', 'Meta'],
  ] as const) {
    if (flags & flag) {
      display.push(mac ? glyph : name === 'Control' ? 'Ctrl' : name)
      aria.push(name)
    }
  }
  const letter = key.toUpperCase()
  const legacy = flags === (mac ? control | command : control | option) && (key === 'd' || key === 'm')
  return {
    flags,
    key,
    value: legacy ? 'Key' + letter : flags + ':' + key,
    display: [...display, letter].join(' '),
    aria: [...aria, key === '+' ? 'Plus' : letter].join('+'),
  }
}

const standard = new Map<number, Record<string, string>>([
  [
    command,
    {
      a: 'Select All',
      b: 'Toggle compact sidebar',
      c: 'Copy',
      f: 'Find in chat',
      g: 'Find Next',
      h: 'Hide',
      i: 'Conversation details',
      k: 'Open Quickly',
      l: 'Go to Message Field',
      m: 'Minimize',
      n: 'New Chat',
      o: 'Add files',
      q: 'Quit',
      r: 'Refresh',
      t: 'New Terminal Tab',
      v: 'Paste',
      w: 'Close Chat',
      x: 'Cut',
      z: 'Undo',
      ',': 'Settings',
      '/': 'Keyboard shortcuts',
      '[': 'Back',
      ']': 'Forward',
      '0': 'Actual Size',
      '+': 'Make Text Bigger',
      '=': 'Make Text Bigger',
      '-': 'Make Text Smaller',
    },
  ],
  [
    shift | command,
    {
      a: 'Connect apps',
      e: 'Export conversation',
      f: 'Search Sessions',
      g: 'Find Previous',
      k: 'Favorites',
      l: 'Show or Hide List',
      m: 'Mute Talk',
      n: 'New Chat With',
      p: 'Pin',
      r: 'Record Voice Memo',
      t: 'Talk',
      u: 'Mark as Unread',
      w: 'Close Window',
      z: 'Redo',
      ',': 'Advanced Bot settings',
      '<': 'Advanced Bot settings',
      '/': 'Help',
      '?': 'Help',
      '[': 'Previous Tab',
      '{': 'Previous Tab',
      ']': 'Next Tab',
      '}': 'Next Tab',
      '+': 'Make Text Bigger',
      '=': 'Make Text Bigger',
      '-': 'Make Text Smaller',
      '0': 'Actual Size',
      '3': 'Screenshot',
      '4': 'Screenshot',
      '5': 'Screenshot',
      '#': 'Screenshot',
      $: 'Screenshot',
      '%': 'Screenshot',
    },
  ],
  [
    option | command,
    {
      b: 'Browser',
      g: 'Gateways',
      h: 'Hide Others',
      m: 'Minimize All',
      n: 'New Chat Here',
      w: 'Close All Windows',
      i: 'Developer Tools',
    },
  ],
  [
    control | command,
    {
      a: 'Archive Chat',
      e: 'Expand Message Field',
      f: 'Full Screen',
      l: 'Show or Hide Tasks Sidebar',
      q: 'Lock Screen',
      s: 'Show or Hide Sidebar',
    },
  ],
  // The New Chat key that works from any app, when it is on.
  [control | option | command, { n: 'New Chat' }],
  [shift | option | command, { n: 'New Bot', v: 'Paste and Match Style' }],
])

export function shortcutConflict({ flags, key, value }: Chord) {
  if (value === 'KeyM') return 'Choose Model'
  if (flags === command && /^[1-9]$/.test(key)) return 'Go to a pinned destination'
  return standard.get(flags)?.[key]
}

export function dictationShortcut(stored: string | undefined, mac: boolean) {
  if (stored === 'KeyD' || stored === 'KeyM')
    return chord(mac ? control | command : control | option, stored.slice(-1), mac)
  if (!mac || (stored !== undefined && typeof stored !== 'string')) return
  const match = /^(\d{1,7}):(.+)$/u.exec(stored ?? defaultDictationKey)
  const value = match && chord(Number(match[1]), match[2], mac)
  // An older choice of this key keeps working. Settings says what else it does.
  return value && (value.value === 'KeyM' || !shortcutConflict(value)) ? value : undefined
}

export function recordDictationKey(e: Input) {
  const flags =
    (e.metaKey ? command : 0) | (e.ctrlKey ? control : 0) | (e.altKey ? option : 0) | (e.shiftKey ? shift : 0)
  // Option can turn a letter into a symbol or a dead key on macOS.
  const key = e.altKey && /^Key[A-Z]$/.test(e.code) ? e.code.slice(-1) : e.key
  return chord(flags, key, true)
}

export function matchesDictationKey(e: Input, shortcut: Chord) {
  const flags =
    (e.metaKey ? command : 0) | (e.ctrlKey ? control : 0) | (e.altKey ? option : 0) | (e.shiftKey ? shift : 0)
  if (flags !== shortcut.flags) return false
  if (shortcut.value.startsWith('Key')) return e.code === shortcut.value
  return recordDictationKey(e)?.key === shortcut.key
}
