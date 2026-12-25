import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {ArrowLeft} from 'lucide-react'
import {openWebLink} from '../store'
import type {FilePreview} from '../shared/types'
import {errorText} from '../shared/identity'
import {copy} from './ui'

type Page=FilePreview&{path?:string;fragment?:string}
function heading(text:string){
  return text.toLocaleLowerCase().trim().replace(/[^\p{L}\p{N}\p{M}\s_-]/gu,'').replace(/\s+/g,'-')
}
type Props = {
  root: Page
  dirty: boolean
  changed: (value?: Page) => void
  busy: boolean
  wait: (value: boolean) => void
}

export function NoteReader({root,dirty,changed,busy,wait}:Props){
  const [stack,store]=useState<Page[]>([])
  const current=stack.at(-1)??root
  const [raw,toggle]=useState(false)
  const [problem,fail]=useState('')
  const [titles,show]=useState<string[]>([])
  const content=useRef<HTMLElement>(null)
  const held=useRef(new Set<string>())
  const alive=useRef(true)
  function release(token?:string){
    if(token){
      held.current.delete(token)
      void window.hq.call('fileRelease',{token}).catch(()=>{})
    }
  }
  useEffect(()=>{
    alive.current=true
    return ()=>{alive.current=false;for(const id of held.current)release(id)}
  },[])
  function headers(){
    return Array.from(content.current?.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6')??[])
  }
  function jump(to:string|number){
    const list=headers()
    let element:HTMLElement|undefined
    if(typeof to==='number')element=list[to]
    else{
      let id=to
      try{id=decodeURIComponent(to)}catch{/* compare literal fragment */}
      const counts=new Map<string,number>()
      element=list.find(h=>{
        const base=heading(h.textContent||'')
        const count=counts.get(base)??0
        counts.set(base,count+1)
        return (count?base+'-'+count:base)===heading(id)
      })
    }
    if(!element){fail('This heading is missing from the note.');return}
    fail('')
    element.tabIndex=-1
    element.focus({preventScroll:true})
    element.scrollIntoView({block:'nearest'})
  }
  useLayoutEffect(()=>{
    if(!raw){
      show(headers().map(h=>h.textContent||'Untitled'))
      if(current.fragment)jump(current.fragment)
      else content.current?.scrollIntoView({block:'nearest'})
    }
  },[raw,current])
  function back(){
    if(dirty||busy)return
    release(current.sourceId)
    changed(stack.at(-2))
    store(old=>old.slice(0,-1))
    toggle(false)
    fail('')
  }
  async function open(href:string){
    if(busy)return
    if(/^https?:\/\//i.test(href)){openWebLink(href);return}
    if(href.startsWith('#'))return jump(href.slice(1))
    if(dirty){fail('Finish your question before opening another note.');return}
    if(stack.length>=24||!current.sourceId){fail('Return to the original file before following this link.');return}
    wait(true)
    fail('')
    try{
      const result=await window.hq.call('linkedNote',{token:current.sourceId,href})
      if(!alive.current){release(result.sourceId);return}
      if(result.sourceId)held.current.add(result.sourceId)
      const page={...result,fragment:href.split('#')[1]}
      store(old=>[...old,page])
      changed(page)
    }catch(e){if(alive.current)fail(errorText(e))}
    finally{if(alive.current)wait(false)}
  }
  const blocked = (href: string) => dirty && !/^(?:https?:\/\/|#)/i.test(href)
  return <div className="file-note">
    <div className="file-tools">
      {!!stack.length&&<button className="secondary" disabled={busy||dirty} onClick={back}><ArrowLeft size={15}/>{uiText("Back to note")}</button>}
      {!raw&&!!titles.length&&<select className="field" aria-label={uiText("Jump to heading")} value="" onChange={e=>jump(Number(e.target.value))}>
        <option value="" disabled>{uiText("Jump to heading")}</option>
        {titles.map((title,i)=><option key={i} value={i}>{title}</option>)}
      </select>}
      <button className="secondary" disabled={busy} onClick={()=>toggle(!raw)}>{raw?uiText("Show note"):uiText("Show text")}</button>
      <button className="secondary" onClick={()=>void copy(current.data||'')}>{uiText("Copy note")}</button>
    </div>
    {problem&&<p className="error" role="alert">{errorWords(problem)}</p>}
    {raw?<pre>{current.data}</pre>:<article className="markdown" ref={content}>
      <Markdown skipHtml remarkPlugins={[remarkGfm]} components={{
        a:({href,children})=>href?<button className="link" disabled={busy||blocked(href)}
          title={blocked(href)?'Add your question to the draft or clear it before opening another note.':undefined}
          onClick={()=>void open(href)}>{children}</button>:<>{children}</>,
        img:({alt})=><span>{alt||uiText("Image")}</span>
      }}>{current.data||''}</Markdown>
    </article>}
  </div>
}
