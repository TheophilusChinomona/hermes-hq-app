import { computerWords } from '../computerText'
import { uiText } from '../shared/localization'
import {useState} from 'react'
import {syncLabels,syncNames,type SyncName} from '../shared/sync'
import {syncNow} from '../sync'
import {pref,toggle,useHQ} from '../store'
import {Row,Section,Toggle} from './ui'

export function SyncSettings(){
 const desktop=useHQ(s=>s.prefs.desktopModels===true)
 const enabled=useHQ(s=>s.prefs.synced)
 const status=useHQ(s=>s.syncStatus)
 const host=useHQ(s=>s.host)
 const connected=useHQ(s=>s.status==='online')
 const [review,show]=useState<SyncName>()
 const notes:Record<SyncName,string>={
  library:'Saved prompt text and word corrections will be shared. Remove private text before syncing.',
  hidden:'Hidden file references can include folder and file names.',
  settings:'This includes appearance, chat layout, the selected Bot and model preferences.',
  sessions:'This includes project and folder references, session identifiers and which Bot chats you’ve read or marked unread.',
  providers:'Share your provider names, model labels and display choices. API keys stay separate.',
  favorites:'Your Favorites can include message text, commands, links and project names. Synced actions still require a click.',
  bots:'Other devices will see the same Bot and section order.'
 }
 const switchValue=(k:SyncName)=>{pref({synced:toggle(enabled,k)});show(undefined)}
 return <Section title={uiText("Sync with this gateway")}>
   <p className="settings-note">Choose what to share through {host?.gatewayName||uiText("Local Hermes")}. Turning a category off keeps both copies. {computerWords('Drafts, passwords and notification permissions stay on this Mac.')}</p>
   {syncNames.map(k=><div key={k}>
     <Row right={<Toggle label={syncLabels[k]} on={enabled.includes(k)} disabled={status?.busy || !enabled.includes(k) && !!host?.readOnly}
       change={on=>on?show(k):switchValue(k)}/>}>{syncLabels[k]}</Row>
     {review===k && <div className="sync-review" role="group" aria-label={'Confirm '+syncLabels[k]}>
       <p>{notes[k]} On first sync, lists merge and existing gateway preferences take priority.</p>
       <div><button className="secondary" onClick={()=>show(undefined)}>{uiText("Cancel")}</button>
        <button className="primary" disabled={!!host?.readOnly||status?.busy} onClick={()=>switchValue(k)}>{uiText("Enable sync")}</button></div>
     </div>}
   </div>)}
   <Row detail={'Share favorite models, folded providers, presets and visibility with ' +
     (host?.gatewayName ? 'the Hermes web app on this gateway.' : computerWords('Hermes Desktop on this Mac.'))}
     right={<Toggle label={uiText("Sync Hermes Desktop models")} on={desktop} disabled={status?.busy || !desktop && !!host?.readOnly}
       change={desktopModels=>pref({desktopModels})}/>}>{uiText("Sync Hermes Desktop models")}</Row>
   {(desktop || !!enabled.length) && <Row action={connected && !host?.readOnly && !status?.busy?syncNow:undefined}
     detail={host?.readOnly?'Paused in read-only mode.':!connected?'Waiting for a connection.':status?.message|| (status?.at?'Last synced '+new Date(status.at).toLocaleString():'Waiting for first sync.')}>
     {status?.busy?'Syncing…':'Sync now'}
   </Row>}
 </Section>
}
