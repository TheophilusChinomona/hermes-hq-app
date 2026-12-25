import { TileOffer } from './TileOffer'
import { uiText } from '../shared/localization'
import { windowHidden } from '../windowVisibility'
import {fileLinks} from '../shared/messages'
import type {Message} from '../shared/types'
import {useEffect,useState,useSyncExternalStore} from 'react'
import { RefreshCw, X } from 'lucide-react'
import { requestLine,tileRequestRows,tileResult } from '../shared/tileRequests'
import { forgetTile as forget,mergeTiles as merge,pendingTiles,shareTile as share,subscribeTiles as subscribe,type Request } from '../tileWork'
import { TileMaking } from './TileMaking'
import { tileOwner,tilePage,tileSource,type TileChange,type TileBoard } from '../shared/tiles'
import {get,set,pref,navigate,selectBot,startDraft,toast,useHQ,interrupt} from '../store'
import {Button,Select,useResource} from './ui'
import {favoritePageFor,finishFavorite} from '../favoriteTiles'
import {keepAfter,keepMade} from '../tileVersions'

type Props={board:TileBoard;save:(v:TileChange)=>Promise<boolean>;busy:boolean;refresh:()=>void;revision:number}
export function TileRequests(props:Props) {
  const values=useSyncExternalStore(subscribe,pendingTiles)
  const online=useHQ(s=>s.status==='online')
  const remote=useResource(async()=>online?window.hq.call('tileWork',{action:'list'}):undefined,[online,props.revision])
  useEffect(()=>{
    if(!remote.value)return
    merge(remote.value)
    const acknowledged=new Set([...remote.value.closed,...remote.value.open].map(item=>item.id))
    for(const item of pendingTiles())if(item.sid&&!acknowledged.has(item.id)&&Date.now()-item.at<86400000)void share(item)
  },[remote.value])
  if(!values.length&&!remote.error)return null
  return <section className="tile-requests" aria-label={uiText("Tile requests")}>
    {remote.error&&<div className="tile-actions"><span>{values.length?'Showing requests saved on this device':'Could not check tile requests'}</span>
      <Button label={uiText("Retry tile request sync")} plain icon={RefreshCw} onClick={remote.reload}/></div>}
    {values.map(req=>req.maker?<TileMaking key={req.id} req={req} board={props.board}/>:<RequestRow key={req.id} req={req} {...props}/>)}
  </section>
}
function RequestRow({req,board,save,busy,refresh,revision}:Props&{req:Request}) {
  const {profile,id,sid}=req
  const bot=useHQ(s=>tileOwner(s.bots,profile,board))
  const writable=useHQ(s=>s.status==='online'&&!s.host?.readOnly)
  const key=useHQ(s=>Object.keys(s.threads).find(k=>{
    const t=s.threads[k]
    return t.profile===profile&&(sid?t.sid===sid:requestLine(t.draft,id)||t.rows.some(m=>m.role==='user'&&requestLine(m.text,id)))
  }))
  const thread=useHQ(s=>key?s.threads[key]:undefined)
  const live=!!thread?.running||!!thread?.submitting
  const [chosen,choose]=useState('')
  const local=tileResult(req,thread?.rows??[],board)
  const inMemory=local.found&&!thread?.cachedAt&&(live||local.responded||local.failed||local.stopped)
  const saved=useResource(async()=>{
    if(!sid||!bot||inMemory)return []
    return tileRequestRows(id,cursor=>window.hq.call('history',{profile,sid,cursor}))
  },[profile,sid,id,bot?.id,inMemory,revision],true)
  const rows=inMemory?thread?.rows??[]:saved.value??[]
  const result=inMemory?local:tileResult(req,rows,board)
  const {files,original}=result
  const item=files.length===1?files[0]:files.find(f=>f.path===chosen)
  const kind=req.kind==='change'?'Tile change':req.kind==='duplicate'?'Tile variation':'New tile'
  const pinned=!!item&&board.pins.some(p=>p.profile===profile&&p.value===item.path)
  const started=thread?.rows.findLast(m=>m.role==='user')
  const stopping=!!key&&!!thread?.running&&!!started&&requestLine(started.text,id)&&!!thread.turn&&
    started.run===thread.turn.id&&!thread.readonly&&!started.delivery
  const status=!bot?'Bot unavailable':!sid?'Draft':live&&stopping?'Working…':!inMemory&&saved.loading?'Checking…':
    saved.error&&!inMemory?'Check the chat':result.stopped?'Stopped':result.failed?'Request failed':
    req.kind!=='new'&&req.sourceKey&&!original?'Source tile unavailable':result.mismatch&&!files.length?'File does not match the request':
    files.length>1&&!item?'Choose the result':item&&pinned&&req.kind!=='change'?'Already pinned':
    item?'Ready to review':result.responded?'Reply received':result.found?'Waiting for a reply':'Check the original chat'
  const page=board.pages.some(p=>p.id===req.page)?req.page:'main'
  const wanted=favoritePageFor(id)!==undefined
  async function delivered(values:string[]){
    try{await finishFavorite(id,profile,values)}catch(e){return toast(e)}
    void forget(req)
  }
  useEffect(()=>{
    if(!sid||!bot||inMemory||saved.error||saved.loading||!result.found||result.responded||
      result.failed||result.stopped||Date.now()-req.at>1800000)return
    const delay=setTimeout(()=>{if(!windowHidden())saved.reload()},12000)
    return ()=>clearTimeout(delay)
  },[sid,bot?.id,inMemory,saved.loading,saved.error,result.found,result.responded,result.failed,result.stopped])
  // The turn may have ended while HQ was closed, or in a chat this window never opened.
  const done=req.kind==='change'&&writable&&!!original&&!live&&(result.responded||result.failed||result.stopped)
  useEffect(()=>{if(done)void keepAfter(req,rows)},[done,original?.id])
  return (
    <div className="tile-request">
      <div><strong>{kind} · {bot?.name||profile}</strong>
        <small>{status}{item?' · '+item.name:''}</small>
      </div>
      {files.length>1&&<Select label={uiText("Tile result")} value={chosen} change={choose}
        options={[['',uiText("Choose the file")],...files.map(f=>[f.path,f.path] as [string,string])]}/>}
      {files.length>1&&files.length<=12&&sid&&bot&&writable&&req.kind==='new'&&!live&&!saved.error&&
        <details><summary>Review all {files.length} tiles</summary>
          {files.map(f=><div key={f.path}>{f.name}</div>)}
          <button className="secondary" disabled={busy||saved.loading} onClick={async()=>{
            if(await save({action:'batch',profile,sessionId:sid,sessionTitle:thread?.title||'Tile request',
              values:files.map(f=>f.path),page,size:req.size})){
              void delivered(files.map(f=>f.path))
              void keepMade(req,files.map(f=>f.path),rows)
            }
          }}>Add all to {board.pages.find(p=>p.id===page)?.name}</button>
        </details>}
      {item&&sid&&bot&&writable&&!pinned&&req.kind!=='change'&&!live&&!saved.error&&
        <button className="secondary" disabled={busy||saved.loading} title={item.path} onClick={async()=>{
          if(await save({action:'pin',profile,sessionId:sid,sessionTitle:thread?.title||'Tile request',
            value:item.path,link:false,page,size:req.size,title:''})){
            void delivered([item.path])
            void keepMade(req,[item.path],rows)
          }
        }}>{uiText("Add tile")}</button>}
      {item&&pinned&&wanted&&<button className="secondary" disabled={busy} onClick={()=>void delivered([item.path])}>{uiText("Add to Favorites")}</button>}
      {req.kind==='change'&&original&&bot&&result.responded&&!result.mismatch&&!live&&!result.stopped&&!result.failed&&
        <button disabled={busy||saved.loading||!!saved.error} className="secondary" onClick={async()=>{
          // Only a matching delivered file may move Show in chat to the new conversation.
          if (writable && sid && item?.path === original.value && sid !== original.sessionId) {
            if (!await save({ action: 'chat', id: original.id, expectedSource: tileSource(original),
              sessionId: sid, sessionTitle: thread?.title || 'Tile change' })) return
          } else refresh()
          void forget(req)
        }}>{uiText("Refresh tile")}</button>}
      {stopping&&writable&&<button className="secondary" disabled={busy} onClick={()=>{
        const t=get().threads[key!]
        if(t?.sid===sid&&t.turn?.id===started?.run&&t.running)void interrupt(key!)
      }}>{uiText("Stop request")}</button>}
      {bot && (
        <button
          className="secondary"
          onClick={() => (sid ? void selectBot(profile, sid) : startDraft(profile))}
        >
          {sid ? 'View chat' : 'Open draft'}
        </button>
      )}
      {sid && !inMemory && bot && (
        <Button label={uiText("Check for reply")} icon={RefreshCw} disabled={saved.loading} onClick={saved.reload} />
      )}
      <Button plain label={'Dismiss ' + kind} icon={X} onClick={() => void forget(req)} />
    </div>
  )
}


