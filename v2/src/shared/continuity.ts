import { parseHead } from '../hq/heads/head'
import type { Attachment, Bot, Message, Thread } from './types'
import { keyFor } from './identity'
import { cleanPreviewText } from '../hq/bot-preview'
import { requestText, responseText } from './conversationText'
import { mediaWords } from './mediaText'
import { sentHistoryLimit } from './sentHistory'
import { memoAsText } from './voiceMemo'
import { chunks } from './chat-steps'

/** The read-only part of a conversation. Never serialize the Thread object:
 * live questions, claims, stream buffers and tool inputs must stay out. */
export type RecentChat = {
  key: string
  profile: string
  requested?: string
  sid?: string
  title?: string
  rows: Message[]
  savedAt: number
}
export type Shelf = { selected: string; bots: Bot[]; chats: RecentChat[] }
export type DraftRef = { key: string; profile: string }
export type DraftIndex = DraftRef & { labels: Attachment[]; links?: string[] }
export const draftKeyOK = (key: string, profile: string) =>
  typeof profile === 'string' && profile.length > 0 && profile.length <= 512 &&
  typeof key === 'string' && key.length <= 2048 && key.startsWith(keyFor(profile)) &&
  !/[\u0000-\u001f]/.test(key)

const clip = (text?: string, n = 512) => typeof text === 'string' ? text.slice(0,n) : ''
export function labelOnly(file: Attachment): Attachment {
  return {id:clip(file.id), name:clip(file.name), mime:clip(file.mime,128), bytes:Number(file.bytes)||0}
}
export function rosterCopy(bots: Bot[]): Bot[] {
  return bots.slice(0,500).map(b => ({
    id:clip(b.id), name:clip(b.name,160), description:'', section:clip(b.section,128),
    usesDefaultFace:b.usesDefaultFace===true,primary:b.primary===true,
    pinned:!!b.pinned,hidden:!!b.hidden,model:clip(b.model,128), provider:clip(b.provider,128),
    color:clip(b.color,80),shape:b.shape,head:parseHead(b.head)??undefined, preview:clip(cleanPreviewText(b.preview),180),
    photo:!!b.photo, session:clip(b.session)||undefined,lastActive:Number(b.lastActive)||0,
    createdAt: Number.isFinite(b.createdAt) ? b.createdAt : undefined,
    members: b.members?.slice(0,100).map(id=>clip(id)),
    ...(typeof b.roomKey==='string'?{roomKey:clip(b.roomKey)}:{}),
  }))
}
export function publicRows(rows: Message[]) {
  // Preview copies have no interactive disclosures or tool context. Exclude
  // settled activity using the ordinary projection BEFORE clipping or dropping
  // provenance; otherwise its replies reappear as ordinary cached bubbles.
  const folded = new Set(chunks(rows, false).groups.flatMap(group =>
    group.activity?.flatMap(child => child.message ? [child.message] : []) ?? []))
  const saved: Message[] = []
  let remaining = 64000
  for (let i=rows.length-1; i>=0 && remaining>0 && saved.length<100; i--) {
    const row=rows[i]
    if (!row || folded.has(row) || (row.role!=='user' && row.role!=='assistant') || row.pending || row.delivery || row.decision || row.commentary || row.thought && !row.text) continue
    const r=memoAsText(row)
    // Older encrypted copies can contain display text from before a filter
    // existed. Clean it on read as well as on write, before clipping delimiters.
    const words = r.role === 'user' ? requestText(r.text) : mediaWords(responseText(r.text))
    if (!words.trim() && !r.files?.length) continue
    const text=clip(words,remaining)
    remaining-=text.length
    saved.unshift({
      id:clip(r.id), role:r.role,text:text.length<words.length? text+'…':text,time:Number(r.time)||0,
      ...(r.role === 'user' && r.isVoiceMemo === true ? { isVoiceMemo: true } : {}),
      ...(r.role === 'user' && r.sent && Number.isSafeInteger(r.sent.generation) && Number.isFinite(r.sent.until) ? {
        run: clip(r.run, 512) || undefined,
        sent: { owner: clip(r.sent.owner, 2048), sid: clip(r.sent.sid), generation: r.sent.generation,
          storedId: clip(r.sent.storedId) || undefined, groupSource: clip(r.sent.groupSource, 2048) || undefined,
          until: Math.min(r.sent.until, Date.now() + sentHistoryLimit) },
      } : {}),
      roomThread:clip(r.roomThread)||undefined,
      author:clip(r.author,120)||undefined,files:r.files?.slice(0,10).map(file=>({...labelOnly(file),id:'cached:'+clip(file.id).replace(/^cached:/,''),cached:true,
        ...(text===r.text && Number.isSafeInteger(file.at)?{at:file.at}:{})})),
      protectedTurn:true,
    })
  }
  return saved
}
export function recentChat(key: string, t: Pick<Thread,'profile'|'title'|'sid'|'rows'|'requested'>,savedAt=Date.now()):RecentChat {
  if (!draftKeyOK(key,t.profile)) throw Error('Choose a chat before saving a copy.')
  return {key,profile:t.profile,requested:clip(t.requested)||undefined,sid:clip(t.sid)||undefined,
    title:clip(t.title)||undefined,rows:publicRows(t.rows),savedAt}
}

export function shelfCopy(input: Shelf):Shelf {
  const bots=rosterCopy(input.bots)
  const profiles = new Set(bots.map(b=>b.id))
  const seen=new Set<string>()
  const chats:RecentChat[]=[]
  let budget=1250000
  for (const c of input.chats.slice(0,24)) {
    if (!profiles.has(c.profile) || seen.has(c.key) || !draftKeyOK(c.key,c.profile)) continue
    const copy=recentChat(c.key,c,Number(c.savedAt)||Date.now())
    budget-=JSON.stringify(copy).length
    if (budget < 0) break
    chats.push(copy)
    seen.add(c.key)
  }
  return {selected:seen.has(input.selected)? input.selected : chats[0]?.key || '',bots,chats}
}
