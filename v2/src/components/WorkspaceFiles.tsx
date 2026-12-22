import { uiText } from '../shared/localization'
import { PageActionField } from './PageActionField'
import { conversationFrame, threadList } from '../threadViews'
import { placeTone } from '../icons/catalog'
import { useEffect,useMemo, useRef, useState } from 'react'
import { File, FileImage, FileText, Film, Folder, FolderOpen, Search, X,RefreshCw,Link,LayoutGrid,List } from 'lucide-react'
import { errorText, keyFor } from '../shared/identity'
import {PinnedFiles} from './ArtifactPins'
import {generatedImage} from '../shared/generatedImage'
import {DIRECTORY_CONCURRENCY} from '../sessionReads'
import {fileLinks} from '../shared/messages'
import {groupArtifacts,type ArtifactResult,type ArtifactRecord,type ArtifactSource} from '../shared/artifacts'
import { useUtilityIndex } from './useUtilityIndex'
import type { Hit } from './utilityIndex'
import type { Attachment, Bot, Thread, FolderGrant } from '../shared/types'
import {get, set, earlier, loadChat, showFile, useHQ } from '../store'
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
    const results=new Map<string,ArtifactResult>(),errors:string[]=[]
    let pending=profiles.length
    const draw=()=>{if(active)update({id,pending,results:[...results.values()],errors:[...errors]})}
    draw()
    if(!profiles.length)return ()=>{active=false}
    const width=Math.min(profiles.length,DIRECTORY_CONCURRENCY)
    const runPool=async (task:(profile:string)=>Promise<void>)=>{
      const waiting=[...profiles]
      const worker=async()=>{
        while(active&&waiting.length){
          const profile=waiting.shift()!
          await task(profile)
        }
      }
      await Promise.all(Array.from({length:width},worker))
    }
    void (async()=>{
      // Phase 1: surface all cached indexes before any profile waits on network scans.
      await runPool(async profile=>{
        try{
          const cache=await window.hq.call('artifactList',{profile,cacheOnly:true})
          if(!active)return
          if(cache.items.length){results.set(profile,cache);draw()}
        }catch{/* Network pass below reports profile errors. */}
      })
      if(!active)return
      if(offline){
        pending=0
        draw()
        return
      }
      // Phase 2: refresh from the gateway with bounded concurrency.
      await runPool(async profile=>{
        try{
          const found=await window.hq.call('artifactList',{profile,force:force>0})
          if(!active)return
          results.set(profile,found)
          if(found.warning)errors.push(profile+' · '+found.warning)
          if(found.failed)errors.push(profile+' · '+found.failed+(found.failed===1?' chat could not load.':' chats could not load.'))
        }catch(e){if(active)errors.push(profile+' · '+errorText(e))}
        pending--
        draw()
      })
    })()
    return ()=>{active=false}
  },[id,force,offline])
  return progress.id===id?progress:{id,results:[],errors:[],pending:profiles.length}
}

// A loaded thread may have only the last history page. Prefer the complete
// scan for counts but retain a new attachment that arrived during the scan.
function combine(
  index: ArtifactResult[],
  profiles: Set<string>,
  chats: ArtifactSource[],
  hits: Hit[][],
  bot: Bot,
) {
  const records = new Map<string, ArtifactRecord>()
  const recordKey = (row: ArtifactRecord) =>
    JSON.stringify([row.profile, row.sid, row.file.path || row.file.id])
  for (const group of index)
    for (const item of group.items) {
      if (bot.members || !profiles.has(group.profile) || item.profile !== group.profile || !item.file.path)
        continue
      const ref = { profile: item.profile, sid: item.sid, path: item.file.path }
      records.set(recordKey(item), { ...item, file: { ...item.file, indexed: ref } })
    }
  chats.forEach((source, i) => {
    const local = new Map<string, ArtifactRecord>()
    for (const { message, files } of hits[i])
      for (const file of files) {
        if (bot.members && (!file.roomFile || 'room:' + file.roomFile.room_id !== bot.id)) continue
        const path = file.path || file.id
        const previous = local.get(path)
        const time = message.time || source.time
        const count = (previous?.count ?? 0) + 1
        if (previous && previous.time > time) {
          previous.count = count
          continue
        }
        const author = message.author || (message.role === 'user' ? 'You' : bot.members ? bot.name : '')
        local.set(path, { ...source, file, author, time, count, link: file.mime === 'text/uri-list' })
      }
    for (const item of local.values()) {
      const key = recordKey(item)
      const previous = records.get(key)
      records.set(
        key,
        previous
          ? {
              ...previous,
              title: source.title,
              time: Math.max(item.time, previous.time),
              count: Math.max(previous.count, item.count),
            }
          : item,
      )
    }
  })
  return groupArtifacts([...records.values()])
}

