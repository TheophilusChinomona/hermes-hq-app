// Require a recognizable service and delivery structure. Nothing from an
// ordinary sentence, quoted example, or partial provider stream becomes a
// destination. Keep each bit of surrounding commentary at its original place.
type Data=Record<string, string | boolean>
export type AlertBlock = {fields:Data; before:string; after:string}
const known = ['Slack','Discord','Teams','Microsoft Teams','Gmail','Email','Outlook','iMessage','Messages','Signal','Telegram','WhatsApp','Messenger','LinkedIn','Voicemail','GitHub','GitLab','Linear','Jira','Calendar','Google Calendar','Sentry','PagerDuty','Vercel','Stripe','Zoom','Notion','Figma','Asana','Zendesk','Intercom','Shopify','Front']
const services = known.join('|')
const structured = new RegExp('^(?:New |Unread )?('+services+')(?: (?:message|mention|notification|DM|direct message|email|alert|reply|review requested|dispute|deploy failed|incident|event|invitation|update))?(?: from |[ ]*[-—:][ ]*|$)(.*)$','i')
const boxed = new RegExp('^\\[('+services+')\\][ \\t]+(.+)$','i')
const natural = new RegExp('^(.{1,90}?) (?:mentioned you|sent you a message|messaged you|replied)(?: in (.{1,90}?))? on ('+services+')[:.]?$','i')
const signature=/^(?:[^\p{L}\p{N}\[\x60*>\n-]{0,8})?(?:[-•]\s+)?/u
const linkPattern=/(?:\[[^\]\n]{1,80}\]\()?(https?:\/\/[^\s<>)]+)\)?/
const fields:Record<string,string>={from:'from',sender:'from',to:'to',where:'where',channel:'where',time:'when',when:'when',subject:'subject',workspace:'workspace',severity:'severity',priority:'priority',location:'location',title:'title',body:'body',message:'body'}
function plain(line:string) {return line.trim().replace(signature,'').replace(/\*{1,2}|`/g,'').trim()}
function header(value:string) {
  if (/^(?:>| {4}|\t)/.test(value))return
  const text=plain(value)
  const who=natural.exec(text)
  if(who)return {app:who[3],from:who[1],where:who[2]||''}
  const meeting=/^Meeting in (\d{1,3} (?:min(?:ute)?s?|hours?))\s*[-—:]\s*(.+)$/i.exec(text)
  if(meeting)return {app:'Calendar',title:meeting[2],when:'In '+meeting[1],read_only:true}
  const match=boxed.exec(text) || structured.exec(text)
  if(!match){
    const anchored=/^\s*[-•]?\s*\*\*([^*\n]{2,80})\*\*\s+(asked|posted|requested|mentioned|shared|is waiting|sent)\b(.*)$/i.exec(value)
    const url=linkPattern.exec(value)?.[1]
    if (anchored && url && /^https:\/\/[a-z0-9-]+\.slack\.com\/archives\//i.test(url)) return {app:'Slack',from:anchored[1],body:(anchored[2]+anchored[3]).replace(linkPattern,'').trim(),url}
    return
  }
  const service=known.find(s=>s.toLowerCase()===match[1].toLowerCase())||match[1]
  const info:Data={app:service}
  if(/^(GitHub|GitLab|Calendar|Sentry|Vercel|Stripe|PagerDuty)$/i.test(service)) {
    info.title=match[2] || text
    info.read_only=true
    if(/failed|incident/i.test(text))info.severity='Failed'
    return info
  }
  const rest=match[2]
  const sender=/^([^:()\n]{1,120}?)(?: in ([^:()\n]{1,120}?))?(?:\s*\(([^()\n]{1,80})\))?(?::\s*(.+))?$/.exec(rest)
  if(sender) {
    info.from=sender[1].trim()
    if(sender[2])info.where=sender[2].trim()
    if(sender[3])info.when=sender[3].trim()
    if(sender[4])info.body=sender[4].trim()
  }
  return info
}

export function alertText(text:string):AlertBlock[] {
  if(text.length>16000 || !text || /```|~~~|^(?:example|sample|template|e\.g\.)\b/im.test(text))return []
  const rows=text.split('\n')
  if(rows.length>180 || rows.some(r=>r.length>2600))return []
  const out:AlertBlock[]=[]
  let at=0
  const trim=(v:string)=>v.trim().replace(/^(?:-{3,}\n)+|(?:\n-{3,})+$/g,'').trim()
  for(let i=0;i<rows.length;i++){
    const head=header(rows[i])
    if(!head)continue
    const obj:Data={}
    Object.assign(obj,head)
    if(out.length===6)return []
    const body:string[]=[]
    let j=i+1
    for(;j<rows.length;j++){
      const line=rows[j].trim()
      if(!line || /^---+$/.test(line) || header(rows[j]))break
      const pair=/^([a-z]{2,12}):\s*(.+)$/i.exec(plain(line))
      const key=pair && fields[pair[1].toLowerCase()]
      if(pair && key && Object.hasOwn(fields,pair[1].toLowerCase())) {
        obj[key]=pair[2].trim()
        continue
      }
      const link=linkPattern.exec(line)
      if(link && link[0]===line) {obj.url=link[1];continue}
      if(line.startsWith('>') || obj.read_only)body.push(line.replace(/^>\s?/,''))
      else break
    }
    if(body.length)obj.body=[obj.body,...body].filter(Boolean).join('\n')
    if(!obj.body || !(obj.title || obj.from || obj.where))continue
    out.push({fields:obj,before:trim(rows.slice(at,i).join('\n')),after:''})
    at=j
    i=j-1
  }
  if(out.length)out[out.length-1].after=trim(rows.slice(at).join('\n'))
  return out
}
