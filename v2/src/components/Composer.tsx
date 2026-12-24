import { uiText } from '../shared/localization'
import { memoRecovery, memoScope } from '../memoRecovery'
import { canSendMemo } from '../shared/voiceMemo'
import { threadMeta } from '../threadViews'
import { useShallow } from 'zustand/react/shallow'
import { useSyncExternalStore, useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type Ref } from 'react'
import {
  ArrowUp,
  AudioLines,
  BookOpen,
  Brain,
  Check,
  ChevronDown,
  Cpu,
  FolderOpen,
  Link2,
  Maximize2,
  Minimize2,
  Mic,
  MessageSquareText,
  Terminal,
  Phone,
  Paperclip,
  Plus,
  Square,
  X,
} from 'lucide-react'
import type { Bot, Thread } from '../shared/types'
import { waitingForFiles } from '../continuity'
import {
  addFiles,
  canEditDraft,
  chooseFiles,
  findInChat,
  selectBot,
  get,
  set,
  interrupt,
  loadChat,
  modal,
  openAgent,
  openBotInfo,
  send,
  sendTyped,
  sendMode,
  setDraft,openSide,
  toast,
  update,
  useHQ,
} from '../store'
import { Button, Menu, menuGroups, Spinner, anchor, type MenuPoint, type Action } from './ui'
import {AddLink, DraftLink, useDraftSize} from './DraftTools'
import { FileChip } from './Message'
import { attachmentLimitError, chatFileLimitMessage, maxChatFiles } from '../shared/attachmentLimit'
import {typedSend,oppositeMode,type BusyMode} from '../shared/busyMode'
import {ThreadRoute} from './Threads'
import {busyDestination,moveToThread} from '../sideThreads'
import { Prompt, Queue } from './Prompts'
import { record, type Recording } from '../voice'
import { dictationShortcut, matchesDictationKey } from '../shared/dictationShortcut'
import {GroupDecisions} from './RoomInfo'
import {saveCommand} from '../shared/transcript'
import { canUseMicrophone, isRemote } from '../shared/availability'
import { useMentions } from './ComposerReferences'
import { referenceMime } from '../shared/composerReferences'
import {useClawCommands} from './ClawCommands'
import {useHermesCommands} from './HermesCommands'
import { useComposerGhost } from './ComposerGhost'
import {commandInput} from '../shared/hermesCommands'
import {sideCommand} from '../shared/clawSide'
import {openPhone} from './PhoneControls'
import {useLiveTool} from '../liveTools'
import { GBrainAsk, privateBrainChat } from './GBrainChat'
import { SessionProject } from './SessionStart'
import { headerModel } from '../shared/header-model'
import { alias } from '../shared/providerMenus'
import { draftRevision, suggestionScope } from '../composerSuggestions'
import { useGatewayScope } from './sessionDirectory'
import { gatewayScope } from '../sessionReads'

function Waveform({ ref }: { ref: Ref<(value: number) => void> }) {
  const [volume, level] = useState(0)
  useImperativeHandle(ref, () => level, [])
  return <span className="wave">
    {Array.from({ length: 17 }, (_, i) => (
      <i key={i} style={{ transform: `scaleY(${(3 + Math.abs(Math.cos(i * 1.4) * volume * 24)) / 26})` }} />
    ))}
  </span>
}

// Office apps copy a picture of the selection beside its text. Chromium names a copied picture
// image.png. A file copied in Finder keeps its own name, which is also the clipboard's text.
function pictureOfText(data: DataTransfer, files: File[]) {
  const text = data.getData('text/plain').trim()
  return files.length === 1 && files[0].type === 'image/png' && files[0].name === 'image.png'
    && !!text && text !== 'image.png' && !/^[a-z][a-z\d+.-]*:\/\/\S+$/i.test(text)
}

