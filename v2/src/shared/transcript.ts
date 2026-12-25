import { fromMarkdown } from 'mdast-util-from-markdown'
import type {Message, Page} from './types'
import {publicAnswer, requestText, responseText} from './conversationText'
import {messageWords} from './voiceMemo'
import {cardsFor} from './chatCards'
import {aroundCode} from './inlineCode'

export const transcriptFormats = {md:'Markdown',html:'HTML',json:'JSON'}
export type TranscriptFormat = keyof typeof transcriptFormats
export type TranscriptOptions = {format:TranscriptFormat; redact:boolean; filename?:string}
export const defaultTranscript:TranscriptOptions={format:'md',redact:false}
type Line = {speaker:string;role:'user'|'assistant';text:string;attachments?:string[]}

export function saveCommand(arg:string): TranscriptOptions {
  let format:TranscriptFormat | undefined, redact=false, filename:string|undefined
  for (const token of arg.trim().split(/\s+/).filter(Boolean)){
    let word=token.toLowerCase()
    if(word==='redact'||word==='--redact'){redact=true;continue}
    if(word==='markdown')word='md'
    if(word==='snapshot')word='json'
    if(Object.hasOwn(transcriptFormats,word)&&!format)format=word as TranscriptFormat
    else if(!filename&&!word.startsWith('--')&&!Object.hasOwn(transcriptFormats,word))filename=token
    else throw Error('Use /save [md|html|json] [filename] [redact]')
  }
  return {format:format??'json',redact,filename}
}