export default function WorkspaceFiles({ bot, t }: { bot: Bot; t: Thread }) {
  const threads = useHQ(threadList)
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
  const [opening, setOpening] = useState('')
  const request = useRef(0)
  useEffect(()=>()=>{request.current++},[])
  const date = useMemo(
    () =>
      new Intl.DateTimeFormat(language || undefined, {
        timeZone: timezone || undefined,
        dateStyle: 'medium',
      }),
    [language, timezone],
  )
  const active = t.profile === bot.id && conversationFrame(threads[key]) === conversationFrame(t)
  const owners=useMemo(()=>new Map(bots.filter(b=>!b.members&&!b.hidden||b.id===bot.id).map(b=>[b.id,b])),[bot.id,bots])
  const profiles=useMemo(()=>new Set(scope==='account'&&!bot.members?[...owners.keys()]:[bot.id]),[owners,scope,bot])
  const browsingFolder = !bot.members && (folder?.profile === bot.id || granted?.profile === bot.id)
  const index = useIndex(
    browsingFolder || bot.members || scope === 'current' ? [] : [...profiles],
    force,
    offline,
  )
  const current = active && scope === 'current'
  const loaded = useMemo(
    () =>
      browsingFolder
        ? []
        : Object.entries(threads).filter(
            ([id, thread]) => profiles.has(thread.profile) && !thread.archived && (!current || id === key),
          ),
    [threads, profiles, current, key, browsingFolder],
  )
  const pages = useMemo(() => loaded.map(([, thread]) => thread.rows), [loaded])
  const { hits, loading: indexing } = useUtilityIndex(bot.members ? 'room' : 'artifacts', pages)
  // Metadata can change without a new message or vice versa. Keep the merge
  // stable across stream and draft updates with no new artifacts.
  const sources = useMemo(() => {
    let previous: ArtifactSource[] = []
    return (items: typeof loaded, activeKey?: string) => {
      const next = items.map(([id, thread]) => ({
        profile: thread.profile,
        sid: thread.sid || thread.storedId || '',
        time: 0,
        title:
          id === activeKey
            ? 'Current chat'
            : id === keyFor(thread.profile)
              ? 'Main chat'
              : thread.title || 'Untitled chat',
      }))
      if (
        previous.length !== next.length ||
        next.some(
          ({ profile, sid, title }, i) =>
            profile !== previous[i].profile || sid !== previous[i].sid || title !== previous[i].title,
        )
      )
        previous = next
      return previous
    }
  }, [])
  const metadata = useMemo(() => sources(loaded, active ? key : undefined), [sources, loaded, active, key])
  const files = useMemo(
    () => combine(index.results, profiles, metadata, hits, bot),
    [index.results, profiles, metadata, hits, bot],
  )
  const q = query.trim().toLocaleLowerCase()
  const hiddenSet = useMemo(() => new Set(hiddenArtifacts), [hiddenArtifacts])
  const hidden = useMemo(() => files.filter((row) => hiddenSet.has(row.identity)), [files, hiddenSet])
  const matches = useMemo(() => {
    const cutoff = days === 'all' ? 0 : Date.now() - Number(days) * 86400000
    return files.filter(
      ({ file, title, author, profile, identity, time, sources }) =>
        hiddenSet.has(identity) === showHidden &&
        time >= cutoff &&
        (type === 'all' || type === kind(file)) &&
        (!grid || ['Images', 'Media'].includes(kind(file))) &&
        (!q ||
          [file.name, title, author, owners.get(profile)?.name, ...sources.map((s) => s.title)].some((v) =>
            v?.toLocaleLowerCase().includes(q),
          )),
    )
  }, [files, days, hiddenSet, showHidden, type, grid, q, owners])
  const filtered=!!q||type!=='all'||days!=='all'||grid
  async function open(row:typeof matches[number]){
    const {profile,sid,identity,sources}=row
    let {file}=row
    const ticket=++request.current
    setOpening('')
    // Tool output and plain paths open through the saved index, which checks
    // the chat itself. A new file may not be in it yet.
    if(file.path&&!file.indexed&&!file.roomFile&&file.mime!=='text/uri-list'&&sid&&!bot.members){
      const path=file.path,name=path.replace(/^(?:\.\/)+/,'')
      const find=(items:ArtifactRecord[]=[])=>{
        const here=items.filter(item=>item.sid===sid)
        const exact=here.find(item=>item.file.path===path)
        if(exact||/^(?:\/|~\/|\.\.\/|[A-Za-z]:)/.test(name))return exact
        const named=here.filter(item=>item.file.path!.endsWith('/'+name))
        return named.length===1?named[0]:undefined
      }
      let found=find(index.results.find(result=>result.profile===profile)?.items)
      // The main process already allows attachments, links and generated images.
      const direct=loaded.some(([,thread])=>thread.profile===profile&&(thread.sid||thread.storedId)===sid&&
        thread.rows.some(m=>generatedImage(m)?.source===path||
          m.role!=='tool'&&[...m.files??[],...fileLinks(m.text)].some(f=>f.path===path)))
      if(!found&&!direct){
        const {key,workspace,modal,gatewayOpen}=get()
        setOpening(file.name)
        try{found=find((await window.hq.call('artifactList',{profile})).items)}
        catch{/* The viewer explains why the file cannot open. */}
        // Leaving the page, another click or a newer dialog cancels this one.
        if(ticket!==request.current)return
        setOpening('')
        const now=get()
        if(now.key!==key||now.workspace!==workspace||now.modal!==modal||now.gatewayOpen!==gatewayOpen)return
      }
      if(found)file={...file,indexed:{profile,sid,path:found.file.path!}}
    }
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
            aria-label={uiText("Search files")}
            placeholder={uiText("Search files")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && <Button label={uiText("Clear search")} icon={X} plain size={15} onClick={() => setQuery('')} />}
        </label>
        {!bot.members && (
          <Select
            label={uiText("File scope")}
            value={scope}
            change={setScope}
            options={[
              ['all', uiText("All chats")],
              ['account',uiText("All Bots")],
              ...(active?[['current','Current chat'] as [string,string]]:[]),
            ]}
          />
        )}
        <Select
          label={uiText("File type")}
          value={type}
          change={value=>{setType(value);if(!['all','Images','Media'].includes(value))layout(false)}}
          options={[['all', uiText("All types")], ...Object.keys(icons)]}
        />
        <Select label={uiText("File date")} value={days} change={period} options={[['all',uiText("Any date")],['1',uiText("Last 24 hours")],['7',uiText("Last 7 days")],['30',uiText("Last 30 days")],['365',uiText("Last year")]]}/>
        <Button plain icon={grid?List:LayoutGrid} label={grid?uiText("Show file list"):uiText("Show media gallery")} onClick={()=>{if(!grid&&!['all','Images','Media'].includes(type))setType('all');layout(!grid)}}/>
        {!bot.members&&scope!=='current'&&<Button plain data-page-refresh label={uiText("Refresh file index")} icon={RefreshCw} disabled={offline||!!index.pending} onClick={()=>refresh(v=>v+1)}/>}
        {!bot.members && (
          <BrowseFolder profile={bot.id} sid={active ? t.sid : undefined} choose={choose} />
        )}
      </div>
      {opening&&<p role="status" className="hint">Finding {opening}…</p>}
      {indexing&&<p role="status" className="hint">{uiText("Checking loaded messages…")}</p>}
      {index.pending>0&&<p role="status" className="hint">{uiText("Checking saved chats…")} {profiles.size>1&&<>{profiles.size-index.pending} of {profiles.size} {uiText("Bots")}</>}</p>}
      {offline&&index.results.length>0&&<p className="hint">{uiText("Offline · Showing the last saved index.")}</p>}
      {index.errors.length>0&&<div className="hint" role="alert">{index.errors.join(' · ')}</div>}
      {(!!hidden.length || showHidden) && (
        <button className="earlier" onClick={() => reveal(!showHidden)}>
          {showHidden ? uiText("Show visible files") : 'Hidden files (' + hidden.length + ')'}
        </button>
      )}
      {active && <Feedback loading={!!t.loading} error={t.error} reload={() => void loadChat(key)} />}
      {!bot.members && !showHidden && !grid && days==='all' && scope==='all' && <PinnedFiles profile={bot.id} query={q} type={type} kind={kind}/>}
      {matches.length>0?<>
        {grid?<div className="media-shelf" role="group" aria-label={uiText("Media gallery")}>
          {matches.slice(0,limit).map(row=>{
            const Icon=icons[kind(row.file)]
            return <button key={row.identity} disabled={row.file.cached||row.file.missing} onClick={()=>open(row)}>
              {!row.file.cached&&!row.file.missing&&row.file.url?.startsWith('data:image/')?<img alt="" src={row.file.url}/>:<Icon size={32}/>}
              <span className="ellipsis">{row.file.name}</span>
              <small className="ellipsis">{owners.get(row.profile)?.name} · {row.time?date.format(row.time):row.title}</small>
            </button>
          })}
        </div>:<Section title={<span role="status">{matches.length===1?'1 file':matches.length+' files'}</span>} action={<span>{uiText("Newest first")}</span>}>
          {matches.slice(0,limit).map(row=>{
            const {file,time,title,author,count,identity,profile}=row
            const owner=owners.get(profile)?.name||profile
            return <Row key={identity} icon={icons[kind(file)]} action={file.cached||file.missing?undefined:()=>open(row)}
              detail={<span className="ellipsis">{[ (file.cached||file.missing)&&'Preview unavailable',scope==='account'&&author&&owner!==author&&owner,
                author||owner,count>1&&count+' mentions',!bot.members&&scope!=='current'&&title,file.bytes>0&&formatBytes(file.bytes)]
                .filter(Boolean).join(' · ')}</span>}
              right={time>0?<small>{date.format(time)}</small>:undefined}>
              <span className="ellipsis" title={file.name}>{file.name}</span>
            </Row>
          })}
        </Section>}
        {matches.length>limit&&<button className="earlier" onClick={()=>extend(v=>v+100)}>{uiText("Show more files")}</button>}
        </>: (
        !indexing&&!index.pending&&!(active && (t.loading || t.error)) && (
          <div className="library-empty" role="status">
            <FolderOpen size={30} data-hq-tone={placeTone('files')} />
            <h3>{filtered ? uiText("No matching files") : uiText("No files yet")}</h3>
            <p>
              {filtered
                ? uiText("Try another file name or file type.")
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
                {uiText("Clear filters")}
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
            {busy ? <Spinner /> : uiText("Load earlier messages in this chat")}
          </button>
        ))}
      <PageActionField page="artifacts" query={query} search={setQuery} />
    </div>
  )
}