// Render only completed attachments belonging to the submitted turn. A chat
// reply never grants permission to preview a file or change the board by itself.
export function TileDelivery({threadKey,message}:{threadKey:string;message:Message}){
  const items=useSyncExternalStore(subscribe,pendingTiles)
  const t=useHQ(s=>items.length?s.threads[threadKey]:undefined)
  const writable=useHQ(s=>s.status==='online'&&!s.host?.readOnly)
  const [busy,wait]=useState(false)
  const [issue,fail]=useState('')
  const sid=t?.sid
  // A reply that no tile request asked for offers its pages together.
  if(!sid?!items.length:!items.some(item=>item.sid===sid&&item.profile===t.profile))return <TileOffer threadKey={threadKey} message={message}/>
  if(!sid||!writable||t.running||t.cachedAt||message.pending||message.role!=='assistant')return null
  if(!items.some(item=>item.sid===sid&&item.profile===t.profile&&item.kind==='new'))return null
  const attachments=[...message.files??[],...fileLinks(message.text)]
  if(!attachments.length)return null
  const i=t.rows.findIndex(row=>row.id===message.id)
  if(i<1)return null
  const start=t.rows.slice(0,i).findLast(m=>m.role==='user')
  const req=items.find(item=>item.sid===sid&&item.profile===t.profile&&item.kind==='new'&&!item.maker&&start&&requestLine(start.text,item.id))
  if(!req)return null
  const result=tileResult(req,t.rows,{pins:[],pages:[],previewKeys:{},at:0})
  const values=result.files.map(file=>file.path)
  if(!values.length||values.length>12||!attachments.some(f=>f.path===values.at(-1)))return null
  async function add(){
    if(busy||!req||!sid)return
    wait(true)
    fail('')
    try{
      const board=await window.hq.call('tiles',{action:'list'})
      const current=get().threads[threadKey]
      if(!current||current.sid!==sid||current.running||current.profile!==req.profile||
        JSON.stringify(tileResult(req,current.rows,board).files.map(f=>f.path))!==JSON.stringify(values))throw Error('Reopen the original request in Tiles.')
      const saved=await window.hq.call('tiles',{action:'batch',profile:req.profile,values,sessionId:sid,sessionTitle:current.title||'Tile request',
        page:req.page,size:req.size,at:board.at,expectedRevision:board.revision})
      set(s=>({artifactRevision:(s.artifactRevision??0)+1}))
      const pins=saved.pins.slice(0,values.length)
      const prefs=get().prefs
      pref({tilePage:tilePage(saved.pages,pins[0]),tilePreviews:[...new Set([...prefs.tilePreviews,...pins.map(p=>saved.previewKeys[p.id])])],
        hiddenArtifacts:prefs.hiddenArtifacts.filter(k=>!pins.some(p=>JSON.stringify([p.profile,p.value])===k))})
      void keepMade(req,values,current.rows)
      const favorite=favoritePageFor(req.id)
      // The tile is made either way. A failure keeps the request in Tiles, which offers Favorites again.
      try{
        await finishFavorite(req.id,req.profile,values)
        void forget(req)
      }catch(e){toast(e)}
      if(get().key===threadKey&&!get().workspace){
        if(favorite===undefined)navigate('tiles',req.profile)
        else{
          if(get().prefs.quickBoard.pages.some(p=>p.id===favorite))pref({quickPage:favorite})
          navigate('quick-actions',req.profile)
        }
      }
    }catch(e){fail(e instanceof Error?e.message:'Open Tiles to check the request.')}
    finally{wait(false)}
  }
  return <div className="tile-delivery">
    <button className="secondary" disabled={busy} onClick={()=>void add()}>{favoritePageFor(req.id)!==undefined?uiText('Add to Favorites'):values.length===1?'Add to Tiles':'Add '+values.length+' to Tiles'}</button>
    {issue&&<p role="alert">{issue}</p>}
  </div>
}
