// Accept the declarative attribute or a single literal call. The document
// never gets a script runtime, a gateway, a file capability or an IPC bridge.
export function tileIntent(attribute:string|null,handler:string|null):{text:string;refresh?:boolean}|undefined{
  let text=attribute?.trim()||''
  if(attribute===null&&handler){
    const literal=/^\s*(?:return\s+)?(?:window\.)?hermes\.(send|refresh)\(\s*(?:(["'])(.*?)\2)?\s*\)\s*;?\s*$/i.exec(handler)
    if(!literal)return
    if(literal[1].toLowerCase()==='refresh'&&!literal[2])return {text:'',refresh:true}
    if(literal[1].toLowerCase()!=='send'||!literal[3]||literal[3].includes(literal[2])||literal[3].includes('\\'))return
    text=literal[3].trim()
  }
  if(!text||[...text].length>500||/[\p{Cf}\x00-\x08\x0b-\x1f\x7f]/u.test(text))return
  for(const line of text.split('\n')){
    if(/^\s*(?:\/|\[(?:hermes hq |system[:\]]|system note:|runtime note:|tool(?: result)?:|developer:|assistant:))/i.test(line)||
      /(?:^|\s)@(?:file|image|folder|url):/i.test(line))return
  }
  return {text}
}
