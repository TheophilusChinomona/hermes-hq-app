import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, readdir, realpath } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { safePayload } from './sync'
import { validProfile } from './connection'
import { hqTranscript } from './hqTranscript'
import { millis, record, safeName, string } from '../src/shared/identity'
import { syncNames, stringList } from '../src/shared/sync'
import { uniqueLinks, splitLinks } from '../src/shared/draftLinks'
import type { Message } from '../src/shared/types'
import type { LegacyContent, LegacyPreview, LegacyRow } from '../src/shared/legacy'
import { maskSecrets } from '../src/shared/maskSecrets'
import { defaultAttachmentMB, maxChatFiles } from '../src/shared/attachmentLimit'

const MiB = 1024 * 1024
const strings = (s: unknown) => stringList(s, 1000).filter((p) => validProfile(p) && p !== 'all')
const array = (s: unknown) => (Array.isArray(s) ? s.map(record) : [])
const safeId = (s: unknown) =>
  typeof s === 'string' && !!s.trim() && s.length <= 512 && !/[\0-\x1f/\\]/.test(s) && s !== '.' && s !== '..'
const title = (s: unknown) => maskSecrets(string(s)).slice(0, 180)
const digest = (s: string) => createHash('sha256').update(s).digest('hex')
export const accountDigest=(key:string)=>/^digest:[0-9a-f]{64}$/.test(key)?key.slice(7):digest(key)
// A password sign-in retains only the account digest. Scope strings come from
// the chosen backup. Compare their prefix without retaining the account name.
function accountScope(scope:string,hash:string){
  let cut=scope.indexOf('|')
  for(let i=0;i<64&&cut>=0&&cut<8192;i++){
    if(digest(scope.slice(0,cut))===hash)return scope.slice(cut+1)
    cut=scope.indexOf('|',cut+1)
  }
  return ''
}
const unsafe = 'Choose the Application Support folder from a copy of HQ.'
async function own(root: string, parts: string[], folder = false) {
  let current = root
  for (const [i, p] of parts.entries()) {
    if (!safeId(p) || basename(p) !== p) throw Error(unsafe)
    current = join(current, p)
    const entry = await lstat(current)
    if (
      entry.isSymbolicLink() ||
      (i === parts.length - 1 && !folder ? !entry.isFile() || entry.nlink !== 1 : !entry.isDirectory())
    )
      throw Error(unsafe)
  }
  if ((await realpath(current)) !== current) throw Error(unsafe)
  return current
}
export type LegacyAsset = { name: string; bytes: Buffer }
export type LegacyItem = { info: LegacyRow; content: LegacyContent; files: LegacyAsset[] }
export type LegacyScan = { data: LegacyPreview; items: LegacyItem[] }
export async function scanHQ(path: string, account: string, profiles: Set<string>): Promise<LegacyScan> {
  if (!account || !path || !profiles.size) throw Error('Connect to the source gateway and choose a Bot.')
  if (!(await lstat(resolve(path))).isDirectory()) throw Error(unsafe)
  const root = await realpath(path)
  const hash = accountDigest(account),
    key = hash.slice(0, 24)
  let available = 160 * MiB
  const state: LegacyPreview['state'] = { docs: {}, seen: {}, unread: [] }
  const data: LegacyPreview = { date: Date.now(), id: '', items: [], state, files: 0, skipped: 0 }
  const inventory=data.inventory={cachedFiles:0,historyWithoutCopy:0,unavailableProfiles:0,droppedFields:0}
  function skip(reason:string,count=1){
    if(!count)return
    data.skipped+=count
    const reasons=data.skippedByReason??={}
    reasons[reason]=(reasons[reason]??0)+count
  }
  const items: LegacyItem[] = []
  const sum = createHash('sha256').update(hash)
  const owner = (p: string) => profiles.has(p) && validProfile(p) && p !== 'all'
  async function file(parts: string[], max: number, required = false) {
    try {
      const target = await own(root, parts)
      const handle = await open(
        target,
        constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0),
      )
      try {
        const s = await handle.stat()
        if (
          !s.isFile() ||
          s.nlink !== 1 ||
          s.size > Math.min(max, available) ||
          (await realpath(target)) !== target
        )
          throw Error(unsafe)
        const bytes = Buffer.alloc(s.size)
        let i = 0
        while (i < bytes.length) {
          const result = await handle.read(bytes, i, bytes.length - i)
          if (!result.bytesRead) throw Error(unsafe)
          i += result.bytesRead
        }
        const end = await handle.stat()
        if (s.size !== end.size || s.ino !== end.ino || s.mtimeMs !== end.mtimeMs) throw Error(unsafe)
        available -= bytes.length
        sum.update(JSON.stringify(parts)).update(createHash('sha256').update(bytes).digest())
        return bytes
      } finally {
        await handle.close()
      }
    } catch (e) {
      if (required || (e as NodeJS.ErrnoException).code !== 'ENOENT') skip(required && parts[0] !== 'transcripts' ? 'Missing or unreadable attachments' : 'Unreadable files')
    }
  }
  async function json(...parts: string[]) {
    const bytes = await file(parts, 8 * MiB)
    if (!bytes) return
    try {
      return JSON.parse(bytes.toString('utf8')) as unknown
    } catch {
      skip('Damaged data files')
    }
  }
  async function list(...parts: string[]) {
    try {
      return (await readdir(await own(root, parts, true))).sort()
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') skip('Unreadable folders')
      return []
    }
  }
  function add(info: Omit<LegacyRow, 'id'>, content: LegacyContent, files: LegacyAsset[] = []) {
    if (items.length >= 3000 || Buffer.byteLength(JSON.stringify(content)) > 9 * MiB) {
      skip('Items over the import limit')
      return
    }
    const row = {
      ...info,
      id: digest(JSON.stringify([info.kind, info.profile, info.sid, info.title, items.length])),
    }
    items.push({ info: row, content, files })
    data.items.push(row)
    data.files += files.length
  }
  const known = record(await json('sync', 'sync-' + hash.slice(0, 16) + '.json'))
  // Count unsupported documents without persisting their names or contents.
  data.unsupportedPreferences=Object.keys(known).filter(k=>!syncNames.some(name=>name===k)).length
  for (const name of syncNames) {
    if (!Object.hasOwn(known, name)) continue
    try {
      state.docs[name] = safePayload(name, known[name], true)
      const original=record(known[name])
      const supported=record(state.docs[name])
      inventory.droppedFields+=Object.keys(original).filter(k=>!Object.hasOwn(supported,k)).length
    } catch {
      skip('Unsupported settings')
    }
  }
  const bots = record(await json('lists', 'botstate-' + key + '.json'))
  const unread = record(bots.unread)
  const baselines = record(unread.baselines),
    sharing = record(bots.readShare)
  const marked = record(unread.markers)
  for (const p of profiles) {
    if (!owner(p)) continue
    const mark = record(sharing[p])
    const seen = millis(typeof baselines[p] === 'number' ? baselines[p] : (mark.watermark as number))
    if (seen > 0 && seen <= Date.now() + 86400000) state.seen[p] = seen
    const markers = marked[p]
    if (
      (Array.isArray(markers) && markers.length) ||
      mark.owed === -1 ||
      (mark.owed == null && mark.watermark === 0)
    )
      state.unread.push(p)
  }
  if (bots.pinOrder || bots.rowOrder || state.docs.bots) {
    const cached = record(state.docs.bots)
    state.docs.bots = {
      pinOrder: strings(bots.pinOrder ?? cached.pinOrder).filter(owner),
      rowOrder: strings(bots.rowOrder ?? cached.rowOrder).filter(owner),
    }
  }
  const sessions = record(await json('lists', 'sessions-' + key + '.json'))
  const names = new Map<string, string>()
  for (const name of ['recents', 'messaging', 'cron']) {
    for (const r of array(sessions[name])) {
      if (safeId(r.id) && owner(string(r.profile)))
        names.set(r.profile + '|' + r.id, title(r.title) || title(r.preview))
    }
  }
  const memoKey = hash.slice(0, 16)
  const memos = record(await json('memos', memoKey, 'drafts.json'))
  for (const dir of ['drafts', 'queues', 'memos']) {
    const drafts =
      dir === 'memos'
        ? {
            v: 1,
            chats: Object.fromEntries(
              Object.entries(memos).map(([scope, items]) => [
                scope,
                { profile: accountScope(scope,hash).split('|')[0], items },
              ]),
            ),
          }
        : record(await json(dir, key + '.json'))
    if (drafts.v===1)skip('Draft conversations beyond the import limit',Math.max(0,Object.keys(record(drafts.chats)).length-500))
    if (drafts.v === 1)
      for (const [scope, value] of Object.entries(record(drafts.chats)).slice(0, 500)) {
        const chat = record(value),
          profile = string(chat.profile)
        if(dir!=='drafts'&&Array.isArray(chat.items))skip('Queued items beyond the import limit',Math.max(0,chat.items.length-500))
        for (const row of dir !== 'drafts' ? array(chat.items).slice(0, 500) : [chat]) {
          const prefix = profile+'|'
          const owned=accountScope(scope,hash)
          if (!owned.startsWith(prefix) || !owner(profile)) {
            skip('Unavailable Bot or account mismatch')
            continue
          }
          const scopeId = owned.slice(prefix.length)
          const sid =
            safeId(scopeId) && !/^draft(?:$|[-:])|^new(?:$|[-:])|^pending[:|-]/.test(scopeId)
              ? scopeId
              : undefined
          const text = (string(row.text) || string(record(row.memo).words)).slice(0, 256000)
          const files: LegacyAsset[] = [],
            links: string[] = []
          const attachments = array(row.attachments)
          skip('Attachments beyond ' + maxChatFiles + ' per draft', Math.max(0, attachments.length - maxChatFiles))
          for (const a of attachments.slice(0, maxChatFiles)) {
            if (a.kind === 'link') {
              links.push(...splitLinks(string(a.refText)).links)
              continue
            }
            const fid = string(a.id),
              name = string(a.name)
            if (
              !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(fid) ||
              !safeId(name) ||
              name !== safeName(name) ||
              a.localFile !== fid + '/' + name
            ) {
              skip('Invalid attachment references')
              continue
            }
            const bytes = await file(['HQNAttachments', key, fid, name], defaultAttachmentMB * MiB, true)
            if (!bytes) continue
            if (a.byteSize !== bytes.length) {
              skip('Attachments with changed sizes')
              continue
            }
            files.push({ name, bytes })
          }
          const urls = uniqueLinks(links)
          if (row.memo) {
            const match = string(record(row.memo).path).match(
              /(?:^|\/)memos\/([0-9a-f]{16})\/([a-f0-9-]{36})\/(voice-memo\.(?:m4a|wav))$/i,
            )
            if (match && match[1] === memoKey && files.length < maxChatFiles) {
              const bytes = await file(['memos', memoKey, match[2], match[3]], defaultAttachmentMB * MiB, true)
              if (bytes) files.push({ name: match[3], bytes })
            } else skip('Unavailable voice memos')
          }
          if (!text && !files.length && !urls.length) continue
          add(
            {
              kind: dir === 'queues' ? 'queued' : 'draft',
              profile,
              sid,
              title: names.get(profile + '|' + scopeId) || profile + ' · ' + (sid || 'New chat'),
              time: millis(Number(row.updatedAt)) || 0,
              count: 1,
              labels: files.map((f) => f.name),
            },
            { rows: [], text, links: urls },
            files,
          )
        }
      }
    else if (drafts.v) skip('Unsupported draft versions')
  }

  for (const room of array(await json('lists', 'groups-' + key + '.json'))) {
    const label = title(room.name)
    const history = array(room.log)
    if (!label || !history.length) continue
    const messages: Message[] = history.flatMap((m, i) => {
      const author = record(m.from)
      if (!string(m.text) || !['member', 'user'].includes(string(author.kind))) return []
      return [
        {
          id: string(m.id) || 'group-' + i,
          role: author.kind === 'user' ? 'user' : 'assistant',
          text: maskSecrets(string(m.text)),
          time: millis(Number(m.at)) || 0,
          author: title(author.name),
          protectedTurn: true,
        },
      ]
    })
    if (messages.length)
      add(
        {
          kind: 'group',
          title: label,
          count: messages.length,
          time: messages.at(-1)?.time || 0,
          partial: !!room.omitted,
        },
        { rows: messages },
      )
  }
  const dir = hash.slice(0, 20)
  for (const profile of await list('transcripts', dir)) {
    if (!owner(profile)) {
      inventory.unavailableProfiles++
      continue
    }
    const folder = ['transcripts', dir, profile]
    for (const name of await list(...folder)) {
      if (!name.endsWith('.hqt')) continue
      if (items.length >= 3000 || available <= 0) {
        skip('History over the import limit')
        continue
      }
      const bytes = await file([...folder, name], 8 * MiB, true)
      if (!bytes) continue
      try {
        const sid = decodeURIComponent(name.slice(0, -4))
        if (!safeId(sid)) {
          skip('Invalid history references')
          continue
        }
        const { savedAt, partial, rows } = hqTranscript(bytes)
        if (!rows.length) {skip('Histories with no readable messages');continue}
        inventory.cachedFiles += rows.reduce((count,row)=>count+(row.files?.length??0),0)
        add(
          {
            kind: 'chat',
            title: names.get(profile + '|' + sid) || sid,
            profile,
            sid,
            count: rows.length,
            time: savedAt,
            partial,
          },
          { rows },
        )
      } catch {
        skip('Unreadable chat histories')
      }
    }
  }
  const copied=new Set(items.filter(i=>i.info.kind==='chat').map(i=>i.info.profile+'|'+i.info.sid))
  inventory.historyWithoutCopy=[...names.keys()].filter(id=>!copied.has(id)).length
  if (
    !items.length &&
    !Object.keys(state.docs).length &&
    !state.unread.length &&
    !Object.keys(state.seen).length
  )
    throw Error(
      'No supported data for this sign-in. Choose its HQ Application Support folder and check the gateway address and account.',
    )
  data.id = sum.update(JSON.stringify([data.items, state])).digest('hex')
  return { data, items }
}
