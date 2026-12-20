import type {CanonicalSessionListRow,CanonicalSnapshot} from '../../vendor/hermes/gateway-contract.generated'
import {millis,record} from './identity'
export type ReviewStamp={count:number;title:string;source?:string;time?:number;markedUnreadAt?:number|null}
export const reviewStamp=(row:CanonicalSessionListRow):ReviewStamp=>({
 count:row.message_count,title:row.title,source:row.source||undefined,time:millis(row.last_active_at)||undefined,
 ...('markedUnreadAt' in row && (row.markedUnreadAt === null || typeof row.markedUnreadAt === 'number')
   ? {markedUnreadAt:row.markedUnreadAt} : {}),
})
const changed='The conversation changed. Refresh and review it before trying again.'
export const maxChatTitleLength = 100
const titleControlChars = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g
const titleInvisibleChars = /[\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff\ufffc\ufff9-\ufffb]/g
export function sanitizeChatTitle(value: string) {
  if (typeof value !== 'string') return ''
  return value
    .replace(titleControlChars, '')
    .replace(titleInvisibleChars, '')
    .replace(/\s+/g, ' ')
    .trim()
}
export function chatTitle(value: string) {
  const title = sanitizeChatTitle(value)
  if (!title || [...title].length > maxChatTitleLength || title.toLowerCase() === 'bot chat')
    throw Error('Choose another chat title, up to 100 characters.')
  return title
}
export function protectedChat(info:unknown){
 const s=record(info)
 return !!(s.hidden||s.readonly||s.read_only||s.task_id||s.kanban_task_id||s.task_owned||s.managed_by_task||s.access==='read_only'||
    ['task','task_chat','kanban','kanban_task','task_session'].includes(String(s.source)))
}
export function checkListed(before:ReviewStamp|undefined,current:CanonicalSessionListRow){
 if(protectedChat(current)||current.running)throw Error('This conversation is protected or busy. Refresh the list.')
 if(!before)return
 if(before.count!==current.message_count||
   before.title && before.title!==current.title && before.title!==current.root_title||
   before.source && current.source && before.source!==current.source||
   before.time && current.last_active_at && millis(current.last_active_at)>before.time+1)throw Error(changed)
}
export function checkSnapshot(before:ReviewStamp|undefined,snapshot:CanonicalSnapshot){
 if(!before)return
 const {info}=snapshot
 if((Number.isFinite(snapshot.message_count)&&before.count<snapshot.message_count)||
   before.time && info.last_active_at && millis(info.last_active_at)>before.time+1||
   before.source && info.source && before.source!==info.source) throw Error(changed)
}
