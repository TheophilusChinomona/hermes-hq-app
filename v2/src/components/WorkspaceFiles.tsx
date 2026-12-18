import { placeTone } from '../icons/catalog'
import { useEffect,useMemo, useState } from 'react'
import { File, FileImage, FileText, Film, Folder, FolderOpen, Search, X,RefreshCw,Link,LayoutGrid,List } from 'lucide-react'
import { errorText, keyFor } from '../shared/identity'
import {PinnedFiles} from './ArtifactPins'
import {collectArtifacts,groupArtifacts,type ArtifactResult,type ArtifactRecord} from '../shared/artifacts'
import type { Attachment, Bot, Thread, FolderGrant } from '../shared/types'
import {set, earlier, loadChat, showFile, useHQ } from '../store'
import { formatBytes } from './Message'
import { Button, Feedback, Row, Section, Select, Spinner } from './ui'
import { BrowseFolder, FolderBrowser } from './FolderBrowser'
import './workspace-files.css'

const icons = { Documents: FileText, Images: FileImage, Media: Film, Folders: Folder,Links:Link, Other: File }
function kind(file: Attachment): keyof typeof icons {
  if(file.mime==='text/uri-list')return 'Links'
  if (file.mime === 'inode/directory') return 'Folders'
  if (file.mime.startsWith('image/')) return 'Images'
  if (/^(video|audio)\//.test(file.mime)) return 'Media'
  if (/^text\/|^application\/(pdf|json)/.test(file.mime) || /\.(docx?|xlsx?|pptx?|rtf)$/i.test(file.name))
    return 'Documents'
  return 'Other'
}

function useIndex(profiles:string[],force:number,offline:boolean){
  const id=JSON.stringify(profiles)
  const [progress,update]=useState<{id:string;results:ArtifactResult[];pending:number;errors:string[]}>({id:'',results:[],pending:0,errors:[]})
  useEffect(()=>{
    let active=true
    const waiting=[...profiles]
    let pending=waiting.length
    const results=new Map<string,ArtifactResult>(),errors:string[]=[]
    const draw=()=>{if(active)update({id,pending,results:[...results.values()],errors:[...errors]})}
    draw()
    const next=async()=>{
      while(active&&waiting.length){
        const profile=waiting.shift()!
        try{
          const cache=await window.hq.call('artifactList',{profile,cacheOnly:true})
          if(!active)return
          if(cache.items.length){results.set(profile,cache);draw()}
          if(!offline){
            const found=await window.hq.call('artifactList',{profile,force:force>0})
            if(!active)return
            results.set(profile,found)
            if(found.warning)errors.push(profile+' · '+found.warning)
            if(found.failed)errors.push(profile+' · '+found.failed+(found.failed===1?' chat could not load.':' chats could not load.'))
          }
        }catch(e){errors.push(profile+' · '+errorText(e))}
        pending--
        draw()
      }
    }
    for(let i=0;i<Math.min(profiles.length,3);i++)void next()
    return ()=>{active=false}
  },[id,force,offline])
  return progress.id===id?progress:{id,results:[],errors:[],pending:profiles.length}
}

// A loaded thread may have only the last history page. Prefer the complete
// scan for counts but retain a new attachment that arrived during the scan.
function combine(index:ArtifactResult[],profiles:Set<string>,threads:Record<string,Thread>,bot:Bot,current:Thread,scope:string){
  const records=new Map<string,ArtifactRecord>()
  const recordKey=(row:ArtifactRecord)=>JSON.stringify([row.profile,row.sid,row.file.path||row.file.id])
  for(const group of index)for(const item of group.items){
    if(!profiles.has(item.profile))continue
    const ref={profile:item.profile,sid:item.sid,path:item.file.path!}
    records.set(recordKey(item),{...item,file:{...item.file,indexed:ref}})
  }
  for(const [key,thread] of Object.entries(threads)){
    if(!profiles.has(thread.profile)||scope==='current'&&thread!==current||thread.archived)continue
    const sid=thread.sid||thread.storedId||''
    const title=thread===current?'Current chat':key===keyFor(thread.profile)?'Main chat':thread.title||'Untitled chat'
    const source={profile:thread.profile,sid,title,time:0}
    if(bot.members){
      // A room never grants access to file paths in someone else's Markdown.
      for(const m of thread.rows){
        if(m.delivery||!['user','assistant'].includes(m.role))continue
        for(const file of m.files??[]){
          if(!file.roomFile||'room:'+file.roomFile.room_id!==bot.id)continue
          const row={...source,file,author:m.author||(m.role==='user'?'You':bot.name),time:m.time,count:1}
          const ref=recordKey(row)
          records.set(ref,{...row,count:(records.get(ref)?.count??0)+1})
        }
      }
      continue
    }
    for(const item of collectArtifacts(source,thread.rows)){
      const k=recordKey(item),previous=records.get(k)
      records.set(k,previous?{...previous,title,time:Math.max(item.time,previous.time),count:Math.max(previous.count,item.count)}:item)
    }
  }
  return groupArtifacts([...records.values()])
}

export default function WorkspaceFiles({ bot, t }: { bot: Bot; t: Thread }) {
  const threads = useHQ((s) => s.threads)
  const key = useHQ((s) => s.key)
  const [showHidden, reveal] = useState(false)
  const { language, timezone, hiddenArtifacts } = useHQ((s) => s.prefs)
  const [folder, choose] = useState<FolderGrant>()
  const granted=useHQ(s=>s.quickFolder)
  useEffect(()=>{
    if(granted && granted.profile===bot.id){choose(granted);set({quickFolder:undefined})}
  },[granted,bot.id])
  const [scope, setScope] = useState('all')
  const [days,period]=useState('all')
  const [force,refresh]=useState(0)
  const [grid,layout]=useState(false)
  const [limit,extend]=useState(100)
  const offline=useHQ(s=>s.status==='offline')
  const bots=useHQ(s=>s.bots)
  const [type, setType] = useState('all')
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const date = useMemo(
    () =>
      new Intl.DateTimeFormat(language || undefined, {
        timeZone: timezone || undefined,
        dateStyle: 'medium',
      }),
    [language, timezone],
  )
  const active = t.profile === bot.id && threads[key] === t
  const owners=useMemo(()=>new Map(bots.filter(b=>!b.members&&!b.hidden||b.id===bot.id).map(b=>[b.id,b])),[bot.id,bots])
  const profiles=useMemo(()=>new Set(scope==='account'&&!bot.members?[...owners.keys()]:[bot.id]),[owners,scope,bot])
  const index=useIndex(bot.members||scope==='current'?[]:[...profiles],force,offline)
  const files=useMemo(()=>combine(index.results,profiles,threads,bot,t,active?scope:'all'),[index.results,profiles,threads,bot,t,active,scope])
  const q=query.trim().toLocaleLowerCase()
  const hiddenSet=useMemo(()=>new Set(hiddenArtifacts),[hiddenArtifacts])
  const hidden=files.filter(row=>hiddenSet.has(row.identity))
  const cutoff=days==='all'?0:Date.now()-Number(days)*86400000
  const matches=files.filter(({file,title,author,profile,identity,time,sources})=>
    hiddenSet.has(identity)===showHidden&&time>=cutoff&&
    (type==='all'||type===kind(file))&&
    (!grid||['Images','Media'].includes(kind(file)))&&
    (!q||[file.name,title,author,owners.get(profile)?.name,...sources.map(s=>s.title)].some(v=>v?.toLocaleLowerCase().includes(q))))
  const filtered=!!q||type!=='all'||days!=='all'||grid
  function open(row:typeof matches[number]){
    const {file,profile,sid,identity,sources}=row
    showFile(file,{profile,sid,identity,sources})
  }
  useEffect(()=>extend(100),[q,scope,days,type,grid,showHidden])
  useEffect(()=>{if(scope==='current'&&!active)setScope('all')},[scope,active])

  async function more() {
    setBusy(true)
    setError('')
    try {
      await earlier(key)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  if (folder && !bot.members && folder.profile === bot.id)
    return (
      <div className="workspace-files">
        <FolderBrowser source={folder} back={() => choose(undefined)} />
      </div>
    )
  return (
    <div className="workspace-files">
      <div className="file-filters">
        <label className="search-field">
          <Search size={16} />
          <input
            type="search"
            aria-label="Search files"
            placeholder="Search files"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && <Button label="Clear search" icon={X} plain size={15} onClick={() => setQuery('')} />}
        </label>
        {!bot.members && (
          <Select
            label="File scope"
            value={scope}
            change={setScope}
            options={[
              ['all', 'All chats'],
              ['account','All Bots'],
              ...(active?[['current','Current chat'] as [string,string]]:[]),
            ]}
          />
        )}
        <Select
          label="File type"
          value={type}
          change={value=>{setType(value);if(!['all','Images','Media'].includes(value))layout(false)}}
          options={[['all', 'All types'], ...Object.keys(icons)]}
        />
        <Select label="File date" value={days} change={period} options={[['all','Any date'],['1','Last 24 hours'],['7','Last 7 days'],['30','Last 30 days'],['365','Last year']]}/>
        <Button plain icon={grid?List:LayoutGrid} label={grid?'Show file list':'Show media gallery'} onClick={()=>{if(!grid&&!['all','Images','Media'].includes(type))setType('all');layout(!grid)}}/>
        {!bot.members&&scope!=='current'&&<Button plain data-page-refresh label="Refresh file index" icon={RefreshCw} disabled={offline||!!index.pending} onClick={()=>refresh(v=>v+1)}/>}
        {!bot.members && (
          <BrowseFolder profile={bot.id} sid={active ? t.sid : undefined} choose={choose} />
        )}
      </div>
      {index.pending>0&&<p role="status" className="hint">Checking saved chats… {profiles.size>1&&<>{profiles.size-index.pending} of {profiles.size} Bots</>}</p>}
      {offline&&index.results.length>0&&<p className="hint">Offline · Showing the last saved index.</p>}
      {index.errors.length>0&&<div className="hint" role="alert">{index.errors.join(' · ')}</div>}
      {(!!hidden.length || showHidden) && (
        <button className="earlier" onClick={() => reveal(!showHidden)}>
          {showHidden ? 'Show visible files' : 'Hidden files (' + hidden.length + ')'}
        </button>
      )}
      {active && <Feedback loading={!!t.loading} error={t.error} reload={() => void loadChat(key)} />}
      {!bot.members && !showHidden && !grid && days==='all' && scope==='all' && <PinnedFiles profile={bot.id} query={q} type={type} kind={kind}/>}
      {matches.length>0?<>
        {grid?<div className="media-shelf" role="group" aria-label="Media gallery">
          {matches.slice(0,limit).map(row=>{
            const Icon=icons[kind(row.file)]
            return <button key={row.identity} onClick={()=>open(row)}>
              {row.file.url?.startsWith('data:image/')?<img alt="" src={row.file.url}/>:<Icon size={32}/>}
              <span className="ellipsis">{row.file.name}</span>
              <small className="ellipsis">{owners.get(row.profile)?.name} · {row.time?date.format(row.time):row.title}</small>
            </button>
          })}
        </div>:<Section title={<span role="status">{matches.length===1?'1 file':matches.length+' files'}</span>} action={<span>Newest first</span>}>
          {matches.slice(0,limit).map(row=>{
            const {file,time,title,author,count,identity,profile}=row
            const owner=owners.get(profile)?.name||profile
            return <Row key={identity} icon={icons[kind(file)]} action={()=>open(row)}
              detail={<span className="ellipsis">{[scope==='account'&&author&&owner!==author&&owner,
                author||owner,count>1&&count+' mentions',!bot.members&&scope!=='current'&&title,file.bytes>0&&formatBytes(file.bytes)]
                .filter(Boolean).join(' · ')}</span>}
              right={time>0?<small>{date.format(time)}</small>:undefined}>
              <span className="ellipsis" title={file.name}>{file.name}</span>
            </Row>
          })}
        </Section>}
        {matches.length>limit&&<button className="earlier" onClick={()=>extend(v=>v+100)}>Show more files</button>}
        </>: (
        !index.pending&&!(active && (t.loading || t.error)) && (
          <div className="library-empty" role="status">
            <FolderOpen size={30} data-hq-tone={placeTone('files')} />
            <h3>{filtered ? 'No matching files' : 'No files yet'}</h3>
            <p>
              {filtered
                ? 'Try another file name or file type.'
                : bot.members
                  ? 'Files shared in this group will appear here.'
                  : scope === 'current'
                    ? 'Files shared in this conversation will appear here.'
                    : scope==='account'?'Files shared in your saved chats will appear here.':'Files from chats with ' + bot.name + ' will appear here.'}
            </p>
            {filtered && (
              <button
                className="secondary"
                onClick={() => {
                  setQuery('')
                  setType('all')
                  period('all')
                  layout(false)
                }}
              >
                Clear filters
              </button>
            )}
          </div>
        )
      )}
      {active && scope==='current' &&
        t.next &&
        (error ? (
          <Feedback loading={false} error={error} reload={more} />
        ) : (
          <button className="earlier" disabled={busy || t.loading} onClick={() => void more()}>
            {busy ? <Spinner /> : 'Load earlier messages in this chat'}
          </button>
        ))}
    </div>
  )
}
