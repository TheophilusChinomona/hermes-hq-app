import { uiText } from '../../shared/localization'
import {commandGroups,commandKey,commandStars,toggleCommand} from '../../shared/commandFavorites'
import { useState } from 'react'
import { ArrowLeft, ArrowUpRight, BookOpen, Copy, FileText, Film, Send, Square, SquareTerminal, Star } from 'lucide-react'
import { matchWords, type AgentRoute } from '../../shared/agent'
import { catalogEntries, commandInput, commandRefusal, modelCommand, queueCommand, reasoningCommand, resolveCommand, resumesGoal, type CommandReply } from '../../shared/hermesCommands'
import { composerMessage } from '../../shared/backgroundText'
import { slashTurn } from '../../shared/sessionTurns'
import { branchChat } from '../../sessionActions'
import { Queue } from '../Prompts'
import { saveChatTitle } from '../RenameChat'
import { CompressionReview } from './CompressionReview'
import { CommandAccess } from './CommandAccess'
import { canOpenAgent, isRemote } from '../../shared/availability'
import { get, loadChat, reviseTurn, modal, nameDraft, navigate, newDraftKey, pref, send, set, setDraft, startDraft, toast, update, useHQ } from '../../store'
import { fileRoute, goalStep, noFiles, reviewAgents, runsWhileBusy } from '../../shared/commandPlan'
import { CommandFiles, CommandNotes, runLabel } from './CommandNotes'
import { MarkdownBody } from '../Message'
import { Button, copy, Feedback, Row, Section, Select, Spinner, useResource } from '../ui'
import type { FeatureProps } from './AgentHub'
import { AgentSearch } from './Config'
import { Refresh, useAction } from './Workspace'
import { ToolEditor } from './ServiceSettings'
import { VideoStarter } from './VideoStarter'
import { ChatApprovals } from '../ChatApprovals'