// File prompts always start in Downloads, never a path supplied by a Bot.
export function transcriptFilename(input:string, ext:TranscriptFormat){
  const leaf=(input.split(/[\\/]/).at(-1)||'').replace(/[\x00-\x1f\x7f<>:"|?*\u202a-\u202e\u2066-\u2069]/g,'')
    .replace(/\.(?:md|html|json)$/i,'').replace(/^[. ]+|[ .]+$/g,'')
  let name=''
  const encoder=new TextEncoder()
  for(const c of leaf){
    if(name.length+c.length>110||encoder.encode(name+c).length>230)break
    name+=c
  }
  return (name && !/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(name) ? name : 'Conversation')+'.'+ext
}

// Only display fields may cross the export boundary. Never stringify a Message,
// its tool arguments, raw events, signed file URLs, or its approval payload.
import {maskSecrets} from './maskSecrets'
export const scrubCredentials=(s:string)=>maskSecrets(s)
  .replace(/\bhttps?:\/\/[^\s<>()]+/gi,url=>{
    try{const u=new URL(url);return u.origin+(u.pathname==='/'&&!u.search&&!u.hash?'':'/[link]')}catch{return '[link]'}
  })
  .replace(/[\p{L}\d._%+-]{1,128}@(?:[\p{L}\d-]+\.)+[\p{L}]{2,}/gu,'[email]')
const scrub=(s:string)=>scrubCredentials(s)
  .replace(/(?:\/(?:Users|home|private|var|tmp)\/|[A-Za-z]:[\\/]Users[\\/])[^\n\t,;]+/gi,'[local path]')
  .replace(/(?:\+?\d[\d(). -]{5,28}\d)/g,'[number]')

function visibleText(m:Message){
  if(m.role==='user')return requestText(messageWords(m)).trim()
  if(m.role==='assistant')return responseText(m.text).trim()
  // A dedicated card can be the only visible reply. Its displayed title and
  // published copy are safe to read, its links, credentials and actions are not.
  return cardsFor(m).map(c=>[c.overline,c.title,...c.details,c.body]
    .filter((s):s is string=>!!s).map(s=>publicAnswer(s)).join('\n')).join('\n\n')
}
function transcriptLine(m:Message,bot:string,redact:boolean):Line|undefined{
  if((m.role!=='user'&&m.role!=='assistant'&&m.role!=='tool')||m.pending||m.commentary||m.delivery||m.update)return
  const text=visibleText(m)
  const role=m.role==='user'?'user':'assistant'
  const attachments=m.role==='tool'?[]:m.files?.map(f=>redact?'[attachment]':(f.name.split(/[\\/]/).at(-1)||'Attachment').replace(/[\x00-\x1f]/g,' '))??[]
  if(!text&&!attachments.length)return
  const speaker=role==='user'?'You':redact?'Bot':(m.author||bot).replace(/[\x00-\x1f]/g,' ')
  return {role,speaker,text:redact?scrub(text):text,...(attachments.length?{attachments}:{})}
}

function readable(text:string){
  let block=''
  const lines:string[]=[]
  const rows=text.split(/\r?\n/)
  let table=false
  for(const [i,row] of rows.entries()){
    const fence=row.match(/^ {0,3}(`{3,}|~{3,})/)?.[1]
    if(block){
      if(fence?.startsWith(block))block=''
      else lines.push(row)
      continue
    }
    if(fence){block=fence;continue}
    const delimiter=(s:string)=>{
      const cells=s.trim().replace(/^\||\|$/g,'').split('|')
      return cells.length>1&&cells.every(cell=>/^:?-+:?$/.test(cell.trim()))
    }
    if(table&&delimiter(row))continue
    table=row.includes('|')&&(table||delimiter(rows[i+1]||''))
    const content=table?row.trim().replace(/^\||\|$/g,'').split(/(?<!\\)\|/).map(s=>s.trim()).join('\t'):row
    // Code keeps every character. A marker beside a space is ordinary text.
    const marked=content.replace(/^ {0,3}#{1,6} +/,'').replace(/^(\s*)[-+*]\s+/,'$1• ')
    lines.push(aroundCode(marked,s=>s
      .replace(/!\[([^\]]*)\]\([^)]*\)/g,'$1').replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)[^)]*\)/g,'$1 ($2)')
      .replace(/(\*\*|~~|(?<!\w)__)(?=\S)(.+?)(?<=\S)\1/g,'$2').replace(/(?<!\w)(\*|_)(?=\S)([^\n*_]+)(?<=\S)\1(?!\w)/g,'$2')))
  }
  return lines.join('\n').trim()
}
const display=(line:Line,plain=false)=>[plain&&line.role==='assistant'?readable(line.text):line.text,
  ...line.attachments?.map(name=>'Attachment: '+name)??[]].filter(Boolean).join('\n\n')
export function shareMessage(message: Message,redact=false){
  const line=transcriptLine(message,'',redact)
  if(!line)throw Error('This message has no shareable text.')
  return display(line,true)
}
function html(s:string){
  return s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
}
function prose(s:string){
  return s.replace(/</g,'&lt;').replace(/!\[([^\]\n]*)\]\([^)\n]*\)/g,'$1').replace(/\]\(\s*(?:javascript|data|file):[^)\n]*\)/gi,']')
}
// Match the renderer’s CommonMark code boundaries. Escaping angle brackets
// inside a code span changes the literal bytes a reader would copy.
function markdown(source: string) {
  if (!/[`~]/.test(source) || !/[<\[]/.test(source)) return prose(source)
  const tree = fromMarkdown(source)
  let end = 0, result = ''
  const visit = (node: typeof tree | (typeof tree.children)[number]) => {
    if ((node.type === 'inlineCode' || node.type === 'code') && node.position) {
      const start = node.position.start.offset
      const stop = node.position.end.offset
      if (start !== undefined && stop !== undefined) {
        result += prose(source.slice(end, start)) + source.slice(start, stop)
        end = stop
      }
    } else if ('children' in node) {
      for (const child of node.children) visit(child)
    }
  }
  visit(tree)
  return result + prose(source.slice(end))
}
export function transcript(rows:Message[],name:string,options:TranscriptOptions,plain=false){
  const title=options.redact?'Conversation':name.replace(/[\x00-\x1f]/g,' ')
  const messages=rows.map(m=>transcriptLine(m,name,options.redact)).filter((line):line is Line=>!!line)
  if(!messages.length)throw Error('This chat has no shareable messages.')
  if(plain)return title+'\n\n'+messages.map(line=>line.speaker+':\n'+display(line,true)).join('\n\n')+'\n'
  if(options.format==='json')return JSON.stringify({title,messages},null,2)+'\n'
  if(options.format==='html')return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><title>'+html(title)+'</title><style>html{color-scheme:light dark}body{font:1rem/1.55 system-ui;max-width:45rem;margin:auto;padding:1rem;overflow-wrap:anywhere}h2{font-size:1rem;margin:2em 0 .5em}p{white-space:pre-wrap;margin:0}</style></head><body><h1>'+html(title)+'</h1>'+
    messages.map(line=>'<article><h2>'+html(line.speaker)+'</h2><p>'+html(display(line,true))+'</p></article>').join('\n')+'</body></html>\n'
  return '# '+prose(title)+'\n\n'+messages.map(line=>'## '+prose(line.speaker)+'\n\n'+markdown(display(line))).join('\n\n')+'\n'
}

// Refuse a partial export if paging restarts, stalls, or the active conversation changes.
export async function wholeChat(page:Page,older:(cursor:string)=>Promise<Page>,valid:()=>boolean){
  const seen=new Set<string>(), pages:Message[][]=[]
  for(;;){
    if(page.reset||!valid())throw Error('The conversation changed. Refresh before exporting.')
    pages.push(page.rows)
    if(!page.next)break
    if(seen.has(page.next))throw Error('Could not load the entire chat. Nothing was exported.')
    seen.add(page.next)
    page=await older(page.next)
  }
  const rows=new Map<string,Message>()
  for(const part of pages.reverse())for(const m of part)rows.set(m.id,m)
  return [...rows.values()]
}

// A Hermes chat keeps its revision until it changes. OpenClaw hands out a new one for every read, so there the
// newest messages have to match instead.
type Listed = { revision: number; generation: number; rows: Pick<Message, 'role' | 'text'>[] }
export function sameListedChat(before: Listed, after: Listed, claw: boolean) {
  if (before.generation !== after.generation) return false
  if (!claw) return before.revision === after.revision
  const mark = ({ rows }: Listed) => JSON.stringify([rows.length, rows.slice(-3).map((row) => [row.role, row.text])])
  return mark(before) === mark(after)
}
