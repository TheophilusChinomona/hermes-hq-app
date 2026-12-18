export const ink={Red:'#f53d38',Yellow:'#fccc14',Blue:'#2485fa',Green:'#2ec759',White:'#ffffff',Black:'#14141a'}
export const tools=['Pen','Highlighter','Arrow','Box','Pin note'] as const
export type Ink=keyof typeof ink
export type Tool=typeof tools[number]
export type Point={x:number;y:number}
export type Mark={tool:Tool;color:Ink;points:Point[];note?:string}
export type PhotoEdits={marks:Mark[];before:Mark[][];after:Mark[][];note:string}
export const blank:PhotoEdits={marks:[],before:[],after:[],note:''}
export function coordinate(x:number,y:number){
  const clamp=(v:number)=>Number.isFinite(v)?Math.max(0,Math.min(v,1)):0
  return {x:clamp(x),y:clamp(y)}
}
export function revise(state:PhotoEdits,next:'undo'|'redo'|Mark[]):PhotoEdits{
  const {marks,before,after}=state
  if(next==='undo')return !before.length?state:{...state,marks:before.at(-1)!,before:before.slice(0,-1),after:[marks,...after]}
  if(next==='redo')return !after.length?state:{...state,marks:after[0],before:[...before,marks],after:after.slice(1)}
  return {...state,marks:next,before:[...before.slice(-49),marks],after:[]}
}
export function photoPrompt({note,marks}:PhotoEdits){
  const notes=marks.filter(m=>m.tool==='Pin note').map((m,i)=>m.note?.trim()?(i+1)+'. '+m.note.trim().replace(/\s+/g,' '):'').filter(Boolean)
  const action=marks.length?'Please edit the marked areas of this image.':'Please edit this image.'
  return [action,note.trim(),...notes].filter(Boolean).join('\n')
}
export function photoSize(width:number,height:number){
  const ratio=Math.min(1,4096/Math.max(width,height,1))
  return {width:Math.max(1,Math.round(width*ratio)),height:Math.max(1,Math.round(height*ratio))}
}
