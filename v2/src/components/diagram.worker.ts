import {renderMermaidSVG} from 'beautiful-mermaid'
import {canDraw,chartPie,type DiagramColors} from '../shared/diagram'

// A diagram is untrusted message data. Keep layout off the renderer thread,
// never insert the result into the page DOM, and never request remote fonts.
self.onmessage=({data:{source,colors}}:MessageEvent<{source:string;colors:DiagramColors}>)=>{
  try{
    if(!canDraw(source))throw Error()
    const markup= /^\s*pie\b/i.test(source)?chartPie(source,colors):
      renderMermaidSVG(source,{...colors,padding:22,font:'Arial',interactive:false})
    const svg=markup.replace(/@import[^;\n]*(?:;[^\n]*)?/g,'')
    if(svg.length>2e6||/<(?:script|image|foreignObject|a|iframe|object)\b|\b(?:on\w+|href)\s*=|url\((?!#)/i.test(svg))throw Error()
    self.postMessage(svg)
  }catch{self.postMessage('')}
}
