// Pull math out before Markdown consumes TeX escapes and underscores. Only
// inserted inline code spans can resolve to a formula in this one message.
export type Formula={tex:string;block:boolean;source:string}
export function extractMath(text:string){
  const formulas=new Map<string,Formula>()
  if(!/[\\$]/.test(text)||text.length>512000)return {formulas,text}
  let prefix='\uE001math'
  while(text.includes(prefix))prefix+='_'
  let output='',from=0,fence='',inline=''
  for(let i=0;i<text.length&&formulas.size<128;i++){
    const c=text[i]
    if(i===0||text[i-1]==='\n'){
      const start=/^ {0,3}(`{3,}|~{3,})/.exec(text.slice(i,i+96))?.[1]
      if(start){
        if(!fence)fence=start
        else if(start.startsWith(fence))fence=''
        inline=''
        const newline=text.indexOf('\n',i)
        if(newline<0)break
        i=newline;continue
      }
    }
    if(fence)continue
    if(c==='`'){
      let j=i
      while(text[j]==='`')j++
      const ticks=text.slice(i,j)
      if(inline===ticks)inline=''
      else if(!inline)inline=ticks
      i=j-1;continue
    }
    if(c==='\n'&&text[i+1]==='\n')inline=''
    if(inline)continue
    const slash=c==='\\', next=text[i+1]
    const block=slash?next==='[':c==='$'&&next==='$'
    if(slash&&!block&&next!=='('){i++;continue}
    if(!slash&&c!=='$')continue
    const single=!block&&!slash
    const n=single?1:2
    const close=slash?block?'\\]':'\\)':block?'$$':'$'
    const begin=i+n
    const start=text[begin]||''
    if(!slash && (single?/\s/.test(start):/[$,.;:)!?]/.test(start)||('-–—'.includes(start)&&text[begin+1]==='$'))){
      i+=n-1;continue
    }
    const max=single?200:2000
    let end=begin
    while(end<text.length&&end-begin<=max&&!text.startsWith(close,end)){
      if(text[end]==='\n'&&(!block||text[end+1]==='\n'))break
      if(text[end]==='`')break
      end+=text[end]==='\\'?2:1
    }
    if(end-begin>max||!text.startsWith(close,end)){i+=n-1;continue}
    const tex=text.slice(begin,end)
    if(!tex.trim()||(single&&(!/[\\^_={}]/.test(tex)||/\s$/.test(tex)||/\d/.test(text[end+1]||''))))continue
    const token=prefix+formulas.size+'\uE002'
    const finish=end+close.length
    formulas.set(token,{tex,block,source:text.slice(i,finish)})
    output+=text.slice(from,i)+'`'+token+'`'
    from=finish;i=finish-1
  }
  return {formulas,text:formulas.size?output+text.slice(from):text}
}