const routes: Record<string, AgentRoute> = {
  config: { page: 'settings' },
  model: { page: 'model' },
  login: { page: 'setup', query: 'model' },
  moa: { page: 'setup', query: 'moa' },
  memory: { page: 'memory' },
  journey: { page: 'memory', query: 'learning' },
  context: { page: 'session' },
  reasoning: { page: 'session' },
  compress: { page: 'session' },
  rollback: { page: 'session' },
  agents: { page: 'activity' },
  goal: { page: 'activity' },
  loop: { page: 'activity' },
  kanban: { page: 'board' },
  cron: { page: 'inbox' },
  approvals: { page: 'settings', query: '#safety' },
  personality: { page: 'settings', query: 'personality' },
  browser: { page: 'settings', query: '#browser' },
  voice: { page: 'settings', query: '#voice' },
  wake: { page: 'settings', query: 'wake_word' },
  busy: { page: 'settings', query: 'busy_input_mode' },
  fast: { page: 'settings', query: 'service_tier' },
  statusbar: { page: 'settings', query: '#appearance' },
  timestamps: { page: 'settings', query: 'timestamp' },
  verbose: { page: 'settings', query: 'verbose' },
  autoprune: { page: 'settings', query: 'prune' },
  plugins: { page: 'extensions' },
  mcp: { page: 'extensions' },
  tools: { page: 'extensions' },
  skills: { page: 'extensions' },
  toolsets: { page: 'extensions' },
  curator: { page: 'console', query: 'curator' },
  bundles: { page: 'console', query: 'bundles' },
  pet: { page: 'console', query: 'pets' },
  platforms: { page: 'channels' },
  insights: { page: 'system', query: 'usage' },
  status: { page: 'system' },
  version: { page: 'system' },
  profile: { page: 'console', query: 'profile' },
  logs: { page: 'system', query: 'logs' },
  backup: { page: 'console', query: 'backup' },
  debug: { page: 'console', query: 'debug' },
}
export function ChatCommands({ bot, t, query, go, leave, preferences }: FeatureProps) {
  const profile = bot.id
  const host = useHQ((s) => s.host)
  const remote = isRemote(host)
  const sid = t && !t.error && !t.readonly ? t.sid : undefined
  const list = useResource(
    () => window.hq.rpc(profile, 'commands.catalog', { session_id: sid }),
    [profile, sid],
  )
  const parsed = commandInput(query || '')
  const first = parsed?.word || query || ''
  const [q, type] = useState(first === '/' ? '' : first)
  const [chosen, choose] = useState(first)
  const [arg, write] = useState(parsed?.arg || '')
  const [category, filter] = useState('')
  const [result, show] = useState<CommandReply>()
  const [reviewed] = useState(t)
  const [key] = useState(()=>get().key)
  const online = useHQ(s=>s.status==='online')
  const currentKey = useHQ(s=>s.key)
  const [trail,visit] = useState<string[]>([])
  const [video, make] = useState<'write' | 'setup'>()
  // Only the way in depends on this. A failed read must not add an error to the command list.
  const videos = useResource(() => window.hq.call('videoReady', { profile }).catch(() => undefined), [profile])
  const action = useAction()
  const entries = list.value ? catalogEntries(list.value) : []
  const stars=commandStars(useHQ(s=>s.prefs.appearance[commandKey]))
  const star=(cmd:string)=>{
    const on=stars.includes(cmd.toLowerCase())
    return <Button icon={Star} size={16} plain aria-pressed={on} className="command-star"
      label={(on?'Unfavorite ':'Favorite ')+cmd} onClick={()=>{
        const appearance={...get().prefs.appearance}
        const next=toggleCommand(commandStars(appearance[commandKey]),cmd)
        if(next.length)appearance[commandKey]=next
        else delete appearance[commandKey]
        pref({appearance})
        requestAnimationFrame(()=>Array.from(document.querySelectorAll<HTMLButtonElement>('.command-star')).find(el=>el.getAttribute('aria-label')===(on?'Favorite ':'Unfavorite ')+cmd)?.focus({preventScroll:true}))
      }}/>
  }
  const cat = new Map<string, string>()
  for (const group of list.value?.categories || [])
    for (const [cmd] of group.pairs || []) cat.set(cmd, group.name)
  const skills = list.value?.skills || {}
  for (const key of Object.keys(skills)) cat.set(key, 'Skills')
  for (const key of Object.keys(list.value?.plugin_commands || {})) cat.set('/'+key.replace(/^\//,''), 'Plugins')
  const match = resolveCommand(list.value||{},chosen)
  const name = match.name
  const start = list.value && chosen && chosen!=='/' && (entries.some(([cmd]) => cmd === chosen) ||
    !match.refusal || list.value.retired?.[chosen] || list.value.canon?.[chosen])
  const route = Object.hasOwn(routes, name) ? routes[name] : undefined
  const runs = match.kind==='skill' || match.kind==='prompt'
  const extension = match.kind==='plugin' || match.kind==='quick'
  const side = name==='btw' || name==='bg'
  const read = match.kind==='report' || extension || side || ['reasoning','tools','reload','stop'].includes(name)
  const matches = entries.filter(
    ([cmd, detail]) => (!category || cat.get(cmd) === category) && matchWords(cmd + ' ' + detail, q),
  )
  const draft = t?.draft.trim()
  const commandDraft = useHQ(s => s.agentRoute?.page==='slash' ? s.agentRoute.commandDraft : undefined)
  const origin = !!commandDraft && commandDraft === t?.draft && draft === query
  const original = origin ? t?.draft : undefined
  const active = t && t.profile===profile && currentKey===key && !host?.readOnly && online &&
    !t.archived && !t.cachedAt && !t.readonly && !t.loading && !t.submitting && !t.error
  const argument = arg.trim()
  const queue = name==='queue' ? queueCommand(argument) : undefined
  const busy = runsWhileBusy(match,argument)
  // Files belong to a command typed beside them, or picked with nothing else in the draft.
  const filesTo = fileRoute(match,argument)
  const carries = !!t?.files.length && (origin || !draft) && (!!filesTo || queue==='message')
  const fileReason = t?.files.length && origin && !match.refusal && !carries ? noFiles(name) : undefined
  const setsGoal = name==='goal' && goalStep(argument)==='set'
  const idle = active && !t.running && !t.prompts.length && !t.held && !t.queued.length
  const fresh = t && !t.requested && !t.sid && key === newDraftKey(profile, t.draftProject?.id) && host?.engine !== 'openclaw'
  const free =
    active && t &&
    !t.readonly &&
    !t.loading &&
    !t.error &&
    !t.submitting &&
    !t.quoted &&
    (!t.files.length || carries) && !t.links?.length &&
    (!draft || origin)
  const command = chosen + (arg.trim() ? ' ' + arg.trim() : '')
  const reason = commandRefusal(list.value || {},match,argument)
  const reasoning = name==='reasoning' && argument ? reasoningCommand(argument) : undefined
  const model = name==='model' ? modelCommand(argument) : undefined
  const resumeGoal = name==='goal' && !reason && resumesGoal(argument)
  const rewinding = name === 'undo' || name === 'retry'
  const count = Number(argument || 1)
  const boundary = rewinding && reviewed && !reason ? slashTurn(reviewed, count) : undefined
  const requiresText = rewinding || name==='goal' || name==='loop' || reviewAgents.has(name) || side || runs || extension || ['new','queue','branch','title','reasoning','model','resume','reload','fast','insights','kanban','help'].includes(name)
  const current = () => {
    const state=get()
    const chat=state.threads[key]
    return state.key===key && chat && chat.profile===profile && chat.sid===sid && !chat.archived &&
      !chat.readonly && !chat.error && !chat.loading && !chat.submitting && !chat.cachedAt &&
      !state.host?.readOnly && state.status==='online' ? chat : undefined
  }
  const clear = () => {
    if (original && get().threads[key]?.sid===sid && get().threads[key]?.draft===original) setDraft('',key)
  }
  const clean = () => {
    const chat=current()
    return chat && !chat.quoted && (!chat.files.length || carries && chat.files===t?.files) && !chat.links?.length && (!chat.draft.trim() || chat.draft===original)
  }
  const back = (search='') => {
    choose('')
    type(search)
    write('')
    visit([])
    show(undefined)
    action.reset()
  }
  const runReport = () => {
    if (!sid || !current() || !t || reason || fileReason) return
    const files = carries ? t.files : []
    show(undefined)
    void action.run(async () => {
      const reply = await window.hq.call('chatCommand', {
        profile,sid,name,command,generation:t.generation,revision:t.revision,reviewed:true,
        ...(files.length?{files}:{}),
      })
      if (reply.kind==='output') {
        clear()
        if (reply.filesUsed) update(key, old=>old.files===files?{...old,files:[]}:old)
        if (name==='reasoning' && argument || name==='fast' || name==='stop') await loadChat(key,true)
        if (name==='reload') list.reload()
      }
      if (reply.kind==='alias') {
        const next=commandInput(reply.command)
        if (!next || trail.length>=8 || trail.includes(next.word)) throw Error('This command has a circular alias.')
        visit([...trail,chosen])
        choose(next.word)
        write(next.arg)
      } else if (setsGoal && reply.kind==='message' && clean()) submit(reply.command,reply.token)
      else show(reply)
    })
  }
  const submit = (value:string,prepared:boolean|string) =>
    leave(() => {
      if (!clean()) return toast('Review the draft in the original chat before sending.')
      modal()
      void send(value, false, undefined, key, prepared, undefined, undefined, 'queue')
    })
  const newConversation = () => leave(()=>{
    if (!current()) return
    const destination = newDraftKey(profile)
    if (key===destination && !clean()) return toast('Finish the current draft first.')
    if (key===destination) clear()
    startDraft(profile,argument)
    if (key!==destination && get().key===destination) clear()
  })
  const goTo = () => {
    if (route) go(route.page, route.query)
  }
  if (video === 'write')
    return <VideoStarter chatKey={key} replace={original} back={() => make(undefined)} done={() => leave(() => modal())} />
  return (
    <>
      {video === 'setup' && (
        <ToolEditor profile={profile} name="video_gen" label={uiText('Video Generation')} close={() => { make(undefined); videos.reload() }} />
      )}
      <p className="agent-note">
        {sid
          ? 'Commands for ' + (t?.title || bot.name) + ' on @' + profile + '.'
          : 'Browse commands for @' + profile + '. Open a saved conversation to run a report.'}{' '}
        {list.value?.warning}
      </p>
      {action.feedback}
      <Feedback {...list} />
      {start ? (
        <>
          <div className="agent-actions">
            <button
              className="secondary"
              disabled={action.busy}
              onClick={() => back()}
            >
              <ArrowLeft size={14} />
              All commands
            </button>
            <span className="spacer" />
            <small>{cat.get(chosen) || 'Hermes'}</small>
            {star(chosen)}
          </div>
          <div className="agent-form">
            <h3>{chosen}</h3>
            {match.detail && <p>{match.detail}</p>}
            {trail.length>0 && <small>{trail.join(' → ')} → {chosen}. Review this command before continuing.</small>}
            {requiresText && !match.refusal && (
              <textarea className="field" aria-label={uiText("Command instructions")} disabled={action.busy}
                maxLength={name==='title'?120:31000}
                placeholder={side ? name==='btw'?uiText("Ask a side question…"):'Describe a background task…':'Add instructions…'}
                value={arg} onChange={e=>{write(e.target.value);show(undefined);action.reset()}}/>
            )}
            {reason && <p role="alert">{reason}</p>}
            {!reason && !active && !['help','resume'].includes(name) && <small>{uiText("Open an editable chat for this Bot to run commands.")}</small>}
            <CommandFiles files={carries&&t?t.files:[]} reason={reason?undefined:fileReason}
              kept={result?.kind==='output' && result.filesUsed===false}/>
            {!reason && t?.running && !busy && <small>{uiText("Wait for this reply to finish.")}</small>}
            {runs && <small>{free?'This sends a request to the Bot using its configured model.':
              'Open this Bot and finish your existing draft or attachment before running this command.'}</small>}
            {extension && !reason && <small>{match.kind==='quick'?'This can run a configured command on the gateway.':'This runs the installed plugin on the gateway.'} Review the command and its arguments first.</small>}
            {side && !reason && <small>{name==='btw'?'Ask about the current conversation without interrupting it.':'Run separately with this Bot’s tools.'} The answer will appear in this chat. Model charges may apply.</small>}
            {!reason && <CommandNotes name={name} arg={argument} profile={profile} sid={sid}/>}
            {resumeGoal && <small>Hermes resumes the current goal and ignores extra words after Continue or Resume. You can specify a turn count. Model charges may apply.</small>}
            {name==='reload' && !reason && <small>{argument==='mcp'?'This restarts MCP connections for this Bot.':'Refresh the Bot’s available skills.'}</small>}
            {name==='reasoning' && argument && (!reasoning ?
              <p role="alert">{uiText("Choose an effort such as high, or a display option such as show or hide.")}</p> :
              <small>{reasoning.scope==='global'?'This changes the '+(reasoning.display?'display':'reasoning effort')+' for all chats with '+bot.name+'.':'Only this chat’s reasoning effort will change.'}</small>)}
            {name==='fast' && argument!=='status' && <small>{argument.endsWith('--global')?'Changes this Bot’s default speed.':'Changes this chat’s speed.'} Higher speeds may cost more.</small>}
            {name==='model' && !model && <p role="alert">{uiText("Use a model name with an optional provider, reasoning level or scope.")}</p>}
            {name==='title' && !t?.requested && !fresh && <small>{uiText("The main chat uses the Bot’s name. Rename the Bot to change it.")}</small>}
            {name==='stop' && <small>Stops {t?.running?'the active reply and ':''}background processes and delegated tasks in {bot.name} · {sid}. Other chats keep running.</small>}
            {queue==='invalid' && <p role="alert">{uiText("Use list, clear, rm N, edit N or move A B. No message was sent.")}</p>}
            {rewinding && !reason && <p>{boundary
              ? <>Remove “{boundary.target.text.slice(0, 160)}” and all later messages? {name === 'retry' ? 'Send the request again.' : 'Return it to the draft.'} Files stay unchanged.</>
              : 'Load the full chat and choose a saved text request.'}</p>}
            {name==='compress' && !reason && t && sid &&
              <CompressionReview key={sid} t={t} initial={argument} action={action} done={clear}/>}
            {name==='yolo' && !reason && t && sid &&
              <CommandAccess key={JSON.stringify([profile,sid,command])} bot={bot} t={t} command={command} arg={argument} done={clear}/>}
            {name==='approvals' && !reason && sid && <ChatApprovals key={sid} profile={profile} sid={sid} disabled={!idle || action.busy}/>}
            {active && t && (queue==='list' || queue==='manage') && <>
              <p>{t.queued.filter(composerMessage).length ? 'Review queued messages in order. Use the controls on each message to make changes.' : 'The queue is empty.'}</p>
              <Queue t={t} chatKey={key}/>
            </>}
            <div className="agent-actions left">
              {boundary && reviewed && <button className="primary" disabled={!free || !idle || action.busy}
                onClick={() => void action.run(async () => {
                  if (!clean()) throw Error('Review the draft in the original chat first.')
                  await reviseTurn(key, boundary.target.id, 'edit', '', reviewed,
                    { count, retry: name === 'retry', draft: original ?? '' })
                  if (get().key === key && get().agentRoute?.page === 'slash') leave(() => modal())
                })}>{name === 'retry' ? 'Rewind and retry' : 'Rewind and edit'}</button>}
              {read && !reason && !fileReason && result?.kind!=='message' && result?.kind!=='prefill' && (
                <button className="primary" onClick={runReport} disabled={action.busy || !active || !sid ||
                  (!busy && !idle) || ((resumeGoal || setsGoal) && !free) || (side && !argument) || (name==='reasoning' && !!argument && !reasoning)}>
                  {action.busy ? <Spinner /> : name==='stop' ? <Square size={14}/> : <FileText size={14} />}
                  {runLabel(name,argument)||(resumeGoal?'Resume goal':name==='stop'?'Stop work in this chat':name==='btw'?'Ask on the side':name==='bg'?'Start background task':name==='reload'?'Reload '+argument:
                    reasoning?'Apply to '+(reasoning.scope==='global'?bot.name:'this chat'):'Run '+chosen)}
                </button>
              )}
              {runs && !reason && <button className="primary" disabled={!free || action.busy} onClick={()=>submit(command,true)}>
                <Send size={14}/>{t?.running?uiText("Queue"):uiText("Send")} {chosen}
              </button>}
              {name==='help' && !reason && <button className="primary" onClick={()=>{clear();back(argument)}}>{uiText("Browse commands")}</button>}
              {name==='queue' && !reason && queue==='message' && <button className="primary"
                disabled={!free} onClick={()=>submit(argument,false)}>{t?.running?uiText("Queue message"):uiText("Send message")}</button>}
              {(queue==='list'||queue==='manage') && <button className="secondary" onClick={()=>leave(()=>{clear();modal()})}>{uiText("Done")}</button>}
              {t && name==='new' && !reason && <button className="primary" disabled={!active} onClick={newConversation}>{uiText("New chat")}</button>}
              {t && model && !reason && (model.model==='reset' ?
                <button className="primary" disabled={!idle || !sid || t.revision===undefined || action.busy}
                  onClick={()=>void action.run(async()=>{
                    if (!current() || !sid || t.revision===undefined) return
                    await window.hq.call('modelChange',{action:'reset',sid,profile,revision:t.revision,generation:t.generation})
                    if (get().threads[key]?.sid===sid) {update(key,{modelOverride:undefined});clear();await loadChat(key,true)}
                  },'Restored the Bot model for this chat.')}>{uiText("Restore Bot model")}</button> :
                <button className="primary" disabled={!active || !!(argument && !idle)} onClick={()=>leave(()=>{
                  if (!current()) return
                  set({modal:'model',target:model.global?profile:undefined,modelRequest:{...model,key,sid,draft:original}})
                })}>Review {model.global?uiText("Bot"):'chat'} model</button>)}
              {['history','resume'].includes(name) && !reason && <button className="secondary" onClick={()=>leave(()=>{
                clear()
                set({modal:'sessions',target:profile,sessionQuery:argument.replace(/^search\s+/i,'')})
              })}>{uiText("Chat history")}</button>}
              {name==='branch' && !reason && <button className="primary" disabled={!idle || !sid}
                onClick={()=>leave(()=>{if(current()){modal();void branchChat(key,undefined,{title:argument,draft:original})}})}>{uiText("Branch chat")}</button>}
              {name==='title' && !reason && (t?.requested || fresh) && <button className="primary"
                disabled={(!sid && !fresh) || !idle || action.busy} onClick={()=>{
                  if (!argument) return leave(()=>modal('renameChat'))
                  void action.run(async()=>{
                    if (!current()) return
                    if (fresh) nameDraft(key, argument)
                    else if (sid) await saveChatTitle(profile,sid,argument)
                    clear()
                  },'Chat renamed.')
                }}>{uiText("Rename chat")}</button>}
              {route && !['reasoning','compress','model'].includes(name) && canOpenAgent(host,route.page,route.query) &&
                <button className="secondary" onClick={goTo}>{uiText("Open")} {route.page==='settings'?'settings':'controls'}<ArrowUpRight size={14}/></button>}
              {name==='cron' && <button className="secondary" onClick={()=>leave(()=>navigate('jobs',profile))}>{uiText("Manage jobs")}</button>}
              {(name==='billing'||name==='usage') && <button className="secondary" onClick={()=>preferences('Usage')}>{uiText("Usage")}</button>}
              <button className="secondary" onClick={()=>void copy(command)}><Copy size={14}/>{uiText("Copy command")}</button>
            </div>
          </div>
          {result?.kind==='output' && (
            <div className="console-output">
              <div className="agent-actions">
                <small>{uiText("Command result")}</small>
                <Button plain icon={Copy} size={14} label={uiText("Copy report")} onClick={() => void copy(result.text)} />
              </div>
              <div className="markdown report" role="status"><MarkdownBody text={result.text} /></div>
            </div>
          )}
          {result?.kind==='prefill' && <div className="agent-form">
            {result.notice && <p>{result.notice}</p>}
            <p>{uiText("Review this draft in the message field before sending.")}</p>
            <button className="primary" disabled={!free} onClick={()=>leave(()=>{
              if (!clean()) return toast('Finish the draft in the original chat first.')
              setDraft(result.draft,key)
              modal()
            })}>{uiText("Use draft")}</button>
          </div>}
          {result?.kind==='message' && <div className="agent-form">
            {result.notice && <p>{result.notice}</p>}
            <p>{uiText("This command has prepared a model request. Review the invocation before sending.")}</p>
            <button className="primary" disabled={!free} onClick={()=>submit(result.command,result.token)}>
              {t?.running?uiText("Queue"):uiText("Send")} {chosen}
            </button>
          </div>}
          {!remote && (
            <Section>
              <Row
                icon={SquareTerminal}
                action={() => go('setup', sid ? 'resume' : 'chat')}
                detail={uiText("Copy the command above, then paste it into the interactive client for all options.")}
              >
                Open in Hermes
              </Row>
            </Section>
          )}
        </>
      ) : (
        list.value && (
          <>
            <div className="agent-filters">
              <AgentSearch label={uiText("Search chat commands")} value={q} change={type} focus />
              <Select
                label={uiText("Command category")}
                value={category}
                change={filter}
                options={[
                  ['', uiText("All categories")],
                  ...Array.from(new Set(cat.values()), (v) => [v, v] as [string, string]),
                ]}
              />
              <Refresh label={uiText("commands")} refresh={list.reload} />
            </div>
            <div className="scope-summary">
              <small>{matches.length} {uiText("commands")}</small>
              {!remote && (
                <button onClick={() => go('setup', sid ? 'resume' : 'chat')}>
                  <SquareTerminal size={14} />
                  {uiText("Interactive client")}
                </button>
              )}
            </div>
            {videos.value && !category && matchWords('make a video generate clip animate ' + uiText('Make a video'), q.replace(/^\//, '')) && (videos.value === 'ready'
              ? t && active && host?.engine !== 'openclaw' && (
                <Row icon={Film} detail={uiText('Writes a request for you to review')} action={() => make('write')}>{uiText('Make a video')}</Row>
              ) : (
                <Row icon={Film} detail={uiText('Choose who makes videos for this Bot')} action={() => make('setup')}>{uiText('Set up video')}</Row>
              ))}
            {origin && first!=='/' && match.refusal && <p role="status">{match.refusal}</p>}
            {!matches.length && <p className="agent-empty">{uiText("No matching commands for this Bot.")}</p>}
            {commandGroups(matches,stars).map((group,index)=>group.length>0&&
              <Section key={index} className="console-list" title={!index?uiText("Favorites"):stars.length?uiText("Commands"):undefined}>
              {group.map(([cmd, detail]) => (
                <div key={cmd} className="command-row">
                <Row
                  icon={cat.get(cmd) === 'Skills' ? BookOpen : undefined}
                  detail={detail}
                  action={() => {
                    choose(cmd)
                    action.reset()
                    show(undefined)
                    visit([])
                    write(cmd === first ? parsed?.arg || '' : '')
                    document.querySelector('.agent-scroll')?.scrollTo(0, 0)
                  }}
                >
                  <code>{cmd}</code>
                </Row>{star(cmd)}</div>
              ))}
            </Section>)}
          </>
        )
      )}
    </>
  )
}
