// Links use the native @url reference grammar and travel with the turn. They
// never request an upload grant or a preview while the user is still editing.
const bare = /^(?:(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}|(?:\d{1,3}\.){3}\d{1,3})(?::\d{1,5})?$/i
const scheme = /^https?:\/\/[^/?#]/i
export function draftURL(value:unknown) {
 if(typeof value!=='string')return
 const t=value.trim()
 if(!t || t.length>8192 || /[\u0000-\u001f\u007f\\]/.test(t))return
 const url=scheme.test(t)?t:!/\s/.test(t)&&bare.test(t.split(/[/#?]/,1)[0])?'https://'+t:undefined
 if(!url || /@/.test(url.split('://')[1]?.split(/[/#?]/,1)[0]??''))return
 try{
   const u=new URL(url)
   if(!u.username && !u.password && u.hostname && !['`','"',"'"].every(s=>url.includes(s)))return url
 }catch{ /* Not a complete HTTP address. */ }
}

export function uniqueLinks(values:unknown):string[]{
 if(!Array.isArray(values)||values.length>50)throw Error('Attach up to 50 links per message.')
 const links=new Map<string,string>()
 for(const value of values){
   const url=draftURL(value)
   if(!url)throw Error('Enter a web address without a username or password.')
   const id=new URL(url).href
   if(!links.has(id)) links.set(id,url)
 }
 return [...links.values()]
}
export const shortLink=(url:string)=>url.replace(/^https?:\/\//i,'')
export function linkRef(url:string){
 if(!/[\s()[\]{}<>"'`]/.test(url))return '@url:'+url
 const quote=['`','"',"'"].find(c=>!url.includes(c))
 if(!quote)throw Error('Use an encoded URL for this address.')
 return '@url:'+quote+url+quote
}
export function withLinks(text:string,links?:string[]){
 if(!links?.length)return text
 const seen=new Set(splitLinks(text).links.map(url=>new URL(url).href))
 const refs=uniqueLinks(links).filter(url=>!seen.has(new URL(url).href)).map(linkRef)
 return [refs.join('\n'),text].filter(Boolean).join('\n\n')
}
// Consume only well-formed, stand-alone reference lines on the boundary.
// Literal text, malformed links and fenced examples stay byte-for-byte intact.
export function splitLinks(text:string){
 if(!text.includes('@url:'))return {text,links:[] as string[]}
 const lines=text.split('\n')
 const read=(line:string)=>{
   if(!line?.startsWith('@url:'))return
   const value=line.slice(5).trimEnd()
   const url=draftURL(['`','"',"'"].includes(value[0]) && value.at(-1)===value[0]?value.slice(1,-1):value)
   if(url && linkRef(url)===line.trimEnd())return url
 }
 let i=0,j=lines.length
 const start:string[]=[],end:string[]=[]
 while(i<j && start.length<50){
   const url=read(lines[i])
   if(!url)break
   start.push(url);i++
 }
 while(j>i && end.length+start.length<50){
   const url=read(lines[j-1])
   if(!url)break
   end.push(url);j--
 }
 if(i>0 && lines[i]==='')i++
 if(j<lines.length && lines[j-1]==='')j--
 const links=uniqueLinks([...start,...end.reverse()])
 return {text:links.length?lines.slice(i,j).join('\n'):text,links}
}
