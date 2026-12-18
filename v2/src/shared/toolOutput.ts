export type OutputPage={text:string;offset:number;total?:number;next?:number}
export const outputPageSize=20000
export const outputLimit=8*1024*1024

// Server cursors are Unicode character offsets. Avoid cutting a surrogate
// pair, and do not expand several MiB into an array of one-character strings.
export function localPage(source:string,offset:number):OutputPage{
 let at=0,from=source.length,to=source.length
 for(let i=0;i<source.length;){
   if(at===offset)from=i
   if(at===offset+outputPageSize)to=i
   i+=source.codePointAt(i)!>65535?2:1
   at++
 }
 if(offset>at)throw Error('This page no longer exists. Reopen the step.')
 return {text:source.slice(from,to),offset,total:at,next:to<source.length?offset+outputPageSize:undefined}
}
