const tag=/^\s*(?:graph|flowchart|sequenceDiagram|stateDiagram(?:-v2)?|classDiagram|erDiagram|pie|xychart(?:-beta)?)\b/i
export function canDraw(text:string) {
  const first=text.split(/\r?\n/).find(line=>line.trim()&&!line.trim().startsWith('%%'))||''
  return text.length>0&&text.length<=16000&&text.split('\n').length<=160&&tag.test(first)&&
    !/(?:%%\{|\b(?:click|href|style|linkStyle|classDef)\s|<\s*\/?\s*(?:script|style|svg|img|iframe)|javascript:|@import|url\s*\()/i.test(text)
}

export type DiagramColors={bg:string;fg:string;accent:string;line:string}
export function chartPie(input:string,colors:DiagramColors) {
  const escape=(s:string)=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  const lines=input.split(/\r?\n/).map(l=>l.trim()).filter(l=>l&&!l.startsWith('%%'))
  let title=lines.shift()!.replace(/^pie(?:\s+showData)?\s*(?:title\s+)?/i,'')
  if(!title&&lines[0]?.startsWith('title '))title=lines.shift()!.slice(6)
  const slices=lines.map(line=>{
    const match=/^"([^"]+)"\s*:\s*(\d+(?:\.\d+)?)\s*$/.exec(line)
    if(!match)throw Error('Invalid pie chart')
    return {label:match[1],value:Number(match[2])}
  })
  const total=slices.reduce((sum,s)=>sum+s.value,0)
  if(!Number.isFinite(total)||!total||slices.length>30||slices.some(s=>s.label.length>80))throw Error('Unsupported pie chart')
  const height=Math.max(244,68+slices.length*24)
  const width=Math.max(430,Math.max(...slices.map(s=>s.label.length))*9+336,title.length*10+42)
  const y=height/2+14
  let angle=0
  const elements=slices.map(({label,value},i)=>{
    const color='hsl('+Math.round((i*137.51+211)%360)+',64%,53%)'
    const fraction=value/total
    const circle='<circle cx="121" cy="'+y+'" r="48" transform="rotate('+(angle*360-90)+' 121 '+y+')" pathLength="1" stroke="'+color+'" stroke-width="96" stroke-dasharray="'+fraction+' 1" fill="none"/>'
    angle+=fraction
    const top=height/2+16+(i-slices.length/2)*24
    return circle+'<rect x="251" y="'+top+'" width="12" height="12" rx="3" fill="'+color+'"/><text x="272" y="'+(top+11)+'">'+escape(label)+' · '+value+' ('+Math.round(fraction*100)+'%)</text>'
  })
  return '<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+'" viewBox="0 0 '+width+' '+height+'"><rect width="100%" height="100%" fill="'+colors.bg+'"/><g font-family="Arial" font-size="14" fill="'+colors.fg+'"><text x="22" y="26" font-weight="bold">'+escape(title)+'</text>'+elements.join('')+'</g></svg>'
}

// Markdown also emits a code node at EOF for an unfinished fence. Only
// dispatch complete diagrams, including longer fences and quoted blocks.
export function closedDiagramFence(markdown: string, start?: number, end?: number) {
  if (start === undefined || end === undefined || end <= start) return false
  const raw = markdown.slice(start, end).trimEnd()
  const opening = /^\s*(`{3,}|~{3,})/.exec(raw)?.[1]
  const last = raw.slice(raw.lastIndexOf('\n') + 1).replace(/^[\s>]*/, '')
  return !!opening && last.startsWith(opening) && /^(`+|~+)$/.test(last)
}

// The iPhone's export: three times the drawn size, lowered until it fits 16 million pixels.
// A canvas side can't pass 16384 pixels here, which a very long chart could otherwise reach.
export function diagramScale(width: number, height: number) {
  return Math.min(3, Math.sqrt(16_000_000 / (width * height)), 16_384 / Math.max(width, height))
}
