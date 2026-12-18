import {hash,slug} from './identity'

// Hermes Agent uses lower-case profile IDs. A display title is independent
// of the stable handle used by the gateway, commands and room mentions.
const reserved=new Set(['default','hermes','sudo','tmp','test','root'])
export function handleIssue(id:string,taken:Iterable<string>){
 if(!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id))return 'Start with a letter or number. Use up to 64 lowercase letters, numbers, hyphens or underscores.'
 if(reserved.has(id))return 'This handle is reserved by Hermes.'
 for(const used of taken)if(used.toLowerCase()===id)return 'A Bot already has this handle. Choose a unique profile handle.'
}
export function suggestHandle(title:string,ids:string[],source?:string){
 const base=(source?.toLowerCase().replace(/[^a-z0-9_-]+/g,'-')||slug(title)||'bot-'+hash(title).toString(36)).slice(0,64)
 if(!source&&!handleIssue(base,ids))return base
 for(let i=2;i<=Math.max(99,ids.length+2);i++){
   const suffix='-'+i
   const candidate=base.slice(0,64-suffix.length)+suffix
   if(!handleIssue(candidate,ids))return candidate
 }
 return ''
}
