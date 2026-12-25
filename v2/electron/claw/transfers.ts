import { safeName } from '../../src/shared/identity'
import { safe, text } from './fields'
import type { Page } from './page'

const MAX = 32 * 1024 * 1024
export function decoded(value: unknown) {
  const raw = text(value)
  if (
    !raw ||
    raw.length > Math.ceil(MAX / 3) * 4 ||
    !/^[a-z0-9+/]+={0,2}$/i.test(raw) ||
    raw.length % 4 === 1
  )
    throw Error('The gateway returned invalid or oversized content.')
  const data = Buffer.from(raw, 'base64')
  if (
    !data.length ||
    data.length > MAX ||
    data.toString('base64').replace(/=+$/, '') !== raw.replace(/=+$/, '')
  )
    throw Error('The gateway returned invalid content.')
  return data
}
export function suggestedName(filename: string, extension?: string) {
  const name = safeName(safe(filename, 320).split(/[\\/]/).at(-1) || '')
    .normalize('NFC')
    .replace(/[\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/^\.+/, '')
  const stem =
    name
      .replace(/\.[^.]*$/, '')
      .trim()
      .slice(0, 110) || 'Download'
  const ext = extension || name.split('.').at(-1)?.toLowerCase()
  return (
    stem +
    '.' +
    (ext &&
    /^(?:md|jsonl?|txt|csv|png|jpe?g|gif|webp|pdf|zip|mp4|mov|wav|m4a|mp3|webm|ogg|docx|xlsx|pptx|log|html|cpuprofile|heapprofile)$/.test(
      ext,
    )
      ? ext
      : 'bin')
  )
}
export async function save(p: Page, name: string, data: Buffer, extension?: string) {
  if (!p.host.save || !data.length || data.length > MAX) throw Error('Choose a file up to 32 MB.')
  const valid = () => !p.signal.aborted && p.wire.valid() && p.writable()
  if (!valid()) throw Error('Reopen this file after reconnecting.')
  return (await p.host.save(suggestedName(name, extension), data, valid)) ? 'File saved.' : 'Save cancelled.'
}
export async function picture(p: Page, title: string, data: Buffer) {
  if (!p.host.picture || !p.writable() || p.signal.aborted || !p.wire.valid())
    throw Error('Reopen the picture after reconnecting.')
  await p.host.picture(safe(title, 180), data)
  return 'Picture opened.'
}