export function Composer({ t: frame, bot, chatKey, starting = false }: { t: Thread; bot: Bot; chatKey?: string; starting?: boolean }) {
  const prefs = useHQ(
    useShallow((s) => ({
      spellcheck: s.prefs.spellcheck,
      commandSend: s.prefs.commandSend,
      dictationKey: s.prefs.dictationKey,
      hideSessionProjects: s.prefs.hideSessionProjects,
      providerPrefs: s.prefs.providerPrefs,
      toolbarDictate: s.prefs.toolbar?.dictate,
      toolbarVoice: s.prefs.toolbar?.voice,
      toolbarFiles: s.prefs.toolbar?.files,
      toolbarModel: s.prefs.toolbar?.model,
      micButtonMode: s.prefs.appearance['hq.voice.micButtonMode'],
      mode: sendMode(s.prefs),
    })),
  )
  const local = useHQ((s) => !!s.host && !isRemote(s.host))
  const input = useRef<HTMLTextAreaElement>(null)
  const pull = useRef({ at: 0, distance: 0 })
  const [menu, openMenu] = useState<MenuPoint>()
  const [asking, ask] = useState<string>()
  const direct = useRef(false)
  const [warning, warn] = useState(false)
  const [partial,preview]=useState('')
  const [listening, listen] = useState(false)
  const [transcribing, busy] = useState(false)
  const meter = useRef<((value: number) => void) | null>(null)
  const capture = useRef<Recording | null>(null)
  const attempt = useRef(0)
  const key = chatKey ?? get().key
  const meta = useHQ((s) => threadMeta(s)[key])
  const draft = useHQ((s) => s.threads[key]?.draft)
  const liveRows = useHQ((s) => {
    const cur = s.threads[key]
    return cur && (cur.prompts.length || cur.queued.length || bot.members) ? cur.rows : undefined
  })
  const t = useMemo(() => {
    const base = meta ?? frame
    const nextDraft = draft ?? base.draft
    if (!liveRows && base.draft === nextDraft) return base
    return { ...base, draft: nextDraft, ...(liveRows ? { rows: liveRows } : {}) }
  }, [meta, draft, liveRows, frame])
  const owner = useGatewayScope()
  const takeKey = memoScope(owner, key, t.profile, t.sid)
  const savedMemo = useSyncExternalStore(memoRecovery.subscribe, () => !!memoRecovery.get(takeKey))
  const scope = useMemo(() => suggestionScope(get(), key, t), [owner, key, t.profile, t.sid, t.cwd, t.draftProject?.id])
  const revision = useMemo(() => draftRevision(scope, t.draft), [scope, t.draft])
  const [cursor, move] = useState(0)
  useLayoutEffect(() => {
    const field = input.current
    if (!field) return
    const moved = () => move(field.selectionStart === field.selectionEnd ? field.selectionStart : -1)
    field.addEventListener('selectionchange', moved)
    moved()
    return () => field.removeEventListener('selectionchange', moved)
  }, [key, listening, transcribing])
  const [linkFor,showLink]=useState<string>()
  const size=useDraftSize(input,key,t.draft,listening)
  const hasText = useMemo(() => !!t.draft.trim(), [t.draft])
  const canSend = !!(hasText || t.files.length || t.links?.length)
  const online=useHQ(s=>s.status==='online')
  const readOnly=useHQ(s=>s.host?.readOnly)
  const claw=useHQ(s=>s.host?.engine==='openclaw')
  const brainInstalled=useHQ(s=>s.status==='online'&&s.host?.gbrainInstalled?.[t.profile]===true)
  const catalog=useClawCommands(t,key,claw&&!chatKey&&!bot.members,input,online)
  const restoring = useHQ(s => waitingForFiles(s, key))
  const blocked = readOnly || restoring || (!!t.requested && !t.sid) || (claw && t.running && !catalog.stop && !sideCommand(t.draft) && !typedSend(t,prefs.mode)) || !online || !!t.cachedAt || t.files.some(f=>f.missing) || t.loading || !!t.error || !!t.readonly || t.submitting || transcribing || listening
  const hermes = !claw
  const privateChat = hermes && !bot.members && !chatKey
  const slash = useMemo(() => hermes && !!commandInput(t.draft), [hermes, t.draft])
  const completions = useHermesCommands(t, key, hermes && !t.branch && !blocked && !(bot.members && t.files.length) &&
    !t.links?.length && !t.quoted, input, cursor, move, revision)
  const mentions = useMentions(t, bot, key, hermes && !blocked && !slash, input, cursor, move, revision)
  const ghost = useComposerGhost(t, key, input, cursor, !blocked && !bot.members && !chatKey &&
    !mentions.visible && !(claw ? catalog.list : completions.list))
  const model = starting && headerModel(bot, t)
  const modelLabel = model ? alias(prefs.providerPrefs, t.modelOverride?.provider || t.provider || bot.provider, model.id) || model.name : 'Model'
  const commands = () => claw ? catalog.show() : openAgent('slash', slash ? t.draft.trim() : undefined, bot.id, slash ? t.draft : undefined)
  const draftReadOnly = !!(readOnly || t.readonly)
  const files: Action = {
    icon: Paperclip,
    label: uiText("Add files"),
    hint: '⌘ O',
    disabled: draftReadOnly,
    action: () => {
      if (!get().host?.readOnly && !get().threads[key]?.readonly) void chooseFiles(false, key)
    },
  }
  const link: Action = {
    icon: Link2,
    label: uiText("Add link…"),
    disabled: draftReadOnly,
    action: () => {
      if (!get().host?.readOnly && !get().threads[key]?.readonly) showLink(key)
    },
  }
  const prompts: Action = {
    icon: MessageSquareText,
    label: uiText("Prompt library"),
    action: () => modal('snippets'),
  }
  const attachments: Action[] = [files]
  if (local)
    attachments.push({
      icon: FolderOpen,
      label: uiText("Add folder"),
      disabled: draftReadOnly,
      action: () => {
        if (!get().host?.readOnly && !get().threads[key]?.readonly) void chooseFiles(true, key)
      },
    })
  attachments.push(link)
  const speech = useHQ((s) => canUseMicrophone(s.host,s.prefs))
  const memoMic=!chatKey&&!bot.members&&prefs.micButtonMode==='memo'
  const memoAction: Action = {
    icon: Mic,
    label: uiText("Voice memo"),
    disabled: blocked || t.files.some((f) => !!f.memo),
    action: () => modal('voiceMemo'),
  }
  const voice: Action[] = []
  if (speech) {
    if (prefs.toolbarDictate === false || memoMic)
      voice.push({ icon: Mic, label: uiText("Start voice input"), disabled: blocked, action: () => void mic() })
    if (canSend || prefs.toolbarVoice === false)
      voice.push({
        icon: AudioLines,
        label: uiText("Start voice chat"),
        disabled: blocked || t.running,
        action: () => modal('voice'),
      })
    voice.push(memoAction)
  }
  if (!claw && t.sid) voice.push({ icon: Phone, label: uiText("Phone call"), action: () => openPhone(key) })
  const plus = menu ? (chatKey
    ? attachments
    : bot.members
      ? menuGroups(t.roomFiles ? [files, link] : [link],
          speech && t.appGroup ? [memoAction] : [], [prompts])
      : menuGroups(attachments, voice, [
          ...(claw && t.sid
            ? [{ icon: MessageSquareText, label: uiText("Side Chat"), hint: '/btw', disabled: !online, action: () => openSide(key) }]
            : []),
          { icon: Cpu, label: uiText("Model"), action: () => modal('model') },
          { icon: Brain, label: uiText("Quick thinking"), action: () => modal('quickThinking') },
          { icon: Terminal, label: uiText("Chat commands"), hint: '/', action: commands },
          ...(!claw && brainInstalled && privateBrainChat(t)
            ? [{
                icon: BookOpen, label: uiText("Ask GBrain"), disabled: !online || listening || transcribing,
                action: () => { input.current?.focus(); ask(key) },
              }]
            : []),
          prompts,
          ...(!claw
            ? [
                {
                  icon: MessageSquareText,
                  label: uiText("Context & tokens"),
                  action: () => openAgent('session', undefined, bot.id),
                },
              ]
            : []),
        ])) : []
  useEffect(() => {
    if (!get().modal && !get().find) input.current?.focus({ preventScroll: true })
  }, [])
  useLayoutEffect(() => {
    listen(false)
    busy(false)
    return () => {
      attempt.current++
      capture.current?.stop(true)
      capture.current = null
    }
  }, [key, owner, t.profile, t.sid])
  // A live microphone must remain visible while the conversation is mounted.
  useLayoutEffect(() => {
    if (!listening && !transcribing) return
    set({ recording: key })
    return () => {
      if (get().recording === key) set({ recording: undefined })
    }
  }, [listening, transcribing, key])
  function discard() {
    attempt.current++
    capture.current?.stop(true)
    capture.current = null
    listen(false)
    busy(false)
  }
  useLiveTool('microphone',listening||transcribing,discard)
  async function mic() {
    if (capture.current) {
      busy(true)
      capture.current.stop()
      listen(false)
      return
    }
    if (listening) {
      discard()
      return
    }
    if (!speech || readOnly || transcribing || t.readonly || get().recording) return
    const id = ++attempt.current
    const current = () => {
      const state = get()
      const thread = state.threads[key]
      return id === attempt.current && thread?.profile === t.profile && thread.sid === t.sid &&
        gatewayScope(state.host, state.gatewayTabs?.id) === owner
    }
    direct.current = false
    warn(false)
    preview('')
    listen(true)
    try {
      const rec = await record(bot.id, false, (n) => {
        if (id !== attempt.current) return
        meter.current?.(n)
        warn((capture.current?.left() ?? 60) < 10)
      },text=>{if(id===attempt.current)preview(text)},current, chatKey ? undefined : take => {
        if (!memoRecovery.get(takeKey)) memoRecovery.remember(takeKey, {clip: take})
      })
      if (!current()) {
        rec.stop(true)
        await rec.done
        return
      }
      capture.current = rec
      const text = await rec.done
      if (text && current()) {
        const state = get()
        const submitNow = direct.current && !rec.review() && !document.hidden && document.hasFocus() &&
          !state.modal && !state.workspace && !state.host?.readOnly && state.key === key &&
          !text.trimStart().startsWith('/') && canSendMemo(state.threads[key], state.status === 'online')
        setDraft([state.threads[key].draft, text].filter(Boolean).join(' '), key)
        if (submitNow) void send(undefined, false, undefined, key)
        else if (rec.review()) toast('Dictation may be incomplete. Review the draft.')
        input.current?.focus()
      }
    } catch (e) {
      if (id === attempt.current) toast(e)
    } finally {
      if (id === attempt.current) {
        capture.current = null
        busy(false)
        listen(false)
      }
    }
  }
  const macKeys=useHQ(s=>s.host?.platform==='darwin')
  const dictation = useMemo(() => dictationShortcut(prefs.dictationKey, macKeys), [prefs.dictationKey, macKeys])
  const shortcutEnabled = !!speech && !chatKey && !bot.members
  const trigger = useEffectEvent((e?: KeyboardEvent) => {
    if (!shortcutEnabled) return
    if (e && (!dictation || e.repeat || e.isComposing || e.defaultPrevented || !matchesDictationKey(e, dictation))) return
    const s = get()
    if (s.key !== key || s.noChat || s.modal || s.gatewayOpen || s.workspace || s.manage ||
        s.browserOpen || s.reply || s.find || s.floatInfo || s.sidebarOpen || s.recordingShortcut ||
        (s.recording && s.recording !== key) || document.querySelector('dialog[open],:popover-open,[role=menu]')) return
    if (!listening && (blocked || (e && document.activeElement !== input.current && document.activeElement !== document.body))) return
    e?.preventDefault()
    void mic()
  })
  useEffect(() => {
    if (!shortcutEnabled) return
    const shortcut = (e: KeyboardEvent) => trigger(e)
    const fromMenu = () => trigger()
    window.addEventListener('keydown', shortcut)
    window.addEventListener('hq-dictate', fromMenu)
    return () => {
      window.removeEventListener('keydown', shortcut)
      window.removeEventListener('hq-dictate', fromMenu)
    }
  }, [shortcutEnabled])
  const captureFor=useHQ(s=>s.captureFor)
  useEffect(()=>{
    if(captureFor===key && !chatKey && get().captureFor===key){
      set({captureFor:undefined})
      if(get().key===key && !get().recording && !get().workspace && !get().modal && !readOnly)void mic()
    }
  },[captureFor,key,chatKey,readOnly])
  async function paste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const files = Array.from(e.clipboardData.files)
    if (!files.length || pictureOfText(e.clipboardData, files)) return
    e.preventDefault()
    if (get().host?.readOnly || get().threads[key]?.readonly) return
    if (bot.members && !t.roomFiles) return toast(uiText("This group does not support attachments."))
    if (t.files.length + files.length > maxChatFiles) return toast(chatFileLimitMessage)
    for (const file of files) {
      const limit = attachmentLimitError(file.size, get().host?.attachmentLimitMB)
      if (limit) return toast(limit)
    }
    if (files.some((file) => file.size > 25 * 1024 * 1024)) return toast(uiText("Paste a file up to 25 MB."))
    try {
      const staged = await Promise.all(
        files.map(async (file) =>
          window.hq.call('stage', {
            name: file.name || 'Pasted image.png',
            mime: file.type,
            data: await file.arrayBuffer(),
          }),
        ),
      )
      await addFiles(staged, key)
    } catch (err) {
      toast(err)
    }
  }
  const inThread=!claw&&!chatKey&&!slash&&!!busyDestination(t)
  const mode=prefs.mode
  const plain=!blocked&&canSend&&!inThread&&!bot.members&&!chatKey&&!slash&&typedSend(t,mode)
  const steer=plain&&plain.steerGeneration!==undefined
  const alternate=oppositeMode(mode)
  const submit = (picked?:BusyMode) => {
    const side=claw&&sideCommand(t.draft)
    if(side){
      if(!t.sid||chatKey)return toast(uiText("Start this OpenClaw chat before asking a side question."))
      if(t.files.length||t.links?.length)return toast(uiText("Side Chat accepts text only. Keep the attachments for the main chat."))
      if(blocked)return
      openSide(key,t.quoted?.text,side[1])
      setDraft('',key)
      if(t.quoted)update(key,{quoted:undefined})
      return
    }
    if(claw&&catalog.rejectAttached())return
    if(!blocked&&claw&&catalog.execute())return
    if (slash && (t.links?.length || t.quoted || (t.files.length && (bot.members || chatKey))))
      return toast('Send links and quoted replies separately from chat commands.')
    if (slash && blocked) return
    if (slash && !bot.members && t.draft.trim().toLowerCase() === '/cards') {
      setDraft('', key)
      return openBotInfo(bot.id)
    }
    if (slash && chatKey) {
      // Reuse the existing Open as chat route and its session-scoped review.
      // A command must never fall through to the parent chat's dispatcher.
      if (!t.sid || t.branch) return toast('Send the first reply before using thread commands.')
      if (get().reply?.key !== key || get().recording) return
      void selectBot(bot.id, t.sid).then(() => {
        const s = get(), thread = s.threads[key]
        if (s.key !== key || thread?.sid !== t.sid || thread.draft !== t.draft || s.modal ||
            s.workspace || s.recording || s.gatewayOpen || thread.error || thread.readonly) return
        if (/^\/save(?:\s|$)/i.test(t.draft.trim())) {
          const options = saveCommand(t.draft.trim().slice(5))
          set({modal:'share',target:bot.id,shareRequest:{key,command:t.draft,options}})
        } else commands()
      }).catch(toast)
      return
    }
    if (slash && bot.members) {
      const { word, arg } = commandInput(t.draft)!
      if (word === '/find') {
        setDraft('', key)
        return findInChat(arg)
      }
      if (word === '/stop' && !arg && t.running) {
        setDraft('', key)
        return void interrupt(key)
      }
      if (word !== '/save') return toast('Group commands include /find, /save and /stop during a discussion.')
    }
    if(slash && /^\/save(?:\s|$)/i.test(t.draft.trim())){
      try{
        const options=saveCommand(t.draft.trim().slice(5))
        set({modal:'share',target:bot.id,shareRequest:{key,command:t.draft,options}})
      } catch(e){toast(e)}
      return
    }
    if (!blocked && slash) return commands()
    if (!blocked && hermes && mentions.reviewPending()) return
    if(!blocked&&inThread)void moveToThread(key).catch(toast)
    else if (!blocked) void sendTyped(key,plain?picked??mode:'queue')
    input.current?.focus()
  }
  if (menu && plain && t.sid && t.modelSession) {
    const modes:BusyMode[]=t.autoGuidance?['auto','steer']:['steer']
    if(t.running)modes.push('queue')
    if(modes.length>1)plus.push({label:uiText("Send this message"),icon:ArrowUp,divider:true,
      sub:modes.map(m=>({label:m==='auto'?uiText("Auto"):m==='steer'?uiText("Steer"):uiText("Queue"),checked:m===mode,
        hint:t.running&&m===alternate?(prefs.commandSend?'⌥ ⌘ Return':'⌘ Return'):undefined,action:()=>submit(m)}))})
  }
  return (
    <div className="composer-container">
      {savedMemo && !chatKey && !readOnly && !t.readonly &&
        <button className="phone-chip" disabled={listening || transcribing}
          onClick={()=>modal('voiceMemo')}><Mic size={14}/>{uiText("Review unsent recording")}</button>}
      {t.prompts.length > 0 && (
        <Prompt
          key={JSON.stringify([
            key,
            t.sid,
            t.prompts[0].id,
            t.prompts[0].type,
            t.prompts[0].generation,
            t.prompts[0].frame,
          ])}
          chatKey={key}
          t={t}
          q={t.prompts[0]}
        />
      )}
      {bot.members&&<GroupDecisions t={t} bot={bot} chatKey={key}/>}
      <Queue t={t} chatKey={key} />
      {!claw&&!chatKey&&!bot.members&&!slash&&!readOnly&&<ThreadRoute chatKey={key} t={t} canSend={canSend&&!blocked}/>}
      {readOnly && <div className="feedback">{uiText("Read-only gateway")}
        <button onClick={()=>set({gatewayOpen:true})}>{uiText("Gateways")}</button></div>}
      {t.readonly && !readOnly && (
        <div className="feedback">
          {t.readonly}
          <button onClick={() => void loadChat(key)}>{uiText("Retry")}</button>
        </div>
      )}
      <div className={'composer'+(size.expanded?' expanded':'')}>
        {size.expanded && size.grip}
        {t.quoted && (
          <div className="quote-preview">
            <span className="ellipsis">{t.quoted.text}</span>
            <Button
              plain
              icon={X}
              label={uiText("Cancel reply")}
              disabled={draftReadOnly}
              onClick={() => {
                if (canEditDraft(get().host, get().threads[key])) update(key, { quoted: undefined })
              }}
            />
          </div>
        )}
        {(t.files.length > 0 || !!t.links?.length) && (
          <div className="attachment-tray">
            {t.links?.map(url=><DraftLink key={url} url={url} remove={()=>{
              if (canEditDraft(get().host, get().threads[key]))
                update(key,old=>({...old,links:old.links?.filter(value=>value!==url)}))
            }}/>)}
            {t.files.map((f) => (
              <FileChip
                file={f}
                chatKey={key}
                key={f.id}
                preview={mentions.preview(f)}
                repair={f.missing&&f.mime!==referenceMime&&!draftReadOnly?async()=>{
                  const originScope = gatewayScope(get().host, get().gatewayTabs?.id)
                  const originThread = get().threads[key]
                  const originProfile = originThread?.profile
                  const originSid = originThread?.sid
                  try {
                    const chosen=await window.hq.call('pick',{folder:f.mime==='inode/directory'})
                    if (!chosen.length) return
                    if (chosen.length!==1) return toast(uiText("Choose one replacement file."))
                    const now = get(), thread = now.threads[key]
                    if (
                      !thread ||
                      !canEditDraft(now.host, thread) ||
                      thread.profile !== originProfile ||
                      thread.sid !== originSid ||
                      gatewayScope(now.host, now.gatewayTabs?.id) !== originScope ||
                      !thread.files.some(file=>file.id===f.id)
                    )
                      return
                    update(key, old=>({...old,files:old.files.map(file=>file.id===f.id ? chosen[0] : file)}))
                  } catch(e){toast(e)}
                }:undefined}
                remove={draftReadOnly ? undefined : () => {
                  if (canEditDraft(get().host, get().threads[key]))
                    update(key, { files: t.files.filter((q) => q.id !== f.id) })
                }}
              />
            ))}
          </div>
        )}
        {t.modelOverride && (
          <div className="model-note">
            <Cpu size={14} />
            {t.modelOverride.model}
            <Button
              plain
              icon={X}
              size={13}
              label={uiText("Use profile model")}
              disabled={draftReadOnly}
              onClick={() => {
                if (canEditDraft(get().host, get().threads[key])) update(key, { modelOverride: undefined })
              }}
            />
          </div>
        )}
        {mentions.visible ? mentions.list : claw ? catalog.list : completions.list}
        <div className="compose-bar">
          <Button
            icon={Plus}
            label={uiText("Composer actions")} aria-haspopup="menu"
            size={20}
            onClick={(e) => openMenu(menu ? undefined : anchor(e, true))}
            aria-expanded={!!menu}
          />
          {listening ? (
            <div className="listening" role="status">
              <span className="record-dot" />
              <span className="ellipsis">{warning ? 'Under 10 seconds left' : partial||uiText("Listening")}</span>
              <Waveform ref={meter} />
              {!chatKey && !claw && canSendMemo(t, online) && <Button plain icon={ArrowUp}
                label={uiText("Finish and send dictation")} onClick={() => {
                  if (capture.current) { direct.current = true; void mic() }
                }} />}
              <Button plain icon={X} label={uiText("Discard recording")} onClick={discard} />
            </div>
          ) : (
            <textarea
              id={chatKey ? 'reply-composer' : 'composer'}
              aria-label={chatKey ? uiText("Reply in thread") : uiText("Prompt")}
              {...(mentions.visible ? mentions.aria : claw ? catalog.aria : completions.aria)}
              {...ghost.aria}
              rows={1}
              ref={input}
              placeholder={
                transcribing ? uiText("Transcribing…") : ghost.placeholder ? ghost.placeholder : chatKey ? uiText("Reply in thread") : starting ? uiText("What would you like to work on?") : uiText('Message %@').replace('%@', () => bot.name)
              }
              spellCheck={prefs.spellcheck}
              value={t.draft}
              onPaste={paste}
              onWheel={(e) => {
                // A two-finger upward swipe in a focused field. Leave scrollable drafts alone.
                const field = e.currentTarget
                if (chatKey || bot.members || field !== document.activeElement || field.scrollHeight > field.clientHeight + 1 ||
                    e.ctrlKey || e.deltaMode !== 0 || e.deltaY <= Math.abs(e.deltaX)) {
                  pull.current.distance = 0
                  return
                }
                const now = performance.now()
                const distance = (now - pull.current.at < 140 ? pull.current.distance : 0) + e.deltaY
                pull.current = { at: now, distance }
                if (distance >= 54) {
                  pull.current.distance = 0
                  modal('quickThinking')
                }
              }}
              readOnly={draftReadOnly || !!(chatKey && (t.loading || (t.branch && t.submitting)))}
              onSelect={({currentTarget: field}) => move(field.selectionStart === field.selectionEnd ? field.selectionStart : -1)}
              onChange={(e) => {
                if (!canEditDraft(get().host, get().threads[key])) return
                setDraft(e.target.value, key)
                move(e.target.selectionStart)
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return
                if (mentions.keyDown(e)) return
                if (!mentions.visible && (claw ? catalog.keyDown(e) : completions.keyDown(e))) return
                if (ghost.keyDown(e)) return
                if (e.key === 'Escape' && t.quoted && canEditDraft(get().host, get().threads[key])) {
                  update(key, { quoted: undefined })
                  e.stopPropagation()
                }
                if (
                  e.key === 'Enter' &&
                  !e.shiftKey &&
                  (!e.altKey || (prefs.commandSend&&plain&&t.running)) &&
                  (!prefs.commandSend || e.metaKey || e.ctrlKey)
                ) {
                  e.preventDefault()
                  const once=t.running&&plain&&(e.metaKey||e.ctrlKey)&&(!prefs.commandSend||e.altKey)
                  if (canSend) submit(once?alternate:undefined)
                }
              }}
            />
          )}
          {!listening && ghost.view}
          {starting && !listening && !transcribing && <>
            {privateChat && !prefs.hideSessionProjects && <SessionProject thread={t} />}
            <span className="session-spacer" />
            <button className="session-option session-model" aria-label={uiText('Model selector') + ' · ' + modelLabel}
              aria-haspopup="dialog" title={model ? model.id : uiText("Choose model")} onClick={() => modal('model')}>
              <span className="ellipsis">{modelLabel}</span>
              <ChevronDown size={14}/>
            </button>
          </>}
          {size.offer && !listening && <Button plain label={size.expanded?uiText("Collapse draft"):uiText("Expand draft")}
            icon={size.expanded?Minimize2:Maximize2} size={15} onMouseDown={e=>e.preventDefault()}
            aria-expanded={size.expanded} aria-controls={chatKey?'reply-composer':'composer'} onClick={size.toggle}/>}
          {!listening&&!transcribing&&prefs.toolbarFiles&&<Button plain icon={Paperclip} label={uiText("Attach files")} disabled={!!t.readonly||readOnly} onClick={()=>void chooseFiles(false,key)}/>}
          {!starting&&!listening&&!transcribing&&prefs.toolbarModel&&!bot.members&&!chatKey&&<Button plain icon={Cpu} label={uiText("Model selector")} onClick={()=>modal('model')}/>}
          {speech && (prefs.toolbarDictate!==false||listening||transcribing) &&
            !bot.members &&
            (memoMic&&!listening&&!transcribing ? (
              <Button icon={Mic} label={uiText("Record voice memo")} className="mic" size={16}
                disabled={blocked||t.files.some(f=>!!f.memo)} onClick={()=>modal('voiceMemo')} />
            ) : transcribing ? (
              <Spinner />
            ) : (
              <Button
                icon={listening ? Check : Mic}
                aria-keyshortcuts={dictation?.aria}
                label={listening ? uiText("Finish recording") : uiText("Start voice input")}
                className={listening ? 'primary-mic' : 'mic'}
                disabled={!!t.readonly || readOnly}
                size={16}
                onClick={() => void mic()}
              />
            ))}
          {t.running && (
            <Button
              icon={Square}
              label={uiText("Stop reply")} disabled={readOnly || !online || !!t.readonly}
              className="stop"
              size={13}
              onClick={() => void interrupt(key)}
            />
          )}
          {canSend || t.submitting || starting ? (
            <Button
              icon={slash ? Terminal : ArrowUp}
              className="send"
              label={
                claw && sideCommand(t.draft) && !t.files.length && !t.links?.length
                  ? uiText("Ask in Side Chat")
                  : catalog.stop
                    ? uiText("Stop reply (/stop)")
                    : catalog.actionLabel
                      ? catalog.actionLabel
                      : slash
                        ? uiText("Review chat command")
                        : inThread
                          ? uiText("Send in thread")
                          : steer
                            ? uiText("Steer reply")
                            : t.running
                              ? uiText("Queue message")
                              : uiText("Send message")
              }
              disabled={blocked || !canSend}
              onClick={()=>submit()}
              size={20}
            />
          ) : (
            speech && prefs.toolbarVoice!==false &&
            !chatKey &&
            !t.running &&
            !bot.members && (
              <Button
                icon={AudioLines}
                label={uiText("Start voice chat")}
                className="send"
                disabled={listening || blocked}
                size={19}
                onClick={() => modal('voice')}
              />
            )
          )}
        </div>
      </div>
      {mentions.dialog}
      {catalog.dialog}
      {asking === key && privateChat && (
        <GBrainAsk profile={t.profile} chatKey={key} onClose={() => ask(undefined)} />
      )}
      {linkFor===key && !draftReadOnly && <AddLink chatKey={key} close={()=>{showLink(undefined);input.current?.focus()}}/>}
      {menu && (
        <Menu
          at={menu}
          items={plus}
          close={() => openMenu(undefined)}
        />
      )}
    </div>
  )
}
