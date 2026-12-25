import { uiText } from '../shared/localization'
import {useMemo,useState} from 'react'
import {ChevronDown,ClipboardCopy,FileDiff,FolderOpen} from 'lucide-react'
import {cardsFor,type Card} from '../shared/chatCards'
import {editLines,editTools} from '../shared/changedFiles'
import type {Message} from '../shared/types'
import {get,navigate,set,toast,useHQ} from '../store'
import {Button,copy,type Action} from './ui'
import './changedFiles.css'

function context(key:string){
  const s=get(),t=s.threads[key]
  if(!t||t.profile.startsWith('room:')||t.cachedAt||t.loading||s.recording||
      s.key!==key&&s.reply?.key!==key||s.workspace||s.modal)return
  return t
}
async function browse(key:string,changes:boolean,file?:string){
  const t=context(key)
  if(!t)return
  try{
    const chosen=await window.hq.call('folderOpen',{profile:t.profile,sid:t.sid,projectId:t.cwd&&t.sid||t.draftProject?.folder?undefined:t.draftProject?.id||t.projectId,
      ...(!t.sid&&t.draftProject?.folder&&{startAt:t.draftProject.key})})
    if(!chosen)return
    const now=context(key)
    if(!now||now.profile!==t.profile||now.sid!==t.sid||now.projectId!==t.projectId||now.draftProject?.id!==t.draftProject?.id||now.cwd!==t.cwd){
      await window.hq.call('folderClose',{grant:chosen.grant})
      return
    }
    set({quickFolder:{...chosen,jump:{changes,file,cwd:t.cwd}}})
    navigate('files',t.profile)
    if(get().workspace?.page!=='files'){
      set({quickFolder:undefined})
      await window.hq.call('folderClose',{grant:chosen.grant})
    }
  }catch(e){toast(e)}
}

export function folderActions(key:string):Action[]{
  return context(key)?[
    {label:uiText("Working folder…"),icon:FolderOpen,action:()=>void browse(key,false)},
    {label:uiText("File changes…"),icon:FileDiff,action:()=>void browse(key,true)},
  ]:[]
}

function Excerpt({body}:{body:string}){
  const {lines,more}=useMemo(()=>editLines(body),[body])
  if(!lines.length)return null
  return <pre className="change-sample" aria-label={uiText("Edit preview")} tabIndex={0}>{lines.map((line,i)=>
    <span key={i} className={line.kind}>{line.text+'\n'}</span>)}{more&&'…'}</pre>
}

export function InlineEdit({message}:{message:Message}){
  const visible=useHQ(s=>s.prefs.fileChanges!=='hidden'&&['bubbles','rows'].includes(s.prefs.toolLayout))
  if(!visible||!editTools.has(message.name||''))return null
  return <>{cardsFor(message).map((c,i)=>c.body?<Excerpt key={i} body={c.body}/>:null)}</>
}

function Counts({added,removed}:{added:number;removed:number}){
  if(!added&&!removed)return null
  return <span className="line-counts" aria-label={added+' added, '+removed+' removed'}>
    <span className="added">+{added}</span> <span className="removed">−{removed}</span>
  </span>
}

function Change({card,local,chatKey}:{card:Card;local:boolean;chatKey:string}){
  const stats=useMemo(()=>editLines(card.body||''),[card.body])
  const [full,show]=useState(false)
  return <div className="changed-path">
    <div className="change-line"><strong title={card.title}>{card.title}</strong>
      {(card.edits??0)>1&&<small>{card.edits} edits</small>}<Counts {...stats}/></div>
    {card.body&&(full?<pre className="change-sample" tabIndex={0} aria-label={uiText("Full file changes")}>{card.body}</pre>:<Excerpt body={card.body}/>)}
    {!card.body&&!!card.details.length&&<small>{card.details.join(' · ')}</small>}
    <div className="change-line">
      {card.body&&<button className="link" aria-expanded={full} onClick={()=>show(!full)}>{full?uiText("Show preview"):uiText("View changes")}</button>}
      {local&&card.title!=='Changes'&&<button className="link" aria-label={'Open current changes for '+card.title}
        onClick={()=>void browse(chatKey,true,card.title)}>{uiText("Open in Files…")}</button>}
      {card.body&&<Button label={'Copy changes for '+card.title} size={15} icon={ClipboardCopy} plain onClick={()=>void copy(card.body!)}/>}
    </div>
  </div>
}

export function ChangedFiles({cards,chatKey,source,linked}:{cards:Card[];chatKey:string;source:Pick<Message,'id'>;linked?:boolean}){
  const [all,reveal]=useState(false)
  const expanded=useHQ(s=>s.prefs.fileChanges==='expanded')
  const [open,show]=useState<boolean>()
  const local=useHQ(s=>!linked&&!s.threads[chatKey]?.profile.startsWith('room:')&&!s.threads[chatKey]?.cachedAt)
  const totals=useMemo(()=>cards.reduce((a,c)=>{
    const s=editLines(c.body||'')
    return {added:a.added+s.added,removed:a.removed+s.removed}
  },{added:0,removed:0}),[cards])
  return <div className="result-stack" data-mid={source.id}>
    <article className="changed-files" aria-label={uiText("Changed files")}>
      <button className="changes-toggle" aria-expanded={open??expanded} onClick={()=>show(!(open??expanded))}>
        <FileDiff size={15}/>{cards.length===1?'1 file changed':cards.length+' files changed'}<Counts {...totals}/><ChevronDown size={14}/>
      </button>
      {(open??expanded)&&<>
        {(all?cards:cards.slice(0,5)).map((card,i)=><Change key={card.title+i} card={card} local={local} chatKey={chatKey}/>)}
        <div className="change-line">
          {cards.length>5&&<button className="link" onClick={()=>reveal(!all)}>{all?uiText("Show fewer files"):'Show all '+cards.length+' files'}</button>}
          {local&&<button className="secondary" onClick={()=>void browse(chatKey,true)}><FolderOpen size={14}/>{uiText("All current changes…")}</button>}
        </div>
      </>}
    </article>
  </div>
}
