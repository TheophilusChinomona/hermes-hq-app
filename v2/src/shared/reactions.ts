import {record,string} from './identity'
import type {Message,Thread} from './types'

export const tapbacks = [['❤️','Heart'],['👍','Thumbs Up'],['👎','Thumbs Down'],['😂','Ha Ha'],['‼️','Exclamation Marks'],['❓','Question Mark']] as const
export const reactionName=(emoji:string)=>tapbacks.find(([key])=>emoji===key)?.[1]??emoji
type Reaction={author:string;emoji:string;at?:number}
let characters:Intl.Segmenter|undefined
export function reactionList(value:unknown):Reaction[]|undefined{
  if(!Array.isArray(value))return
  const byAuthor=new Map<string,Reaction>()
  for(const raw of value.slice(0,500)){
    const item=record(raw),emoji=string(item.emoji).trim()
    if(!emoji||emoji.length>256||/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(emoji))continue
    if(emoji.length>16){
      characters??=new Intl.Segmenter(undefined,{granularity:'grapheme'})
      if([...characters.segment(emoji)].length>16)continue
    }
    const author=string(item.author).trim().toLowerCase()||'user'
    if(author.length>256)continue
    const at=typeof item.at==='number'&&Number.isFinite(item.at)?item.at:undefined
    const old=byAuthor.get(author)
    if(old?.at!==undefined&&at!==undefined&&old.at>at)continue
    byAuthor.set(author,{author,emoji,...(at===undefined?{}:{at})})
  }
  return byAuthor.size?[...byAuthor.values()].slice(0,64):undefined
}

export function displayMetadata(raw:unknown){
  if(typeof raw!=='string')return record(raw)
  if(raw.length>1_000_000)return {}
  try{return record(JSON.parse(raw))}catch{return {}}
}
export function rowReactions(row:Record<string,unknown>):Pick<Message,'reaction'|'reactions'>{
  const data=Array.isArray(row.reactions)?row.reactions:displayMetadata(row.display_metadata).reactions
  const reactions=reactionList(data)
  const reaction=reactions?.find(r=>r.author==='user')?.emoji
  return reactions?{reactions,...(reaction?{reaction}:{})}:{}
}

export function reactionChips(m:Pick<Message,'reactions'|'reaction'>,name:string){
  const badges=new Map<string,{emoji:string;authors:string[];mine:boolean}>()
  for(const {author,emoji} of m.reactions??(m.reaction?[{author:'user',emoji:m.reaction}]:[])){
    const badge=badges.get(emoji)??{emoji,authors:[] as string[],mine:false}
    badge.mine||=author==='user'
    badge.authors.push(author==='user'?'you':author==='agent'?name:author)
    badges.set(emoji,badge)
  }
  return [...badges.values()]
}
export function reactionTarget(m:Message,thread?:Thread){
  if(!thread?.sid||thread.reactionsMissing||thread.cachedAt||thread.readonly||thread.archived||thread.profile.startsWith('room:')||
    m.delivery||m.decision||m.pending||m.role!=='assistant'&&m.role!=='user')return
  const target=m.reactionRow??(m.id.startsWith('row:')?Number(m.id.slice(4)):0)
  if(Number.isSafeInteger(target)&&target>0)return {row_id:target}
  if(thread.rows.findLast(r=>r.role===m.role)?.id===m.id)return {newest_role:m.role}
}
