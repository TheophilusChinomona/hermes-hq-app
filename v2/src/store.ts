import { create } from 'zustand'
import type { LinkedSource, LinkedTarget } from './shared/linkedBots'
import { isViewer, type GatewayEntry } from './shared/utilityWindows'
import { flushSync } from 'react-dom'
import { handleIssue } from './shared/botHandle'
import { prepareTextDrafts, renamePreferences } from './shared/profileRename'
import {transcript, wholeChat, transcriptFilename, defaultTranscript, type TranscriptOptions} from './shared/transcript'
import {localMark,startReadSync} from './readSync'
import {splitLinks,withLinks} from './shared/draftLinks'
import { draftTitleKey, readDraftTitle } from './draftTitle'
import { chatTitle } from './shared/sessionReview'
import { referenceMime } from './shared/composerReferences'
import { persistFiles, readRecent, restoreAttachments, watchContinuity } from './continuity'
import {migrateControls} from './shared/syncedControls'
import {startSync} from './sync'
import {nativeFavoriteGateway,quickReply,readQuickBoard,type QuickBoard} from './shared/quickActions'
import { accessMessage, approvalRequest } from './shared/hermesCommands'
import {busyMode,typedSend,type BusyMode} from './shared/busyMode'
import {syncNames,type AdvancedPreferences,type SyncName,type SyncStatus} from './shared/sync'
import { watchDeliveries,markDelivery } from './deliveries'
import {readOnlyMessage} from './shared/readOnly'
import {linkOf,noteSeen,returnNote,saveLink,setLink} from './sideThreads'
import {createdThread,replyRef,threadKey,type ThreadInfo} from './shared/threads'
import { lockedSession } from './sessionChanges'
import {alertsOn,categories,computerCall,changeMute,cleanMutes,CreditClaims,creditKey,eventNotice,isForeground,isMuted,type ClearNotices,type NotificationPrefs} from './shared/notifications'
import { insertReceipt,restoreQuestion,withToolExplanation } from './shared/questions'
import { turnBlocker, turnBoundary, type TurnAction } from './shared/sessionTurns'
import { rememberPages,usePages,closeTab,browserEvent, newTab, startPages, relinkBrowser } from './browser'
import { pageCommand } from './pageCommands'
import { defaultPins, destinations, readPins, type Destination, type Workspace } from './workspace'
import { filterHistory, mergeDraftTabs, readWindowTabs, rememberWindowTab, type WindowTab, type WindowHistory } from './shared/windowTabs'
import type { GatewayTabSnapshot, GatewaySelection } from './shared/gatewayTabs'
import { editGatewayTabs, receiveGatewayTabs, removeTabDestination, renameTabDestination } from './windowTabSync'
import { defaultRail } from './shared/rail'
import { canOpenAgent, canOpenWork, canOpenPreference, isOpenClaw, isRemote } from './shared/availability'
import {appMethods,type GroupState} from './shared/appGroups'
import {rowReactions} from './shared/reactions'
import {assistantText,displayText,hiddenMessage} from './shared/displayContent'
import {roomPause} from './shared/rooms'
import { chatFileLimitMessage, draftLimitError, maxChatFiles } from './shared/attachmentLimit'
import { finishUploads, uploadProgress } from './shared/uploadProgress'
import { groupFileError, roomAttachments } from './shared/room-files'
import type {
  Attachment,
  FolderRef,
  Bot,
  BotEdit,
  Chat,
  DesktopEvent,
  HostInfo,
  Ops,
  Message,
  Outgoing,
  Page,
  ReplyLink,
  Thread,
} from './shared/types'
import {autoReadKey,autoReadable} from './shared/voicePreferences'
import {playCompletionSound,shouldPlayCue,completionSound,changeCue} from './completionSound'
import {allowsProjectAlert,projectAlertKey} from './shared/projectChats'
import { chatOrigin, mergeSession, runKind, type SessionOrigin } from './shared/sessionVisibility'
import { record, errorText, isHeadMirror, keyFor, mainBotProfile, millis, roomAuthor, roomBot, string } from './shared/identity'
import { emptyThread, eventIn, mergeMessages, queueCancellation, short, updateQuestion } from './shared/messages'
import { cleanPreviewText, previewSource } from './hq/bot-preview'
import { lastShownMessage } from './shared/chatPreview'
import { notificationPreview } from './shared/notificationPreview'
import { decisionMark } from './shared/conversationText'
import { reviewDetails, type Card, type CardChoice } from './shared/chatCards'
import { responseText, requestText } from './shared/conversationText'
import { voiceRecordMessage } from './shared/voiceRecord'

export type Modal =
  | 'linkedChat'
  | import('./shared/gatewayTools').GatewayTool
  | 'newChatWith' | 'newBotChatWith' | 'archiveCurrent' | 'deleteCurrent'
  | 'pins'
  | 'new'
  | 'duplicateBot'
  | 'changeBotHandle'
  | 'compareBots'
  | 'deleteBot'
  | 'recovery'
  | 'snippets'
  | 'edit'
  | 'search'
  | 'apps'
  | 'shortcuts'
  | 'share'
  | 'sessions'
  | 'otherChats'
  | 'computer'
  | 'screen'
  | 'watchBrowser'
  | 'model'
  | 'quickThinking'
  | 'routines'
  | 'group'
  | 'sideChat'
  | 'phone'
  | 'voiceMemo'
  | 'voice'
  | 'section'
  | 'file'
  | 'library'
  | 'profile'
  | 'skills'
  | 'renameChat'
  | 'agent'
  | 'members'
  | 'roomInfo'
export const settingsTabs = [
  'General',
  'Appearance',
  'Chat & browser',
  'Typing & shortcuts',
  'Notifications',
  'Voice & microphone',
  'Device Access',
  'Backup & recovery',
  'About HQ Bot',
  'Tools & permissions',
  'Check-ins',
  'Tile Model',
  'Vault & keys',
  'Usage',
] as const
export type SettingsTab = (typeof settingsTabs)[number]
export type SettingsRoute =
  | import('./shared/agent').AgentRoute
  | {
      page: 'preferences'
      tab: SettingsTab
      focus?: string
    }
export type Preferences = NotificationPrefs & {
  checkPlugins?:boolean
  completionSound?:string
  dictationKey?:string
  talkEngine?:Record<string,import('./shared/liveVoice').VoiceEngine|'standard'>
  dictationPreview?:boolean
  recognition?:import('./shared/liveWords').Recognition
  recognitionLanguage?:string
  toolbar?:{dictate?:boolean;voice?:boolean;files?:boolean;model?:boolean}
  interfaceStyle?:{scale?:string;density?:string;corners?:string;look?:string}
  chatStyle?:{
    background?:string
    bubble?:string
    size?:string
    density?:string
    composer?:string
    contrast?:boolean
  }
  theme: 'system' | 'light' | 'dark'
  accent: string
  restoreBrowserTabs:boolean
  rememberBrowserLogins:boolean
  linkPreviews:boolean
  openLinksIn:'system'|'chat'
  spellcheck: boolean
  memoOnRelease?:boolean
  memoTranscription?:boolean
  gatewaySpeech?:boolean
  recoverSpeech?:boolean
  gatewayTranscription?:boolean
  hideRecentDock?:boolean
  askNewProject?:boolean
  askProjectOnShortcut?:boolean
  hideChatIntro?:boolean
  hideChatTips?:boolean
  newChatKey?:{mode:'session'|'botChat';profile:string;project?:string;projectKey?:string}
  commandSend: boolean
  microphone: string
  voice: string
  speed: number
  voices: Record<string, { voice: string; speed: number }>
  inboxAlerts: Record<string, number>
  compact: boolean
  inspector: boolean
  sidebarWidth: number
  infoWidth: number
  browserWidth: number
  displayName: string
  avatar: string
  collapsed: string[]
  pinned: string[]
  snippets: { id: string; title: string; text: string; favorite?: boolean;updated?:number }[]
  wordFixes:{heard:string;meant:string}[]
  quickBoard:QuickBoard
  quickPage:string
  synced:SyncName[]
  appearance:AdvancedPreferences
  sessionPrefs:AdvancedPreferences
  providerPrefs:AdvancedPreferences
  hiddenArtifacts: string[]
  dismissedActivity?:string[]
  nativePins: string[]
  unavailablePins?:string[]
  railLayout?:import('./shared/rail').RailLayout
  workspacePins: Destination[]
  tilePreviews: string[]
  tilePage: string
  sections: string[]
  seen: Record<string, number>
  pinnedLook:'faces'|'rows'
  chatsUnder:string
  botChats:Record<string,string>
  readMarks:Record<string,import('./shared/readMark').LocalRead>
  unread: string[]
  replyLinks: Record<string, ReplyLink>
  roomOrder:Record<string,Pick<Bot,'hidden'|'pinned'|'section'>>
  projectsInRecent?:boolean
  hideSessionProjects?:boolean
  projectRoots?:Record<string,string>
  projectMembership?:Record<string,string>
  skipIntroSplash?:boolean
  inspectorVisible?: Record<string,boolean>
  launchPage?:'chat'|'sessions'|'tasks'|'inbox'|'jobs'
  inspectorPages?:Record<string,'activity'|'library'|'tools'|'helpers'>
  flatSessions?:boolean
  sessionSources?:{outside?:boolean;runs?:boolean;archive?:boolean}
  sessionFilters?:{states:string[],folders:string[]}
  projectDone?:Record<string,boolean>
  sessionFaces?:boolean
  botSort?: 'recent'|'manual'
  flatBots?: boolean
  botVisibility?: 'all'|'pins'|'none'
  showHiddenBots?: boolean
  rowOrder: string[]
  last: string
  openDraft?:{profile:string;project?:{id:string;name:string;key?:string}}
  timezone: string
  showSteps: boolean
  toolLayout: 'line' | 'bottom' | 'header' | 'rows' | 'bubbles'
  offlineChats: boolean
  keepSteps: boolean
  richCards: boolean
  fileChanges: 'expanded' | 'folded' | 'hidden'
  readableThoughts: boolean
  hiddenSuggestions: string[]
  language: string
  favorites: Record<string, Message[]>
}
export interface State {
  linkedBots?: LinkedSource[]
  linkedTarget?: LinkedTarget
  windowTabs: WindowTab[]
  windowHistory: WindowHistory
  gatewayTabs?: GatewayTabSnapshot
  windowJump?: GatewaySelection
  noChat?: boolean
  talkMuted?:boolean
  railHidden?:boolean
  taskSidebar?:boolean
  shareRequest?: {key:string; command:string; options:TranscriptOptions}
  sessionQuery?:string
  // Return from a search hit to the same window's Sessions query. Never sync or write search terms to disk.
  directoryQuery?: {gateway?:string; text:string}
  modelRequest?: {key:string; sid?:string; draft?:string; model:string; provider:string; effort:string; global:boolean}
  quickRoutines?:Record<string,{action:QuickBoard['tiles'][number];lines:string[];result?:string;finished:boolean;running:boolean}>
  quickNativeGateway?:string
  quickDrafts?:Record<string,{profile:string;text:string}>
  quickReplies?:Record<string,{question:string;profile:string;sid:string;run:string;at:number;id:string}>
  quickBoardTarget?:{profile:string;board:string;column?:string}
  artifactRevision?:number
  tileMonitor?:{id:string;page:string}
  quickTile?:string
  quickFolder?:import('./shared/types').FolderGrant
  captureFor?:string
  recordingShortcut?: boolean
  syncStatus?:SyncStatus
  workspace?: Workspace
  // Window-local. The Sessions column shares the roster width, never its collapsed preference.
  sessionPanel?: 'open' | 'collapsed'
  sessionOrigin?: { key: string; noChat?: boolean; inspector?: boolean }
  // Until a Bot is chosen this text does not belong to a profile or a saved draft.
  sessionPrompt?: string
  workEdit?: string
  recording?: string
  readingReply?:{key:string;id:string;run?:string}
  shortcutMemo?: {key:string;ticket:string}
  discardWork?: () => void
  reply?: { key: string; origin: Message; ref: string }
  prefs: Preferences
  bots: Bot[]
  localBots: Bot[]
  installation?: Ops['localRoster'][1]['installation']
  localGuide?: boolean
  active: string
  key: string
  threads: Record<string, Thread>
  host?: HostInfo
  // This window's last confirmed project status. Never part of synced preferences.
  composioConnected?: boolean
  status: 'connecting' | 'online' | 'offline'
  error?: string
  modal?: Modal
  sideRequest?:import('./shared/clawSide').SideScope & {key:string;question?:string;selection?:string}
  phoneRequest?:import('./shared/phone').PhoneScope & {key:string;proposal?:string;call?:string}
  gatewayOpen?: boolean | GatewayEntry | 'reauth' | 'guide' | 'access' | 'bots'
  agentRoute?: SettingsRoute
  target?: string
  info: 'activity' | 'library' | 'tools' | 'helpers' | 'sessions'
  sessionsVisit: number
  manage: boolean
  guardSettingsClose?: (action: () => void) => void
  guardBotInfoClose?: () => Promise<boolean>
  find: false | { selection: string }
  sidebarOpen: boolean
  floatInfo: boolean
  browserOpen: boolean
  notice?: string
  fileSource?: { profile: string; sid?: string; identity: string;sources?:import('./shared/artifacts').ArtifactSource[]; pin?:import('./shared/tiles').Tile }
  viewer?:{key:string;profile:string;sid?:string;photos:Attachment[]}
  preview?: Attachment & { folderRef?: FolderRef }
  sectionName?: string
  focusMessage?: string
}
function read<T>(key: string, otherwise: T): T {
  try {
    return JSON.parse(localStorage.getItem('hq.' + key) ?? 'null') ?? otherwise
  } catch {
    return otherwise
  }
}
function save(key: string, value: unknown) {
  try {
    localStorage.setItem('hq.' + key, JSON.stringify(value))
  } catch {
    toast('Your local settings could not be saved.')
  }
}
const defaults: Preferences = {
  theme: 'system',
  accent: 'bot',
  restoreBrowserTabs:true,
  rememberBrowserLogins:false,
  linkPreviews:true,
  openLinksIn:'system',
  spellcheck: true,
  commandSend: false,
  microphone: '',
  voice: '',
  speed: 1,
  voices: {},
  notifications: true,
  inboxAlerts: {},
  showBody: false,
  compact: false,
  inspector: true,
  sidebarWidth: 280,
  infoWidth: 320,
  browserWidth: 520,
  displayName: '',
  avatar: '',
  collapsed: ['Hidden Bots'],
  pinned: [],
  snippets: [],
  wordFixes:[],
  quickBoard:readQuickBoard(undefined),
  quickPage:'main',
  synced:[],
  appearance:{},sessionPrefs:{},providerPrefs:{},
  hiddenArtifacts: [],
  nativePins: [],
  workspacePins: defaultPins,
  tilePreviews: [],
  tilePage: 'main',
  sections: [],
  muted: [],
  muteUntil:{},
  disabledAlerts:[],
  approvalActions:false,
  seen: {},readMarks:{},pinnedLook:'faces',chatsUnder:'off',botChats:{},
  unread: [],
  roomOrder:{},rowOrder: [],
  last: 'default',
  timezone: '',
  showSteps: true,
  toolLayout: 'line',
  offlineChats: true,
  keepSteps: true,
  richCards: true,
  fileChanges: 'folded',
  readableThoughts: false,
  hiddenSuggestions: [],
  language: '',
  favorites: {},
  replyLinks: {},
}
const existingSettings=read<Partial<Preferences>|undefined>('settings',undefined)
const prefs = { ...defaults, ...existingSettings }
// Older desktop builds used the Sessions setting for the keyboard shortcut.
// Preserve that local choice once, before importing the native Sessions key.
prefs.askProjectOnShortcut ??= existingSettings?.askNewProject === true
// Installation defaults stay local. Only deliberate choices join the account's appearance preferences.
const installation=read<BusyMode|undefined>('busyInstallation',undefined)
const firstMode=installation==='steer'||installation==='auto'?installation:existingSettings?'steer':'auto'
export function sendMode(p:Preferences){return busyMode(p.appearance,firstMode)}
if (!prefs.inboxAlerts || typeof prefs.inboxAlerts !== 'object' || Array.isArray(prefs.inboxAlerts))
  prefs.inboxAlerts = {}
prefs.muteUntil=cleanMutes(prefs.muteUntil)
prefs.muted=Array.isArray(prefs.muted)?prefs.muted.filter(v=>typeof v==='string'):[]
prefs.disabledAlerts=Array.isArray(prefs.disabledAlerts)?prefs.disabledAlerts.filter(k=>Object.hasOwn(categories,k)):[]
prefs.approvalActions=prefs.approvalActions===true
prefs.quickBoard=readQuickBoard(prefs.quickBoard)
prefs.synced=Array.isArray(prefs.synced)?prefs.synced.filter(name=>syncNames.includes(name)):[]
for(const k of ['appearance','sessionPrefs','providerPrefs','readMarks','botChats','roomOrder','replyLinks'] as const)if(!prefs[k] || typeof prefs[k]!=='object' || Array.isArray(prefs[k]))prefs[k]={}
migrateControls(prefs)
if(typeof prefs.completionSound==='string'&&!Object.hasOwn(prefs.appearance,'hqn.completionSoundOn')&&
  !Object.hasOwn(prefs.appearance,'hqn.completionSoundVariant'))Object.assign(prefs,changeCue(prefs,prefs.completionSound))
prefs.wordFixes=Array.isArray(prefs.wordFixes)?prefs.wordFixes.filter(w=>w&&typeof w.heard==='string'&&typeof w.meant==='string'):[]
prefs.workspacePins = readPins(prefs.workspacePins)
prefs.snippets = Array.isArray(prefs.snippets)
  ? prefs.snippets.filter(
      (s) => s && typeof s.title === 'string' && typeof s.text === 'string' && typeof s.id === 'string',
    )
  : []
prefs.hiddenArtifacts = Array.isArray(prefs.hiddenArtifacts)
  ? prefs.hiddenArtifacts.filter((v) => typeof v === 'string')
  : []
prefs.nativePins = Array.isArray(prefs.nativePins)
  ? [...new Set(prefs.nativePins.filter((k) => typeof k === 'string'))]
  : []
for(const id of ['quick-actions','terminal'] as const)if(prefs.nativePins.includes(id)){
  prefs.workspacePins=readPins([...prefs.workspacePins,id])
  prefs.nativePins=prefs.nativePins.filter(key=>key!==id)
}
if (!Array.isArray(prefs.tilePreviews)) prefs.tilePreviews = []
export const useHQ = create<State>(() => ({
  windowTabs: readWindowTabs(read('windowTabs', [])),
  windowHistory: { history: [], index: -1 },
  taskSidebar: true,
  prefs,
  bots: [],
  localBots: [],
  active: prefs.last,
  key: keyFor(prefs.last),
  threads: {},
  status: 'connecting',
  info: 'activity',
  sessionsVisit: 0,
  manage: false,
  find: false,
  sidebarOpen: false,
  floatInfo: false,
  browserOpen: false,
}))
export const get = useHQ.getState
export const set = useHQ.setState
useHQ.subscribe((state, previous) => {
  if (state.windowTabs !== previous.windowTabs && state.host?.platform === 'darwin')
    save('windowTabs', state.windowTabs.filter((tab) => !tab.draftKey))
  const hash=state.host?.favoriteAccountDigest
  const board=state.prefs.quickBoard
  if(hash!==previous.host?.favoriteAccountDigest||board!==previous.prefs.quickBoard){
    if(hash!==previous.host?.favoriteAccountDigest&&state.quickNativeGateway)set({quickNativeGateway:undefined})
    if(hash)void nativeFavoriteGateway(board,hash).then(id=>{
      if(get().prefs.quickBoard===board&&get().host?.favoriteAccountDigest===hash)set({quickNativeGateway:id})
    }).catch(()=>{ /* An unverified native account stays unavailable. */ })
  }
})
export const current = () => get().threads[get().key]
export function findInChat(excerpt?: string) {
  const selection = window.getSelection()
  const transcript = document.querySelector('.chat .transcript-inner')
  const selected =
    selection && transcript?.contains(selection.anchorNode) && transcript.contains(selection.focusNode)
      ? selection.toString().trim()
      : ''
  guardBotInfo(() => set({
    find: { selection: excerpt ?? selected }, manage: false, modal: undefined, sidebarOpen: false,
    ...(window.innerWidth < 1050 && { browserOpen: false, reply: undefined, floatInfo: false }),
  }))
}
export const libraryKey = (s: State) => (s.key === keyFor(s.active) ? s.active : s.key)
export const activeBot = () => get().bots.find((b) => b.id === get().active)
function clearNotices(target:ClearNotices) {
  void window.hq?.call('clearNotices',target).catch(()=>{})
}
export async function changeReadOnly(enabled:boolean){
  const readOnly=await window.hq.call('gatewayReadOnly',{enabled})
  if(get().host)set({host:{...get().host!,readOnly}})
}
export function muteBot(profile:string,hours?:number|'forever'){
  pref(changeMute(get().prefs,profile,hours))
}
export function pref(changes: Partial<Preferences>) {
  const prev=get().prefs
  const prefs = { ...prev, ...changes }
  const {key,host}=get()
  if(typeof changes.inspector==='boolean'&&key&&host?.platform==='darwin'){
    const open={...prev.inspectorVisible}
    delete open[key]
    prefs.inspectorVisible={...Object.fromEntries(Object.entries(open).slice(-99)),[key]:changes.inspector}
  }
  if(prefs.restoreBrowserTabs!==prev.restoreBrowserTabs)rememberPages(prefs.restoreBrowserTabs)
  if(changes.notifications===false || changes.showBody===false)clearNotices({includeReminders:true})
  if(changes.approvalActions===false)clearNotices({category:'approvals'})
  for(const category of changes.disabledAlerts??[])if(!prev.disabledAlerts.includes(category))clearNotices({category,includeReminders:true})
  if(changes.muted || changes.muteUntil) for(const profile of new Set([...prefs.muted,...Object.keys(prefs.muteUntil)]))
    if(isMuted(prefs,profile))clearNotices({profile,includeReminders:true})
  set({ prefs })
  if(typeof window!=='undefined'&&window.hq?.utility)void window.hq.windowAction({action:'focusOwner',intent:{type:'preferences',changes}}).catch(toast)
  else save('settings', prefs)
}
export const toggle = <T extends string>(list: T[], key: T) =>
  list.includes(key) ? list.filter((k) => k !== key) : [...list, key]
export function modal(name?: Modal, target?: string) {
  // Keep the existing dialog as the fallback when macOS cannot create a
  // viewer window. No chat transcript, prompt, or draft goes to the viewer.
  const { host, key, bots, active } = get()
  if (isViewer(name) && host?.platform === 'darwin' && typeof window !== 'undefined' && !window.hq?.utility) {
    const bot = bots.find(b => b.id === (target ?? active) && !b.members)
    if (bot && window.hq?.windowAction) {
      const thread = current()
      const sid = thread?.profile === bot.id ? thread.sid : undefined
      const chatOnly = key !== keyFor(bot.id)
      set({modal:undefined,target:undefined})
      void window.hq.windowAction({action:'open',view:{kind:name,profile:bot.id,bots:[bot],sid,chatOnly}})
        .catch(() => {
          const now = get()
          if (now.key === key && now.host === host && !now.modal && !now.gatewayOpen && current()?.sid === sid)
            set({modal:name,target:bot.id})
        })
      return
    }
  }
  set({ modal: name, target, shortcutMemo:undefined, phoneRequest:undefined,sideRequest:undefined, shareRequest:undefined, modelRequest:undefined, sessionQuery:undefined, ...(!name ? { sectionName: undefined } : {}) })
}
export function openSide(key:string,selection?:string,question?:string){
  const thread=get().threads[key]
  if(!isOpenClaw(get().host)||!thread?.sid||key!==get().key)return toast('Open an OpenClaw conversation first.')
  set({modal:'sideChat',target:thread.profile,sideRequest:{key,profile:thread.profile,sid:thread.sid,selection,question}})
}
export function guardSettings(action: () => void) {
  const guard = get().guardSettingsClose
  if (guard) guard(action)
  else action()
}

export function guardWorkspace(action: () => void) {
  if (get().workEdit) set({ modal: undefined, discardWork: action })
  else action()
}

export async function guardBotInfo(action: () => void) {
  const guard = get().guardBotInfoClose
  if (!guard || (await guard())) action()
}

export function requestCloseBotInfo() {
  void guardBotInfo(() => set({ manage: false, sidebarOpen: false }))
}

export function workProfile() {
  const { workspace, active, bots } = get()
  const id = workspace?.profile || active
  return bots.some((b) => b.id === id && !b.members) ? id : 'default'
}

// Commit the route and remove inert before the next keystroke. A frame callback
// can both drop that key and steal focus from a control selected in the meantime.
export function showConversation(change: () => void) {
  flushSync(change)
  focusConversation()
}

export function focusConversation() {
  const s = get()
  if ((s.noChat && !s.sessionOrigin) || s.workspace || s.manage || s.modal || s.gatewayOpen || s.discardWork || s.sidebarOpen ||
      document.querySelector('dialog[open], :popover-open, [role="menu"]')) return
  const target = s.browserOpen ? '#browser-address'
    : s.reply ? '#reply-composer'
    : s.floatInfo ? '.inspector [role="tab"][aria-selected="true"]'
    : s.find ? '.find-bar input' : '#composer'
  document.querySelector<HTMLElement>(target)?.focus({ preventScroll: true })
}

// Only leaving Sessions via Chat or Escape restores the previous conversation.
// Actions on the new draft (Bot Info, writing tools, etc.) retain their target.
export function returnToBots() {
  const s = get()
  const origin = s.sessionOrigin
  const previous = origin && s.threads[origin.key]
  if (!origin || !previous || previous.archived || !s.bots.some(b => b.id === previous.profile && !b.hidden))
    return navigate('chat')
  if (s.recording) return toast('Finish recording before switching chats.')
  if (s.workEdit) return guardWorkspace(returnToBots)
  if (s.guardBotInfoClose) return void guardBotInfo(returnToBots)
  showConversation(() => set({
    ...leaveEmptyDraft(s), sessionPanel: undefined, sessionOrigin: undefined,
    key: origin.key, active: previous.profile, noChat: origin.noChat, workspace: undefined,
    manage: false, modal: undefined, target: undefined, sidebarOpen: false, browserOpen: false,
    floatInfo: false, reply: undefined, find: false,
  }))
  pref({ last: previous.profile, openDraft: origin.key === newDraftKey(previous.profile, previous.draftProject?.id)
    ? { profile: previous.profile, project: previous.draftProject } : undefined })
}

export function navigate(page: Destination | 'sessions' | 'chat', profile?: string, task?: string, taskView?: Workspace['taskView']) {
  if(window.hq?.utility&&page!=='skills'){
    void window.hq.windowAction({action:'focusOwner',intent:{type:'work',page,profile}}).catch(toast)
    return
  }
  const s = get()
  if (page !== 'chat' && !canOpenWork(s.host, page)) return toast('Open Local Hermes to use this tool.')
  if (page === 'skills') return modal('skills', profile || workProfile())
  if (s.recording && (page !== 'chat' || s.sessionOrigin)) return toast('Finish or discard your recording before leaving Chat.')
  const target = profile || (page === 'files' && !s.workspace ? s.active : workProfile())
  if (!task && page === s.workspace?.page && target === s.workspace.profile) return modal()
  guardWorkspace(() => {
    // Explicit profile routes are used by Expand Sessions and Search Sessions.
    if (page === 'sessions' && !profile && window.innerWidth >= 760 && !s.host?.readOnly) {
      if (!s.sessionPanel) return openSessionDraft()
      showConversation(() => set({ sessionPanel: 'open', workspace: undefined, modal: undefined, target: undefined, sidebarOpen: false }))
      return
    }
    const change = () => set({
      workspace: page === 'chat' ? undefined : { page, profile: target, task, taskView },
      ...(page === 'chat' ? { sessionPanel: undefined, sessionOrigin: undefined } : {}),
      modal: undefined,
      target: undefined,
      sidebarOpen: false,
    })
    if (page === 'chat') {
      showConversation(change)
      if (s.workspace && !get().noChat) markSeen(get().active)
    } else change()
  })
}

export function closeBrowser() {
  flushSync(() => set({ browserOpen: false }))
  if (get().workspace || get().modal || document.activeElement !== document.body) return
  if (get().find || get().reply || get().floatInfo) focusConversation()
  else document.getElementById('browser-toggle')?.focus({ preventScroll: true })
}

let browserRequest=0
export async function openBrowser(url?:string){
  const key=get().key,thread=current()
  if(!thread)return
  const ticket=++browserRequest
  const valid=()=>get().key===key && current()?.profile===thread.profile && current()?.sid===thread.sid &&
    ticket===browserRequest&&!get().workspace&&!get().modal
  if(thread.browserScope){
    if(url)newTab(thread.browserScope,url)
  }else{
    const {restoreBrowserTabs,rememberBrowserLogins}=get().prefs
    const scope=await startPages({profile:thread.profile,sid:thread.sid},restoreBrowserTabs,rememberBrowserLogins,url,valid,toast)
    if(!scope||!valid())return
    update(key,{browserScope:scope})
  }
  set({browserOpen:true,manage:false,sidebarOpen:false})
}
export function openWebLink(url:string){
  if(get().prefs.openLinksIn!=='chat'||!current()||get().workspace||get().modal){
    void window.hq.call('external',{url}).catch(toast)
    return
  }
  const key=get().key
  void guardBotInfo(()=>{if(get().key===key)void openBrowser(url)})
}
export function toggleBrowser(){
  if(get().browserOpen)return closeBrowser()
  if(get().guardBotInfoClose)return void guardBotInfo(toggleBrowser)
  void openBrowser()
}

export function chooseInfo(info:State['info']){
  const {key,prefs,host}=get()
  if(host?.platform==='darwin'&&key&&info!=='sessions'){
    const pages={...prefs.inspectorPages}
    delete pages[key]
    pref({...(window.innerWidth>=1050?{inspector:true}:{}),inspectorPages:{...Object.fromEntries(Object.entries(pages).slice(-99)),[key]:info}})
  }
  set({info})
}
export function openInspectorTab(info: State['info']) {
  const overlay = window.innerWidth < 1050
  flushSync(() => {
    chooseInfo(info)
    set({ browserOpen: false, reply: undefined, sidebarOpen: false, floatInfo: overlay })
    // An explicit shortcut starts at this Bot, even from a project or All Bots.
    if (info === 'sessions') set((s) => ({ sessionsVisit: s.sessionsVisit + 1 }))
    const origin = get().sessionOrigin
    if (!overlay && origin) set({sessionOrigin: {...origin, inspector: true}})
    else if (!overlay && !get().prefs.inspector) pref({ inspector: true })
  })
  document.getElementById('info-tab-' + (info==='helpers'?'activity':info))?.focus({ preventScroll: true })
}

export function openOtherChats() {
  if (get().host?.platform !== 'darwin') return modal('otherChats')
  openInspectorTab('sessions')
  if (matchMedia('(pointer: fine)').matches)
    document.querySelector<HTMLInputElement>('#info-panel-sessions input[type="search"]')?.focus()
}

export function toggleInfo() {
  const origin = get().sessionOrigin
  if (origin && window.innerWidth >= 1050) {
    set({ sessionOrigin: { ...origin, inspector: !origin.inspector || get().browserOpen }, browserOpen: false, sidebarOpen: false })
    return
  }
  if (get().browserOpen) {
    set({ browserOpen: false, reply: undefined, sidebarOpen: false })
    if (window.innerWidth < 1050) set({ floatInfo: true })
    else if (!get().prefs.inspector) pref({ inspector: true })
    return
  }
  if (get().reply) {
    set({ reply: undefined })
    return
  }
  if (get().floatInfo) showConversation(() => set({ floatInfo: false }))
  else if (window.innerWidth < 1050) set({ floatInfo: true, sidebarOpen: false })
  else if (document.activeElement?.closest('.sessions-inspector')) showConversation(() => pref({ inspector: false }))
  else pref({ inspector: !get().prefs.inspector })
}
export function openAgent(
  page: import('./shared/agent').AgentPage = 'settings',
  query?: string,
  profile?: string,
  commandDraft?: string,
) {
  const { host } = get()
  if (!canOpenAgent(host, page, query))
    return toast(isOpenClaw(host) ? 'This tool is unavailable on this gateway.' : 'Open Local Hermes to use this tool.')
  const target = profile || workProfile()
  set({ modal: 'agent', target, agentRoute: { page, query, commandDraft } })
}
export function settings(tab: SettingsTab = 'General', target = workProfile(), focus?: string) {
  if (!canOpenPreference(get().host, tab)) return toast('This setting requires a Hermes gateway.')
  set({ modal: 'agent', target, agentRoute: { page: 'preferences', tab, focus } })
}
let noticeTimer = 0
if(!installation)save('busyInstallation',firstMode)
export function toast(message: unknown) {
  window.clearTimeout(noticeTimer)
  set({ notice: errorText(message) })
  noticeTimer = window.setTimeout(() => set({ notice: undefined }), 4400)
}
export function update(key: string, change: Partial<Thread> | ((thread: Thread) => Thread)) {
  const previous=get().threads[key]
  set((state) => {
    const old = state.threads[key]
    if (!old) return state
    const next = typeof change === 'function' ? change(old) : { ...old, ...change }
    if(old.busyThread&&!next.running){
      return {threads:{...state.threads,[key]:{...next,busyThread:undefined,returning:!old.busyThread.optedOut}}}
    }
    return { threads: { ...state.threads, [key]: next } }
  })
  const updated=get().threads[key]
  if(previous && updated && !updated.submitting && ((previous.files!==updated.files && (previous.files.length || updated.files.length)) || previous.links!==updated.links)) void persistFiles(key,updated.profile,updated.files,toast,updated.links)
}
export function setDraft(text: string, key = get().key) {
  update(key, { draft: text })
  save('draft:' + key, text)
}
export function patchBot(profile: string, values: Partial<Bot>) {
  set((s) => ({ bots: s.bots.map((bot) => (bot.id === profile ? { ...bot, ...values } : bot)) }))
}
export function placedRoom(room:Parameters<typeof roomBot>[0]):Bot {
  const bot=roomBot(room)
  const image=read<string>('group-photo:'+bot.id,'')
  if(typeof image==='string'&&image.startsWith('data:image/webp;base64,')&&image.length<500000)bot.image=image
  const placement=get().prefs.roomOrder[bot.id]
  if(!placement)return bot
  bot.hidden=placement.hidden===true
  bot.pinned=!bot.hidden&&placement.pinned===true
  if(typeof placement.section==='string'&&placement.section.trim())bot.section=placement.section
  return bot
}
export function setGroupPhoto(profile:string,image:string|null){
  if(!profile.startsWith('room:'))throw Error('Choose a group.')
  if(image&&(!image.startsWith('data:image/webp;base64,')||image.length>=500000))throw Error('Choose a smaller group photo.')
  const key='hq.group-photo:'+profile
  try{
    if(image)localStorage.setItem(key,JSON.stringify(image))
    else localStorage.removeItem(key)
  }catch{throw Error('There’s no space for this photo on the device.')}
  patchBot(profile,{image:image||undefined})
}
export function forgetRoom(id:string){
  removeTabDestination(id)
  const {prefs}=get()
  const { [id]:drop,...roomOrder }=prefs.roomOrder
  const remove=(values:string[])=>values.filter(key=>key!==id)
  pref({roomOrder,pinned:remove(prefs.pinned),rowOrder:remove(prefs.rowOrder),unread:remove(prefs.unread),muted:remove(prefs.muted)})
  localStorage.removeItem('hq.group-photo:'+id)
  clearNotices({profile:id})
}
function placeRoom(profile:string,changes:BotEdit){
  const {bots,prefs}=get()
  const room=bots.find(b=>b.id===profile&&b.members)
  if(!room)throw Error('Refresh this group before moving it.')
  const hidden=changes.hidden??room.hidden
  const pinned=!hidden&&(changes.pinned??room.pinned)
  if(pinned&&!room.pinned&&bots.filter(b=>b.pinned&&!b.hidden).length>=6)throw Error('Unpin a Bot before adding another.')
  const placement={hidden,pinned,section:changes.section?.trim()||room.section}
  const order=prefs.pinned.filter(id=>id!==profile)
  pref({roomOrder:{...prefs.roomOrder,[profile]:placement},
    pinned:pinned&&prefs.pinned.includes(profile)?prefs.pinned:pinned?[...order,profile]:order})
  patchBot(profile,placement)
}
export async function editBot(profile: string, changes: BotEdit) {
  if(profile.startsWith('room:')&&changes.name===undefined){placeRoom(profile,changes);return}
  if(get().host?.readOnly && !isOpenClaw(get().host))throw Error(readOnlyMessage)
  if (profile.startsWith('room:')) {
    if(!changes.name?.trim()||changes.name.trim().length>80)throw Error('Use a group name of 1 to 80 characters.')
    const group=get().bots.find(b=>b.id===profile&&b.members)
    if(!group)throw Error('This group is no longer available.')
    if(get().bots.some(b=>b.id!==profile&&b.members&&b.name.toLocaleLowerCase()===changes.name!.trim().toLocaleLowerCase()))throw Error('This group name is already in use.')
    const state=await window.hq.rpc('default','groups.state',{room_id:profile.slice(5)})
    if(state.room?.room_id!==profile.slice(5)||state.room.revision!==group.roomRevision||state.room.disbanded_at)throw Error('This group changed. Refresh and try again.')
    const { room } = await window.hq.rpc('default', 'groups.rename', {
      room_id: profile.slice(5),
      name: changes.name.trim(),
      event_id: crypto.randomUUID(),
    })
    patchBot(profile, { name: room.name, roomRevision: room.revision })
    return
  }
  const updated = await window.hq.call('edit', { profile, changes })
  const { photoData, head, headRevision: _revision, ...metadata } = changes
  patchBot(profile, {
    ...metadata,
    ...(changes.name ? { name: updated.name } : {}),
    pendingSave:updated.pendingSave,
    ...(head !== undefined || changes.shape || photoData !== undefined ? {
      head: updated.head, usesDefaultFace: updated.usesDefaultFace, headRevision: updated.headRevision, avatarRevision: updated.avatarRevision,
      shape: updated.shape, color: updated.color,
      ...(!updated.pendingSave ? { photo: updated.photo, image: updated.image, avatarChecked: !!updated.image } : {}),
    } : {}),
  })
  if (changes.pinned) pref({ pinned: [...get().prefs.pinned.filter((id) => id !== profile), profile] })
  return updated.pendingSave
}
let changingHandle = false
export async function changeBotHandle(bot: Bot, confirmation: string, next: string) {
  if (changingHandle) throw Error('Wait for the current handle change to finish.')
  const state = get()
  const profile = bot.id
  if (state.host?.readOnly) throw Error(readOnlyMessage)
  if (state.status !== 'online' || bot.primary || bot.members || profile === 'default' ||
      confirmation !== profile || !state.bots.some(b => b.id === profile && b.name === bot.name))
    throw Error('Confirm an available Bot by its current handle.')
  const issue = handleIssue(next, state.bots.map(b => b.id))
  if (issue) throw Error(issue)
  if (state.bots.some(b => b.appRoom && b.members?.includes(profile)))
    throw Error('Remove this Bot from its Mac-only groups before changing the handle.')
  if (state.recording || state.workEdit || state.reply || Object.values(state.threads).some(t =>
    t.profile === profile && (t.loading || t.running || t.submitting || t.prompts.length || t.queued.length ||
      t.files.length || t.links?.length || t.quoted || t.branch || t.draftProject ||
      t.rows.some(m => m.delivery === 'failed' || m.delivery === 'unknown'))))
    throw Error('Finish active work, replies and requests, and resolve any draft files for this Bot first.')
  if (Object.values(state.threads).some(t => t.profile === next))
    throw Error('A previous Bot used this handle. Close its chats or use another handle.')
  const move = prepareTextDrafts(localStorage, profile, next)
  renamePreferences(state.prefs, profile, next, state.host?.gatewayId, state.quickNativeGateway) // Check for conflicting local data before the network write.
  // A registry rescan can briefly contain both handles. A normal polling
  // update must not route the active conversation or draft to another Bot.
  changingHandle = true
  ++rosterVersion
  const {bot:renamed,cleanupFailed} = await window.hq.call('changeBotHandle', {
    profile, confirmation, next, displayName: bot.name,
  }).finally(() => { changingHandle = false })
  if (renamed.id !== next) throw Error('Refresh Bots to check the changed handle.')
  ++rosterVersion
  const s = get()
  let warning = cleanupFailed
  try { move() } catch { warning = true }
  try { pref(renamePreferences(s.prefs, profile, next, s.host?.gatewayId, s.quickNativeGateway)) } catch { warning = true }
  const threads: State['threads'] = {}
  for (const [key,t] of Object.entries(s.threads)) {
    if (t.profile !== profile) { threads[key] = t; continue }
    loading.delete(key)
    deferred.delete(key)
    if (t.browserScope)
      usePages.setState(all=>Object.fromEntries(Object.entries(all).filter(([k])=>k!==t.browserScope)),true)
    const fresh = next + key.slice(profile.length)
    threads[fresh] = { ...emptyThread(next, t.requested), draft:t.draft, draftTitle:t.draftTitle, title:t.draftTitle }
  }
  const key = s.active === profile ? next + s.key.slice(profile.length) : s.key
  renameTabDestination(profile, next)
  set({
    bots: [...s.bots.filter(b => b.id !== next && b.id !== profile), renamed],
    active: s.active === profile ? next : s.active, key, threads,
    workspace: s.workspace?.profile === profile ? {...s.workspace, profile:next} : s.workspace,
    browserOpen: s.active === profile ? false : s.browserOpen,
    modal: undefined, target: undefined,
    quickDrafts: Object.fromEntries(Object.entries(s.quickDrafts??{}).map(([k,v]) =>
      [k,v.profile === profile ? {...v,profile:next} : v])),
  })
  if (s.active === profile && !key.startsWith(keyFor(next,'draft-'))) void loadChat(key)
  void loadRoster('poll')
  toast(warning ? 'Handle updated. Check local drafts and offline data before continuing.' : 'Bot handle changed to @' + next + '.')
}

export async function removeBot(bot:Bot,confirmation:string){
  const state=get()
  const id=bot.id
  if(state.host?.readOnly)throw Error(readOnlyMessage)
  if(id==='default'||bot.primary||bot.members||!state.bots.some(b=>b.id===id)||id!==confirmation)
    throw Error('Confirm an eligible Bot by its handle.')
  if(state.status!=='online')throw Error('Connect to this Bot before deleting it.')
  if(Object.values(state.threads).some(t=>t.profile===id&&(t.running||t.submitting||t.prompts.length)))
    throw Error('Finish pending chats and requests for this Bot first.')
  const result=await window.hq.call('deleteBot',{profile:id,displayName:bot.name,confirmation})
  if(!result.removed)throw Error('The gateway did not confirm deletion.')
  creditClaims.forget(id)
  ++rosterVersion
  const {active,bots,threads,prefs}=get()
  const rest=bots.filter(b=>b.id!==id)
  const prefix=keyFor(id)
  for(const [key,t] of Object.entries(threads))if(t.profile===id){
    loading.delete(key);deferred.delete(key)
    if(t.browserScope)usePages.setState(all=>Object.fromEntries(Object.entries(all).filter(([k])=>k!==t.browserScope)),true)
  }
  for(const key of Object.keys(localStorage))if(key.startsWith('hq.draft:'+prefix))localStorage.removeItem(key)
  const omit=<T,>(values:Record<string,T>)=>Object.fromEntries(Object.entries(values).filter(([key])=>key!==id&&!key.startsWith(prefix)))
  const drop=(values:string[])=>values.filter(value=>value!==id&&!value.startsWith(prefix))
  pref({pinned:drop(prefs.pinned),rowOrder:drop(prefs.rowOrder),seen:omit(prefs.seen),readMarks:omit(prefs.readMarks),botChats:omit(prefs.botChats),unread:drop(prefs.unread),
    muted:drop(prefs.muted),muteUntil:omit(prefs.muteUntil),favorites:omit(prefs.favorites),voices:omit(prefs.voices)})
  set({quickDrafts:Object.fromEntries(Object.entries(get().quickDrafts??{}).filter(([,entry])=>entry.profile!==id))})
  const destination=rest.find(b=>b.id==='default')??rest.find(b=>!b.hidden)
  if(id===active&&destination)await selectBot(destination.id)
  removeTabDestination(id)
  set({bots:rest,threads:omit(get().threads),modal:undefined,target:undefined})
  if(result.cleanupFailed)toast('Bot deleted. Some local data could not be cleared. Unlock secure storage and clear offline data in Settings.')
  void loadRoster('poll')
}
export function markSeen(profile: string, time = Date.now(),all=false) {
  const { seen, unread } = get().prefs
  const t=current()
  if(all) clearNotices({profile})
  else if(t?.profile===profile && (t.sid||profile.startsWith('room:'))) clearNotices({profile,sid:profile.startsWith('room:')?undefined:t.sid})
  if(!all && t?.profile===profile && (t.requested||get().key!==keyFor(profile)))return
  const s=get()
  const changed=localMark(s,profile,false,all)
  pref({seen:{...seen,[profile]:Math.max(seen[profile]??0,time)},unread:unread.filter(k=>k!==profile),...changed})
}
export function markUnread(profile:string){
  const s=get()
  pref({unread:[...new Set([...s.prefs.unread,profile])],...localMark(s,profile,true,true)})
}
export function hasUnread(b: Bot, p: Preferences) {
  return p.unread.includes(b.id) || (p.seen[b.id] !== undefined && b.lastActive > p.seen[b.id] + 1000)
}

let rosterVersion = 0
let setupRequest:string|undefined
let setupPaused=false
export function cancelSetup(){
  if(get().bots.length||get().status!=='connecting'||!setupRequest)return
  const id=setupRequest
  setupRequest=undefined
  setupPaused=true
  ++rosterVersion
  set({status:'offline',error:undefined})
  void window.hq.call('cancelSetup',{id}).catch(toast)
}
// A native save changes the face record first, then replaces the shared image.
// If we catch it halfway through, check the same revision once more.
async function fetchPortrait(bot: Bot, version: number, followUp = false) {
  const { id, avatarRevision } = bot
  function matches() {
    const current = get().bots.find((row) => row.id === id)
    return (
      version === rosterVersion &&
      current &&
      !current.pendingSave &&
      current.avatarRevision === avatarRevision &&
      (avatarRevision || current.photo) &&
      current.image === bot.image
    )
  }
  if (!matches()) return
  try {
    const asset = await window.hq.rpc(id, 'profiles.get_asset', { name: id, asset: 'avatar' })
    if (
      !matches() ||
      !asset.found ||
      !asset.data ||
      !/^data:image\/(png|jpeg|webp|gif);base64,/.test(asset.data)
    )
      return
    const photo = !avatarRevision || !isHeadMirror(asset.data)
    const image = photo ? asset.data : undefined
    patchBot(id, { photo, avatarChecked: true, image })
    if (followUp && image === bot.image) window.setTimeout(() => void fetchPortrait(bot, version), 10000)
  } catch {
    // Leave the saved face visible and retry on the next preview refresh.
  }
}

let refreshingFaces = false
// The session summaries don't carry profile changes. Update only the picture
// on focus and on the regular 45-second poll, without reopening a conversation.
async function refreshFaces() {
  if (refreshingFaces || get().status !== 'online' || isOpenClaw(get().host)) return
  refreshingFaces = true
  const version = rosterVersion
  const before = new Map(get().bots.map((bot) => [bot.id, bot]))
  try {
    const roster = await window.hq.call('roster', {
      setupId:setupRequest,})
    if (version !== rosterVersion) return
    for (const next of roster) {
      const old = before.get(next.id)
      if (
        !old ||
        old.hidden ||
        old.members ||
        (old.headRevision === next.headRevision && old.avatarRevision === next.avatarRevision)
      )
        continue
      const current = get().bots.find((bot) => bot.id === next.id)
      if (
        !current ||
        current.pendingSave ||
        current.headRevision !== old.headRevision ||
        current.avatarRevision !== old.avatarRevision ||
        (next.headRevision ?? 0) < (old.headRevision ?? 0)
      )
        continue
      const { head, headRevision, color, shape, avatarRevision } = next
      const image = avatarRevision ? current.image : undefined
      patchBot(next.id, {
        head,
        headRevision,
        color,
        shape,
        avatarRevision,
        image,
        photo: !!image || next.photo,
        avatarChecked: false,
      })
      if (avatarRevision) window.setTimeout(() => void fetchPortrait({ ...next, image }, version, true), 2000)
    }
  } catch {
    // A failed background read must not interrupt the chat or drop an edit.
  } finally {
    refreshingFaces = false
  }
}

async function hydrate(b: Bot, version: number) {
  if (b.members) return
  const { id } = b
  if (!b.avatarChecked && (b.avatarRevision || (b.photo && !b.image))) void fetchPortrait(b, version)
  try {
    const summary = await window.hq.call('preview', { profile: id })
    if (version !== rosterVersion) return
    const fresh = get().bots.find((x) => x.id === id)
    if (!fresh || (fresh.lastActive > (summary.lastActive ?? 0) && fresh.preview)) return
    patchBot(id, summary)
    const seen = get().prefs.seen
    if (summary.lastActive && seen[id] == null) pref({ seen: { ...seen, [id]: summary.lastActive } })
  } catch {
    /* A sleeping bot still has its saved identity and an explicit retry on open. */
  }
}
async function previews(bots: Bot[], version: number) {
  const pool = bots.filter((b) => !b.hidden)
  await Promise.all(
    [0, 1, 2].map(async () => {
      while (pool.length && version === rosterVersion) {
        await hydrate(pool.shift()!, version)
      }
    }),
  )
}
export async function loadRoster(mode: 'boot' | 'refresh' | 'retry' | 'start' | 'poll' = 'refresh') {
  if (changingHandle) return
  const version = ++rosterVersion
  setupPaused=false
  setupRequest=!get().bots.length&&mode!=='poll'?crypto.randomUUID():undefined
  if (mode !== 'poll') set({ error: undefined, status: get().bots.length && get().status==='online' ? 'online' : 'connecting' })
  try {
    const roster = await window.hq.call('roster', {
      restart: mode === 'retry' || mode === 'start',
      start: mode === 'start',
    })
    if (version !== rosterVersion) return
    // Read the negotiated catalog support and effective device permissions
    // after sign-in. Neither is known when the window first requests its host.
    const host = get().host
    if (isOpenClaw(host) && (mode !== 'poll' || !host?.clawCatalogs ||
        !!host.deviceReadOnly !== roster.some(bot=>bot.gatewayReadOnly))) {
      const policy = await window.hq.call('host', undefined)
      if (version !== rosterVersion) return
      set({host:policy})
    }
    const bots = roster.map((b) => {
      const old = get().bots.find((x) => x.id === b.id)
      return {
        ...b,
        ...(b.avatarRevision && b.avatarRevision === old?.avatarRevision && old.avatarChecked
          ? { image: old.image, photo: old.photo, avatarChecked: mode === 'poll' }
          : b.photo && !b.avatarRevision ? { image: b.image ?? old?.image } : {}),
        preview: old && old.session===b.session && (!b.preview || old.lastActive>=b.lastActive) ? old.preview : b.preview,
        session: b.session || old?.session,
        lastActive: Math.max(old?.lastActive||0,b.lastActive||0),
      }
    })
    let existing = get().bots.filter((b) => b.members)
    const restoreRoom = get().active.startsWith('room:')
    const rooms = isOpenClaw(get().host) ? Promise.resolve([]) : window.hq
      .rpc('default', 'groups.list', {})
      .then((res) => res.rooms.map(placedRoom))
      .catch(() => existing)
    if (restoreRoom) {
      existing = await rooms
      if (version !== rosterVersion) return
    }
    const rosterNow=[...bots,...existing]
    const destination =
      bots.find((b) => b.id === get().active) ||
      existing.find((b) => b.id === get().active) ||
      bots.find((b) => !b.hidden) ||
      bots[0]
    if (!destination) throw new Error('No Bots found. Check your gateway and sign-in.')
    const warm=current()?.cachedAt
    set({ bots:rosterNow, localBots: [], localGuide: false, installation: undefined, status: 'online', error: undefined })
    if(mode!=='poll') void restoreAttachments(get,set,(key)=>read('draft:'+key,''),()=>version===rosterVersion)
      .catch(()=>toast('Unable to restore file selections. Check secure storage.'))
    if (
      !current() || warm ||
      mode === 'retry' ||
      mode === 'start' ||
      mode === 'refresh' ||
      get().active !== destination.id
    ) {
      // A roster refresh behind a workspace must not leave a branch or drop an open reply.
      if (get().key.startsWith(keyFor(destination.id,'draft-')) && current()) {
        // Local new-chat drafts have no session to resume yet.
      } else if ((get().workspace || get().noChat || isOpenClaw(get().host)) && current() && get().active === destination.id) {
        if (!current().submitting && !get().key.includes('::draft-')) void loadChat(get().key, true)
      } else
        void selectBot(
          destination.id,
          get().active === destination.id ? current()?.requested : undefined,
          true,
        )
    }
    void previews(bots, version)
    if (!restoreRoom)
      void rooms.then((rows) => {
        if (version === rosterVersion) set((s) => ({ bots: [...s.bots.filter((b) => !b.members), ...rows] }))
      })
  } catch (error) {
    if (version === rosterVersion) {
      const recovery = get().bots.length ? undefined : await window.hq.call('localRoster', undefined).catch(() => undefined)
      if (version === rosterVersion) set({
        status: 'offline', error: errorText(error),
        localBots: recovery?.bots ?? [], installation: recovery?.installation,
      })
    }
  }
}

async function roomPage(room_id: string, until: number, limit = 180, complete = false,
  state?: GroupState): Promise<Page & { groupPause?: string }> {
  const start = Math.max(0, until - limit)
  const log = await window.hq.rpc('default', 'groups.log', { room_id, since_seq: start, limit })
  if (log.events.some(e => e.room_id && e.room_id !== room_id))
    throw Error('This gateway returned history for a different group. Refresh the group and try again.')
  const contiguous = log.events.length === until - start && log.events.every((e,i) => e.seq === start + i + 1)
  if (complete && !contiguous)
    throw Error('This gateway did not return the entire group history. Nothing was exported.')
  const room = state?.room ? roomBot(state.room) : get().bots.find(b => b.id === 'room:' + room_id)
  const rows: Message[] = []
  for (const e of log.events) {
    if (e.seq > until && until > 0) continue
    const member = e.kind === 'message.member' || e.actor.kind === 'member'
    const actor = roomAuthor(room, e.actor)
    const author = actor.name || (actor.profile && get().bots.find(b => b.id === actor.profile && !b.members)?.name)
      || e.actor.profile || e.actor.id
    const base = {
      id: e.event_id,
      time: millis(e.created_at),
      roomThread: string(e.payload.thread_id) || e.event_id,
    }
    if (['message', 'message.member', 'message.user'].includes(e.kind)) {
      if (hiddenMessage(e.payload)) continue
      const body = displayText(e.payload)
      const text = member ? responseText(assistantText(e.payload, body)) : requestText(body)
      const files = roomAttachments(room_id, e.event_id, e.payload.attachments)
      if (!text && !files.length) continue
      rows.push({
        ...base,
        role: member ? 'assistant' : 'user',
        text,
        files,
        author: member ? author : e.actor.id.startsWith('cron') ? 'Scheduled' : undefined,
        authorID: member ? actor.id : e.actor.id,
        ...rowReactions(e.payload),
      })
    } else if (e.kind === 'turn.failed' || e.kind === 'member.unavailable') {
      rows.push({
        ...base,
        role: 'error',
        author,
        text: string(e.payload.error || e.payload.reason) || 'This Bot couldn’t respond.',
      })
    } else if (e.kind === 'room.stop_requested') rows.push({ ...base, role: 'note', text: 'Stopped' })
  }
  const groupPause = state && contiguous && !log.has_more && (log.latest_seq == null || log.latest_seq === until)
    ? roomPause(log.events, state.driver_status) : undefined
  return { rows, next: start ? String(start) : undefined, groupPause }
}
function withGroupDismissals(rows: Message[], group?: Chat['appGroup']) {
  for (const {anchor, receipt} of group?.dismissals ?? []) {
    if (rows.some(row => row.id === anchor)) rows = insertReceipt(rows, receipt, anchor)
  }
  return rows
}
async function readRoom(profile:string,previous?:Thread):Promise<Chat>{
  const room_id = profile.slice(5)
  const state:GroupState = await window.hq.rpc('default', 'groups.state', { room_id })
  if(state.room?.room_id!==room_id||state.room.disbanded_at)throw Error('This group is no longer available.')
  const [page,methods]=await Promise.all([
    roomPage(room_id,state.room.latest_seq??0,180,false,state),
    state.app?appMethods:previous?.groupMethods??window.hq.rpc('default','groups.capabilities',{}).then(r=>r.methods).catch(()=>undefined)
  ])
  const roomFiles=!!methods?.includes('groups.attachment.upload')
  const bot = get().bots.find((b) => b.id === profile)
  if (bot && state.room.revision !== bot.roomRevision) patchBot(profile, placedRoom(state.room))
  return {
    sid: room_id,
    ...page,
    rows: withGroupDismissals(page.rows, state.app),
    roomFiles,
    queued: [],
    generation: 0,
    running: !!state.driver_status?.working,
    prompts: state.app?.prompts ?? [],
    appGroup: state.app ? {
      activity: state.app.activity, holds: state.app.holds, holdDetection: state.app.holdDetection,
      omitted: state.app.omitted, retry: state.app.retry, reconcile: state.app.reconcile, dismissals: state.app.dismissals,
    } : undefined,
    groupActions: state.driver_status?.pending_actions,
    groupMethods:methods,groupActivity:state.driver_status?.member_activity,
    groupError:state.driver_status?.last_error||undefined,
  }
}
async function historyPage(profile: string, sid: string, cursor: string) {
  return profile.startsWith('room:')
    ? roomPage(sid, Number(cursor))
    : window.hq.call('history', { profile, sid, cursor })
}
let requestN = 0
const loading = new Map<string, number>()
const deferred = new Map<string, DesktopEvent[]>()
const streamDeltas = new Map<string, Extract<DesktopEvent, { kind: 'chat' }>[]>()
let streamFrame = 0
const isStreamDelta = (ev: DesktopEvent): ev is Extract<DesktopEvent, { kind: 'chat' }> =>
  ev.kind === 'chat' && (ev.type === 'message.delta' || ev.type === 'thinking.delta' || ev.type === 'reasoning.delta')

function flushDeltas(only?: string) {
  if (!streamDeltas.size) return
  if (only) {
    const batch = streamDeltas.get(only)
    if (!batch?.length) return
    streamDeltas.delete(only)
    if (!streamDeltas.size && streamFrame) {
      cancelAnimationFrame(streamFrame)
      streamFrame = 0
    }
    if (get().threads[only]) {
      update(only, (old) => batch.reduce((thread, ev) => eventIn(thread, ev), old))
    }
    return
  }
  if (streamFrame) {
    cancelAnimationFrame(streamFrame)
    streamFrame = 0
  }
  const pending = [...streamDeltas.entries()]
  streamDeltas.clear()
  for (const [k, batch] of pending) {
    if (batch.length && get().threads[k]) {
      update(k, (old) => batch.reduce((thread, ev) => eventIn(thread, ev), old))
    }
  }
}

function replay(key: string) {
  flushDeltas(key)
  const items = deferred.get(key) || []
  deferred.delete(key)
  for (const item of items) receive(item)
}
export async function loadChat(key: string, quiet = false, connect?: 'retry' | 'start') {
  flushDeltas(key)
  const thread = get().threads[key]
  if (!thread || thread.submitting || loading.has(key) || (!thread.sid&&key.includes('::draft-'))) return
  // One OpenClaw socket serves all Bots. Reconnect through the roster so the
  // window and its open chats see the same device permissions and identity.
  if (connect && isOpenClaw(get().host) && get().status !== 'online') {
    if (get().status === 'offline') await loadRoster('retry')
    return
  }
  const { profile, requested } = thread
  const id = ++requestN
  loading.set(key, id)
  if (!quiet) update(key, { loading: true, error: undefined })
  try {
    const chat = profile.startsWith('room:')
      ? await readRoom(profile, quiet ? thread : undefined)
      : await window.hq.call('open', { profile, sid: thread.sid || requested, connect, showCards: get().prefs.richCards })
    if (loading.get(key) !== id) return
    const review= chat.sid ? await window.hq.call('recoveryReview',{profile,sid:chat.sid})
      .catch(()=>{toast('Unable to check unconfirmed messages. Review this chat before resending.')}) : undefined
    if (loading.get(key)!==id || get().threads[key]?.submitting) return
    const arrived=new Set(review?.accepted)
    for(const confirmed of arrived)retries.delete(confirmed)
    const restored:Message[]=[]
    for(const {payload,time,admission} of review?.waiting??[]){
      if(payload.profile!==profile||!chat.sid||payload.sid!==chat.sid||removedSends.has(payload.id))continue
      retries.set(payload.id,payload)
      restored.push({id:payload.id,role:'user',time,files:payload.files,...(voiceRecordMessage(payload.text) ?? {text:requestText(payload.text)}),
        delivery:'unknown',run:admission,roomThread:payload.roomThread})
    }
    update(key, (old) => {
      const same = chat.sid === old.sid
      const pending = same?old.rows.filter((m) => (m.delivery === 'failed' || m.delivery === 'unknown') && !arrived.has(m.id)):[]
      for(const item of restored) {
        const prior=pending.find(p=>p.id===item.id)
        if(!prior)pending.push(item)
        else if(item.files?.some(f=>f.missing))pending[pending.indexOf(prior)]={...prior,files:item.files}
      }
      pending.sort((a,b)=>a.time-b.time)
      let rows = chat.rows
      const first = rows[0]?.id
      const index = same && first ? old.rows.findIndex((m) => m.id === first) : -1
      if (index > 0)
        rows = mergeMessages(
          old.rows
            .slice(0, index)
            .filter(
              (m) =>
                m.id.startsWith('row:') ||
                m.id.startsWith('entry:') ||
                (profile.startsWith('room:') && !m.delivery),
            ),
          rows,
        )
      const continuing =
        same && chat.running && chat.generation === old.generation && chat.epoch === old.epoch
      const partial = continuing ? old.rows.filter((m) => m.pending && !m.id.startsWith('row:')) : []
      const liveRows = mergeMessages(rows, [...partial, ...pending])
      const prompts = chat.prompts.map(q => withToolExplanation(q, liveRows, continuing ? old.turn?.id : undefined))
      return {
        ...old,
        ...chat,
        source: mergeSession(same || old.requested === chat.sid ? chatOrigin(old) : undefined, chatOrigin(chat)).source ?? undefined,
        helpers: same ? old.helpers : undefined,
        todoRun:chat.todoRun||(same&&old.todos?.revision===chat.todos?.revision?old.todoRun:undefined),
        cachedAt: undefined,
        promptDisconnected: false,
        prompts: same
          ? prompts.map((q) =>
              restoreQuestion(
                old.prompts.find((p) => p.id === q.id && p.rpc === q.rpc),
                q,
              ),
            )
          : prompts,
        rows: liveRows,
        next: index > 0 ? old.next : chat.next,
        activity: chat.running ? (continuing ? old.activity : undefined) || 'Thinking…' : undefined,
        loading: false,
        error: undefined,
        readonly: chat.readonly,
        streamId: continuing ? old.streamId : undefined,
        segmentBuffer: continuing ? old.segmentBuffer : undefined,
        turn: continuing ? old.turn : undefined,
        pendingThought:continuing?old.pendingThought:undefined,
        waitingReason:continuing?old.waitingReason:undefined,
        thinkingSince:continuing?old.thinkingSince:undefined,
        thinkingMs:continuing?old.thinkingMs:undefined,
        compacting:continuing?old.compacting:undefined,
      }
    })
    if (!requested && !key.includes('::draft-')) {
      const rows = get().threads[key]?.rows ?? chat.rows
      const last = lastShownMessage(rows, profile.startsWith('room:'))
      patchBot(profile, {
        preview: short(cleanPreviewText(last?.text), 180),
        lastActive: chat.rows.at(-1)?.time ?? 0,
        session: chat.sid,
      })
    }
  } catch (e) {
    update(key, { loading: false, error: errorText(e) })
  } finally {
    loading.delete(key)
    replay(key)
  }
}
export async function reviseTurn(
  key: string,
  mid: string,
  action: TurnAction,
  text: string,
  expected: Pick<Thread, 'sid' | 'revision' | 'generation'>,
) {
  const thread = get().threads[key]
  if (
    get().key !== key ||
    !thread?.sid ||
    thread.revision === undefined ||
    expected.sid !== thread.sid ||
    expected.revision !== thread.revision ||
    expected.generation !== thread.generation ||
    loading.has(key)
  )
    throw Error('This conversation changed. Refresh it and review the turn again.')
  const { profile, sid, revision, generation } = thread
  if (get().status !== 'online' || get().recording || lockedSession(profile, sid))
    throw Error('Reconnect and finish any active work first.')
  const reason = turnBlocker(thread)
  if (reason) throw Error(reason)
  const boundary = turnBoundary(thread, mid, action)
  if (!boundary) throw Error('Select a saved request in this conversation.')
  const prompt = action === 'regenerate' ? boundary.target.text : text.trim()
  if (action !== 'rewind' && !prompt) throw Error('Enter a message before sending.')
  update(key, { submitting: true })
  let result
  try {
    result = await window.hq.call('sessionAction', {
      action: 'rewind',
      profile,
      sid,
      row: boundary.row,
      revision,
      generation,
    })
  } finally {
    update(key, { submitting: false })
    replay(key)
  }
  // The rewind and the replacement turn are separate Hermes operations. Keep
  // the reviewed replacement as a recoverable draft until the fresh head loads.
  const same = get().threads[key]
  if (same?.sid !== sid) return
  if (action !== 'rewind' && !same.draft) setDraft(prompt, key)
  update(key, { rows: thread.rows.slice(0, boundary.start), next: undefined, revision: undefined })
  if (!thread.requested) patchBot(profile, { preview: '', lastActive: 0 })
  await loadChat(key)
  const head = get().threads[key]
  if (action === 'rewind') return
  if (
    get().key !== key ||
    head?.sid !== sid ||
    head.revision !== result.revision ||
    head.generation !== result.generation ||
    head.draft !== prompt ||
    head.readonly ||
    head.error ||
    head.running ||
    head.submitting ||
    head.queued.length ||
    head.prompts.length ||
    head.files.length ||
    head.quoted ||
    get().status !== 'online'
  ) {
    toast('Chat rewound. Review the draft before sending.')
    return
  }
  await send(prompt, false, undefined, key)
}
export async function openDelivery(profile:string,sid:string,unread=true){
  await selectBot(profile,sid)
  const thread=current()
  if(!unread||thread?.profile!==profile||thread.sid!==sid||thread.error||get().host?.readOnly||get().status==='offline')return
  try{await markDelivery(profile,sid,true)}
  catch{toast('Opened the result. Hermes could not confirm it was marked read. Check Inbox to retry.')}
}
export async function selectBot(profile: string, sid?: string, force = false, origin?: SessionOrigin, fromDirectory = false) {
  if (fromDirectory && get().recording) return toast('Finish recording before switching chats.')
  if(typeof window!=='undefined'&&window.hq?.utility){await window.hq.windowAction({action:'focusOwner',intent:{type:'chat',profile,sid}});return}
  if (sid && lockedSession(profile, sid))
    return toast('This chat is being updated. Wait or undo the deletion first.')
  if (get().workEdit && activeBot()) return guardWorkspace(() => void selectBot(profile, sid, force, origin, fromDirectory))
  const guard = get().guardBotInfoClose
  if (guard && activeBot() && !(await guard())) return
  const known = sid
    ? Object.entries(get().threads).find(([, t]) => t.profile === profile && t.sid === sid)
    : undefined
  const key = known?.[0] ?? keyFor(profile, sid)
  flushDeltas(key)
  const old = get().threads[key]
  const initial = old ?? { ...emptyThread(profile, sid), draft: read('draft:' + key, '') }
  const thread = sid && origin && runKind(origin)
    ? { ...initial, source: mergeSession(origin, chatOrigin(initial)).source ?? undefined }
    : initial
  const change = () => set((s) => ({
    ...(s.host?.platform==='darwin'&&s.info!=='sessions'&&typeof s.prefs.inspectorVisible?.[key]==='boolean'?
      {prefs:{...s.prefs,inspector:s.prefs.inspectorVisible[key]}}:{}),
    workspace: undefined,
    ...(fromDirectory ? { sessionPanel: 'open' as const } : {}),
    ...(key !== s.key ? leaveEmptyDraft(s) : {}),
    sessionOrigin: undefined,
    noChat: false,
    active: profile,
    key,
    browserOpen: false,
    reply: undefined,
    ...(s.host?.platform==='darwin'&&s.info!=='sessions'?{info:s.prefs.inspectorPages?.[key]??(s.info==='helpers'?'activity':s.info)}:{}),
    threads: { ...s.threads, [key]: {...thread,unread:false} },
    manage: false,
    modal: undefined,
    target: undefined,
    sidebarOpen: false,
    floatInfo: false,
    find: false,
    sectionName: undefined,
    focusMessage: undefined,
  }))
  // A background roster refresh must leave the user's current control alone.
  if (force) change()
  else showConversation(change)
  pref({last:profile,openDraft:undefined})
  markSeen(profile)
  if(thread.requested)noteSeen(key)
  if (get().status==='offline' && old?.cachedAt) return
  if (!old || force || old.error || old.cachedAt) await loadChat(key)
  else if (!old.running && !old.submitting) void loadChat(key, true)
}
export function openPhone(key: string, proposal?: string, call?: string) {
  const { threads, host } = get()
  const t = threads[key]
  if (key !== get().key || !t?.sid || host?.engine === 'openclaw' || t.profile !== get().active)
    return toast('Open the original chat for this call.')
  set({
    modal: 'phone',
    phoneRequest: { key, sid: t.sid, profile: t.profile, proposal, call },
    target: t.profile,
  })
}
export async function returnToCall(scope: import('./shared/phone').PhoneScope, id: string) {
  if (window.hq.utility) {
    await window.hq.windowAction({action:'focusOwner',intent:{
      type:'phone', profile:scope.profile, sid:scope.sid, call:id,
    }})
    return
  }
  await selectBot(scope.profile, scope.sid)
  const { threads, key } = get(),
    t = threads[key]
  if (!get().modal && !get().gatewayOpen && !get().recording && t?.profile === scope.profile && t.sid === scope.sid)
    openPhone(key, undefined, id)
}
export function newChat() {
  if(get().host?.readOnly)return toast(readOnlyMessage)
  if (get().workEdit) return guardWorkspace(newChat)
  const profile = get().active
  if (profile.startsWith('room:')) return modal('group')
  startDraft(profile)
}
export function newDraftKey(profile: string, project?: string) {
  return keyFor(profile, project ? 'draft-project-' + encodeURIComponent(project) : 'draft-new')
}
export function nameDraft(key: string, name: string) {
  const { host, threads } = get()
  const draft = threads[key]
  if (!draft || key !== newDraftKey(draft.profile, draft.draftProject?.id) ||
      draft.requested || draft.sid || draft.submitting || draft.readonly || host?.readOnly || isOpenClaw(host))
    throw Error('Reopen the draft before naming it.')
  const draftTitle = name.trim() ? chatTitle(name) : undefined
  if (draftTitle) localStorage.setItem(draftTitleKey(key), JSON.stringify(draftTitle))
  else localStorage.removeItem(draftTitleKey(key))
  update(key, { title: draftTitle || draft.draftProject?.name || 'New chat', draftTitle })
}
function newDraft(profile: string, project?: Thread['draftProject']) {
  const key = newDraftKey(profile, project?.id)
  const draftTitle = readDraftTitle(key)
  return {
    ...(get().threads[key] ?? {
      ...emptyThread(profile),
      modelOverride: projectModel(profile, project?.key),
      draft: read('draft:' + key, ''),
    }),
    draftTitle, title: draftTitle || project?.name || 'New chat', draftProject: project, requested: undefined,
  }
}
// Workspace suggestions open for review. They never send a turn or replace unsent work.
function projectModel(profile:string,key?:string){
  if(!key)return
  const defaults=record(record(get().prefs.sessionPrefs.projectNewChat)[key])
  const bot=get().bots.find(b=>b.id===profile)
  const model=string(defaults.model)||(defaults.reasoning?bot?.model:undefined)
  if(model)return {model,provider:string(defaults.provider)||(!defaults.model?bot?.provider:undefined),reasoning:string(defaults.reasoning)||undefined}
}
function leaveEmptyDraft(s: State) {
  const t = s.threads[s.key]
  if (!s.sessionOrigin || s.sessionOrigin.key === s.key || !t || s.key !== newDraftKey(t.profile) ||
      t.draft || t.draftTitle || t.files.length || t.links?.length || t.modelOverride || t.quoted ||
      t.running || t.submitting || t.rows.length || s.windowTabs.some(tab => tab.draftKey === s.key && tab.pinned)) return
  return {
    windowTabs: s.windowTabs.filter(tab => tab.draftKey !== s.key),
    windowHistory: filterHistory(s.windowHistory, route => route.draftKey !== s.key),
  }
}

export function openSessionDraft() {
  const s = get()
  if (s.host?.readOnly) return toast(readOnlyMessage)
  if (s.recording) return toast('Finish recording before switching chats.')
  if (s.workEdit) return guardWorkspace(openSessionDraft)
  if (s.guardBotInfoClose) return void guardBotInfo(openSessionDraft)
  const profile = mainBotProfile(s.bots, s.prefs.newChatKey?.profile)
  if (profile && !s.sessionPrompt) return startDraft(profile, '', undefined, 'landing')
  showConversation(() => set({
    ...leaveEmptyDraft(s),
    sessionOrigin: s.sessionOrigin ?? { key: s.key, noChat: s.noChat },
    sessionPanel: 'open', noChat: true, sidebarOpen: false, workspace: undefined, modal: undefined,
    browserOpen: false, manage: false, reply: undefined, floatInfo: false, find: false, target: undefined,
  }))
}

// Change the destination of one local draft. A different Bot never inherits
// the previous Bot's project, file grants, browser, or model override.
export function changeSessionDraft(key: string, profile: string, project?: Thread['draftProject']) {
  const s = get()
  const from = s.threads[key]
  if (s.key !== key || !s.sessionPanel || s.workspace || s.host?.readOnly || s.recording ||
      !s.bots.some(bot => bot.id === profile && !bot.hidden && !bot.members)) return
  if (s.noChat && s.sessionOrigin) return startDraft(profile, s.sessionPrompt, undefined, 'landing')
  if (!from || key !== newDraftKey(from.profile, from.draftProject?.id) || from.submitting || from.sid ||
      from.rows.length || from.quoted || from.running || from.readonly || from.requested) return
  const nextKey = newDraftKey(profile, project?.id)
  if (nextKey === key) return focusConversation()
  const next = newDraft(profile, project)
  const attached = !!(from.files.length || from.links?.length)
  if (from.profile !== profile && (attached || project)) return toast('Remove attachments before changing Bots.')
  if (next.submitting || next.running || next.rows.length || next.readonly || next.sid ||
      ((from.draft || from.draftTitle || attached) && (next.draft || next.draftTitle || next.files.length || next.links?.length || next.quoted)))
    return toast('That destination already has a draft. Finish it first to keep both drafts.')
  if (from.draft) next.draft = from.draft
  if (from.draftTitle) next.title = next.draftTitle = from.draftTitle
  if (attached) {
    next.files = from.files
    next.links = from.links
  }
  try {
    if (from.draft) localStorage.setItem('hq.draft:' + nextKey, JSON.stringify(from.draft))
    if (from.draftTitle) localStorage.setItem(draftTitleKey(nextKey), JSON.stringify(from.draftTitle))
    localStorage.removeItem('hq.draft:' + key)
    localStorage.removeItem(draftTitleKey(key))
  } catch {
    return toast('Could not move the local draft. Keep this chat open and try again.')
  }
  const tab = { profile, draftKey: nextKey, title: next.title }
  showConversation(() => set(state => {
    const threads = { ...state.threads, [nextKey]: next }
    delete threads[key]
    return {
      key: nextKey, active: profile, threads,
      windowTabs: rememberWindowTab(state.windowTabs, tab, key),
      windowHistory: { ...state.windowHistory, history: state.windowHistory.history.map(route =>
        route.draftKey === key ? { ...route, ...tab } : route) },
    }
  }))
  if (attached) {
    void persistFiles(nextKey, profile, next.files, toast, next.links).then(saved => {
      if (saved && !get().threads[key]) void persistFiles(key, profile, [], toast)
    })
  }
  pref({ last: profile, openDraft: { profile, project } })
}

export function startDraft(profile: string, text = '',project?:{id:string;name:string;key?:string}, fromDirectory: boolean | 'landing' = false) {
  if (fromDirectory && get().recording) return toast('Finish recording before switching chats.')
  if(typeof window!=='undefined'&&window.hq?.utility){void window.hq.windowAction({action:'focusOwner',intent:{type:'draft',profile,text}}).catch(toast);return}
  if (!get().bots.some((b) => b.id === profile && !b.members)) return toast('Choose an available Bot.')
  if (get().workEdit) return guardWorkspace(() => startDraft(profile, text, project, fromDirectory))
  const key = newDraftKey(profile, project?.id)
  const draft = newDraft(profile, project)
  if (text && (draft.draftTitle || draft.draft || draft.files.length || draft.links?.length || draft.rows.length || draft.quoted || draft.submitting)) {
    return toast('This Bot has an unsent new chat. Finish it first to keep both drafts.')
  }
  if (get().guardBotInfoClose) return void guardBotInfo(() => startDraft(profile, text, project, fromDirectory))
  showConversation(() => set((s) => ({
    key,
    active: profile,
    noChat: false,
    browserOpen: false,
    reply: undefined,
    workspace: undefined,
    ...(fromDirectory ? { sessionPanel: 'open' as const } : {}),
    sessionOrigin: fromDirectory === 'landing' ? s.sessionOrigin ?? {key: s.key, noChat: s.noChat} : undefined,
    ...(s.key !== key ? leaveEmptyDraft(s) : {}),
    ...(fromDirectory === 'landing' ? { sessionPrompt: undefined } : {}),
    sidebarOpen: false,
    floatInfo: false,
    threads: { ...s.threads, [key]: draft },
    modal: undefined,
    manage: false,
    find: false,
  })))
  if (text) setDraft(text, key)
  pref({last:profile,openDraft:{profile,project}})
}
export {replyRef}
export function openReply(origin: Message,info?:ThreadInfo,additional?:string) {
  const parent = current()
  const { profile, sid } = parent
  if (!sid || !/^row:[1-9]\d*$/.test(origin.id) || profile.startsWith('room:')) return
  const ref = info?.ref??createdThread(profile,sid,origin.id,additional)
  const saved = info?.link??get().prefs.replyLinks[ref]
  if(saved&&saved.sid===sid)return
  const key = saved?keyFor(profile,saved.sid):threadKey(profile,sid,origin.id+(additional?'-'+additional:''))
  if(info&&!get().prefs.replyLinks[ref])saveLink(ref,info.link)
  const thread = get().threads[key] ?? {
    ...emptyThread(profile, saved?.sid),
    draft: read('draft:' + key, ''),
    modelOverride: parent.modelOverride,
    branch: saved
      ? undefined
      : {
          parent: sid,
          ref,
          expected:origin.text,
          independent:!!additional,
          row: Number(origin.id.slice(4)),
          id: crypto.randomUUID(),
          title: origin.text || origin.files?.[0]?.name || 'Reply',
        },
  }
  set((s) => ({
    threads: { ...s.threads, [key]: thread },
    reply: { origin, ref, key },
    browserOpen: false,
    floatInfo: false,
    sidebarOpen: false,
    manage: false,
    find: false,
  }))
  if(saved)noteSeen(key)
  if (saved && !thread.running && !thread.submitting) void loadChat(key, !!thread.sid).then(()=>{if(get().reply?.key===key)noteSeen(key)})
}
export function closeReply() {
  showConversation(() => set({ reply: undefined }))
}
async function branchAndSend(key: string, t: Thread) {
  if (!t.branch) return
  const { profile, branch } = t
  update(key, { submitting: true })
  try {
    const result = await window.hq.call('branch', { profile, ...branch })
    const nextKey = keyFor(profile, result.sid)
    const source = get().threads[key]
    const thread = { ...source, requested: result.sid, sid: result.sid, branch: undefined, submitting: false }
    save('draft:' + nextKey, thread.draft)
    if (thread.files.length || thread.links?.length) {
      await persistFiles(nextKey,profile,thread.files,toast,thread.links)
      await persistFiles(key,profile,[],toast)
    }
    saveLink(branch.ref,result)
    set((s) => {
      const threads = { ...s.threads, [nextKey]: thread }
      delete threads[key]
      return { threads, reply: s.reply?.key === key ? { ...s.reply, key: nextKey } : s.reply }
    })
    localStorage.removeItem('hq.draft:' + key)
    await loadChat(nextKey)
    const created = get().threads[nextKey]
    if (!created || created.error) return
    if (created.draft !== t.draft || created.files !== t.files || created.links !== t.links)
      return toast('Your draft changed. Review it before sending.')
    await send(undefined, false, undefined, nextKey)
  } catch (e) {
    update(key, { submitting: false, branchProblem:errorText(e) })
    toast(e)
  }
}
export async function earlier(key: string) {
  const t = get().threads[key]
  if (!t?.next || !t.sid) return
  const p = await historyPage(t.profile, t.sid, t.next)
  if (t.appGroup) p.rows = withGroupDismissals(p.rows, t.appGroup)
  update(key, (old) =>
    old.next !== t.next
      ? old
      : { ...old, rows: p.reset ? p.rows : mergeMessages(p.rows, old.rows), next: p.next },
  )
}
export async function addFiles(files: Attachment[], key = get().key) {
  const thread = get().threads[key]
  if (!thread || !files.length) return
  const limit = draftLimitError(files, get().host?.attachmentLimitMB)
  if (limit) return toast(limit)
  if([...thread.files,...files].filter(f=>f.memo).length>1)return toast('Send or remove the current memo before adding another.')
  if (isRemote(get().host) && files.some((file) => file.mime === 'inode/directory'))
    return toast('Choose individual files for a remote gateway.')
  if (thread.branch && thread.submitting)
    return toast('Wait for the thread to open before attaching more files.')
  if (thread.profile.startsWith('room:')) {
    if (!thread.roomFiles) return toast('This group does not support attachments.')
    const error = groupFileError([...thread.files, ...files])
    if (error) return toast(error)
  } else if (thread.files.length + files.length > maxChatFiles) return toast(chatFileLimitMessage)
  update(key, (t) => ({ ...t, files: [...t.files, ...files] }))
}
export async function chooseFiles(folder = false, key = get().key) {
  if (folder && isRemote(get().host)) return toast('Choose individual files for a remote gateway.')
  const t = get().threads[key]
  if (t?.profile.startsWith('room:') && (!t.roomFiles || folder))
    return toast(
      folder ? 'Choose individual files for a group chat.' : 'This group does not support attachments.',
    )
  try {
    await addFiles(await window.hq.call('pick', { folder }), key)
  } catch (e) {
    toast(e)
  }
}
export function showFile(file: Attachment & { folderRef?: FolderRef }, fileSource?: State['fileSource'], key=get().key, photos:Attachment[]=[file]) {
  const thread=get().threads[key]
  const profile=file.taskFile?.owner??fileSource?.profile??file.folderRef?.profile??thread?.profile??get().active
  const viewer={key,profile,sid:file.taskFile ? file.taskFile.sid : thread?.sid,photos:photos.filter(f=>f.mime.startsWith('image/')&&!f.cached&&!f.missing)}
  set({ modal: 'file', preview: file, fileSource, viewer })
}
function eventKey(profile: string, sid: string) {
  const { threads, key: active } = get()
  if (threads[active]?.profile === profile && threads[active].sid === sid) return active
  const owned = Object.keys(threads).filter((key) => threads[key].profile === profile)
  // A new session may send its first event before the submission receipt.
  // Always prefer a known session over an in-flight creation on the same Bot.
  return (
    owned.find((key) => threads[key].sid === sid) ??
    owned.find((key) => threads[key].requested === sid && loading.has(key)) ??
    owned.find(
      (key) =>
        !threads[key].sid && !threads[key].requested && !threads[key].branch && threads[key].submitting,
    ) ??
    owned.find((key) => !threads[key].sid && !threads[key].requested && loading.has(key))
  )
}

export async function answerCard(
  key: string,
  source: Message,
  card: Card,
  token: string,
  choice: CardChoice,
  entry: string,
  previous?: string,
) {
  const t = get().threads[key]
  const sid = t?.sid
  if (
    !sid ||
    !t.rows.includes(source) ||
    t.submitting ||
    t.loading ||
    t.prompts.length ||
    t.held ||
    t.readonly ||
    t.archived ||
    t.error ||
    loading.has(key) ||
    get().status !== 'online' ||
    (get().key !== key && get().reply?.key !== key)
  )
    throw Error('Return to the original chat and refresh before answering.')
  update(key, { submitting: true })
  try {
    const response = await window.hq.call('answerCard', {
      profile: t.profile,
      sid,
      generation: t.generation,
      source: source.callId ? 'call:' + source.callId : source.id,
      token,
      review: reviewDetails(card),
      action: choice.action,
      entry,
      previous,
    })
    if (get().threads[key]?.sid !== sid || response.sid !== sid)
      throw Error('Check delivery in the original chat.')
    const row: Message = {
      role: 'user',
      text: response.label,
      run: response.run,
      id: 'answer:' + response.run,
      time: Date.now(),
      protectedTurn: true,
      decision: decisionMark(response.mark),
      delivery:
        response.status === 'queued' ? 'queued' : response.status === 'unknown' ? 'unknown' : undefined,
    }
    update(key, (old) => ({
      ...old,
      rows: [...old.rows, row],
      running: old.running || response.status === 'started',
      generation: response.generation ?? old.generation,
    }))
    if (response.status === 'unknown')
      toast('Delivery unconfirmed. Check the original conversation before answering again.')
  } finally {
    update(key, { submitting: false })
    replay(key)
  }
}

const retries = new Map<string, Outgoing>()
const removedSends = new Set<string>()
const savedSends = new Map<string,()=>void>()
function lastStoredRow(rows:Message[]){
  const ids=rows.flatMap(m=>/^row:\d+$/.test(m.id)?[Number(m.id.slice(4))]:[])
  return ids.length?ids.reduce((a,n)=>Math.max(a,n),0):rows.length?undefined:0
}
const checkingReferences=new Set<string>()
export async function sendTyped(key:string,picked?:BusyMode){
  const thread=get().threads[key]
  if(!thread || checkingReferences.has(key))return
  const references=thread.files.filter(file=>file.mime===referenceMime)
  if(references.length){
    // Keep an invalid selection in the composer, where it can be replaced.
    // The main process independently validates the ticket at submission.
    checkingReferences.add(key)
    try{
      for(const {id} of references)
        await window.hq.call('referenceReview',{id,profile:thread.profile,sid:thread.sid})
      const current=get().threads[key]
      if(get().key!==key || !current || current.sid!==thread.sid || current.cwd!==thread.cwd ||
        current.draft!==thread.draft || current.files!==thread.files || current.links!==thread.links ||
        current.quoted!==thread.quoted || current.modelOverride!==thread.modelOverride ||
        current.running!==thread.running || current.generation!==thread.generation)
        return toast('The draft or chat changed. Review it before sending.')
    }catch(e){return toast(e)}
    finally{checkingReferences.delete(key)}
  }
  return send(undefined,false,undefined,key,false,undefined,undefined,picked??sendMode(get().prefs))
}
export async function send(
  text?: string,
  voice = false,
  retryId?: string,
  key = get().key,
  command: boolean | string = false,
  background?:{id:string;voiceContext?:string;files?:Attachment[];receipt?:import('./shared/types').Receipt;inline?:{action:string;at:number}},
  replyThread?:string,
  mode?:BusyMode,
): Promise<void> {
  const thread = get().threads[key]
  if(get().host?.readOnly)return toast(readOnlyMessage)
  if (!thread || thread.loading || thread.submitting || thread.readonly || thread.error) return
  if (thread.cachedAt || get().status!=='online') return toast('Reconnect before sending. Your draft is saved.')
  // A spoken turn has its own text. Opening Talk from Favorites must never
  // pick up the composer's files, links, reply target, or pending edit.
  const separate = !!background || voice
  if (voice && (thread.branch || thread.running || thread.held || thread.queued.length || thread.prompts.length || !text?.trim()))
    return toast('Finish the pending chat action before talking.')
  if (!separate && thread.files.some(f=>f.missing)) return toast('Replace or remove missing files before sending.')
  if (isOpenClaw(get().host) && thread.running) return toast('Wait for the reply to finish or stop it before sending.')
  const typed = (text ?? thread.draft).trim()
  if (!command && !isOpenClaw(get().host) && approvalRequest(typed)) {
    if (background) throw Error(accessMessage)
    return toast(accessMessage)
  }
  const id = retryId ?? background?.id ?? crypto.randomUUID()
  const retry = retries.get(id)
  if(retry?.files.some(f=>f.missing))return toast('Edit the message to replace or remove the missing files.')
  if (retryId && (!retry || retry.profile !== thread.profile || (retry.sid && retry.sid !== thread.sid)))
    return toast('Check the original chat before retrying.')
  const limit = draftLimitError(retry?.files ?? (separate ? background?.files ?? [] : thread.files), get().host?.attachmentLimitMB)
  if (limit) return toast(limit)
  const links=separate || retry ? undefined:thread.links
  if (!retry && !typed && !(separate ? background?.files : thread.files)?.length && !links?.length) return
  if (thread.branch) return branchAndSend(key, thread)
  const quote = !separate && thread.quoted
    ? ' > ' +
      (thread.quoted.excerpt ? thread.quoted.text.replace(/\n/g, '\n> ') : short(thread.quoted.text, 1000)) +
      '\n\n'
    : ''
  const linked=linkOf(thread)
  const note=!background&&!command&&!retry&&typed&&!voice?returnNote(thread):undefined
  const typedOptions=!isOpenClaw(get().host)&&mode&&!background&&!command&&!retry&&!voice&&!replyThread&&!note&&!linked?.[1].seeded?
    typedSend(thread,mode):undefined
  // Redirects have no idempotent input ID. Even an explicit retry must be a new queued admission.
  const payload: Outgoing = retry ? {...retry,steerGeneration:undefined} : {
    ...typedOptions,
    after:lastStoredRow(thread.rows),
    ...(linked?.[1].seeded?{seedThread:true}:{}),
    ...(note?{threadNote:note.text}:{}),
    profile: thread.profile,
    sid: thread.sid,
    text: withLinks((quote + typed).trim(),links),
    id,
    files: separate ? background?.files ?? [] : thread.files,
    fresh: key.includes('::draft-') && !thread.sid,
    project: thread.draftProject && {
      id: thread.draftProject.id, name: thread.draftProject.name, key: thread.draftProject.key,
    },
    roomThread: separate?undefined:replyThread??thread.quoted?.roomThread,
    model:background?undefined:thread.modelOverride,
    ...(command ? { command: true, commandToken: typeof command==='string' ? command : undefined } : {}),
    voice,
    ...(voice&&background?.voiceContext?{voiceContext:background.voiceContext}:{}),
    queued: thread.running,
  }
  if (payload.fresh) payload.draftTitle = thread.draftTitle
  // Retain the message ID across explicit retries, but never an old
  // cancellation token. Background actions have their own receipt owner.
  const uploadAttempt = payload.files.length && !separate ? crypto.randomUUID() : undefined
  const delivery = uploadAttempt ? { ...payload, uploadAttempt } : payload
  const optimistic: Message = {
    id,
    uploadAttempt,
    role: 'user',
    ...(voiceRecordMessage(payload.text) ?? { text: requestText(payload.text) }),
    files: payload.files.map(f=>({...f,upload:'waiting' as const})),
    time: Date.now(),
    delivery: 'sending',
  }
  retries.set(id, payload)
  update(key, (t) => ({
    ...t,
    rows: [...t.rows.filter((m) => m.id !== id), optimistic],
    submitting: true,
    ...(!retry && !separate ? { draft: '', files: [], links: undefined, quoted: undefined } : {}),
  }))
  // The encrypted journal takes ownership before submission. Keep the draft
  // until that handoff or acceptance, and never clear a newer edit.
  const durableDraft = read('draft:' + key, '')
  const clearOriginal = () => {
    if(separate)return
    const current=get().threads[key]
    if((payload.files.length || links?.length || (retry && splitLinks(payload.text).links.length)) && current)
      void persistFiles(key,thread.profile,current.files,toast,current.links)
    if (!get().threads[key]?.draft && read('draft:' + key, '') === durableDraft) save('draft:' + key, '')
  }
  if(!retry&&!separate)savedSends.set(id,clearOriginal)
  try {
    if (thread.profile.startsWith('room:')) {
      const receipt = await window.hq.call('sendGroup', delivery)
      if (receipt.accepted === false) throw new Error('Hermes did not accept this group message.')
      clearOriginal()
      update(key, { submitting: false, running: true })
      retries.delete(id)
      void loadChat(key, true)
      return
    }
    const receipt = await window.hq.call('send', delivery)
    if(background)background.receipt=receipt
    if(receipt.status!=='unknown'){
      if(payload.seedThread&&linked)setLink(linked[0],{seeded:false})
      if(note)for(const ref of note.refs)setLink(ref,{pendingNote:false})
    }
    if (background?.inline && receipt.status !== 'unknown') {
      const { action, at }=background.inline
      // Register the exact run before replaying events that arrived during send.
      set(s=>({quickReplies:{...s.quickReplies,[action]:{
        run:receipt.run,sid:receipt.sid,id,at,profile:thread.profile,question:typed
      }}}))
    }
    if (receipt.status !== 'unknown') {
      clearOriginal()
      retries.delete(id)
    } else retries.set(id, { ...payload, sid: receipt.sid, fresh: false })
    update(key, (t) => {
      const correction=receipt.status==='steered'||receipt.status==='scheduled'
      const queued = receipt.status === 'queued'
      const done = receipt.status === 'terminal'
      const unknown = receipt.status === 'unknown'
      const rows = t.rows.map((r): Message =>
        r.id === id
          ? { ...r, uploadAttempt: undefined, files: finishUploads(r.files), run: correction?undefined:receipt.run, delivery: queued ? 'queued' : unknown ? 'unknown' : undefined }
          : r,
      )
      if(correction || payload.queued && (queued||unknown))
        return {...t,rows,sid:receipt.sid,submitting:false}
      return {
        ...t,
        rows,
        sid: receipt.sid,
        modelSession:receipt.modelSession??t.modelSession,
        cwd:receipt.cwd??t.cwd,
        modelOverride:payload.fresh && !unknown && isOpenClaw(get().host) ? undefined : t.modelOverride,
        autoGuidance:receipt.autoGuidance??t.autoGuidance,
        generation: receipt.generation ?? t.generation,
        submitting: false,
        running: !done && !unknown,
        held: false,
        activity: !done && !unknown ? 'Thinking…' : undefined,
      }
    })
    if(receipt.status==='steered')toast('Sent to the current reply')
    if(receipt.status==='scheduled')toast('Queued for the next reply')
    if(thread.browserScope && !thread.sid)relinkBrowser(thread.browserScope,receipt.sid)
    if (payload.fresh) {
      const nextKey = keyFor(thread.profile, receipt.sid)
      // Promote the draft as soon as Hermes assigns a session. Both Search
      // and the history picker can now reuse the same live conversation.
      const finished = get().threads[key]
      const source: Thread = { ...finished, requested: receipt.sid, draftProject: undefined, draftTitle: undefined }
      set((state) => {
        const threads = { ...state.threads, [nextKey]: source }
        delete threads[key]
        const draft = state.windowTabs.find(tab => tab.draftKey === key)
        const saved = { profile: thread.profile, sid: receipt.sid, title: source.title }
        if (draft && state.gatewayTabs?.enabled) {
          void editGatewayTabs((book, gateway) => ({ ...book, tabs: rememberWindowTab(mergeDraftTabs(book.tabs, state.windowTabs.filter(t=>t.draftKey)),
            { ...saved, gateway }, key) }))
        }
        const windowTabs = !draft ? state.windowTabs : state.gatewayTabs?.enabled
          ? state.windowTabs.filter(t => t !== draft) : rememberWindowTab(state.windowTabs, saved, key)
        const windowHistory = { ...state.windowHistory,
          history: state.windowHistory.history.map(t => t.draftKey === key ? {...saved,gateway:t.gateway} : t) }
        return { threads, key: state.key === key ? nextKey : state.key, windowTabs, windowHistory,
          ...(state.key === key ? { sessionOrigin: undefined } : {}) }
      })
      if(get().key===nextKey)pref({openDraft:undefined})
      save('draft:' + nextKey, source.draft)
      if(source.files.length || source.links?.length){
        void persistFiles(nextKey,thread.profile,source.files,toast,source.links)
        void persistFiles(key,thread.profile,[],toast)
      }
      localStorage.removeItem('hq.draft:' + key)
      localStorage.removeItem(draftTitleKey(key))
    }
    if (!thread.requested && !key.includes('::draft-'))
      patchBot(thread.profile, {
        session: receipt.sid,
        lastActive: Date.now(),
      })
    if (receipt.status === 'terminal' || receipt.status==='unknown')
      void loadChat(payload.fresh ? keyFor(thread.profile, receipt.sid) : key, true)
  } catch (e) {
    const reason = errorText(e)
    const lost = /time.*out|connection|closed|network|socket|disconnected/i.test(reason)
    update(key, (t) => ({
      ...t,
      submitting: false,
      rows: t.rows.map((m) =>
        m.id === id ? { ...m, uploadAttempt: undefined, files: finishUploads(m.files, true), delivery: lost ? 'unknown' : 'failed', result: reason } : m,
      ),
    }))
    // A duplicate toast can cover the failed attachment and its Retry action.
    const view = get()
    const inline = payload.files.length && !lost && view.key === key && !view.workspace &&
      !view.modal && !view.gatewayOpen && !view.manage && !view.browserOpen &&
      view.threads[key]?.rows.some(m => m.id === id && m.delivery === 'failed')
    if (!inline) toast(reason)
  } finally {
    savedSends.delete(id)
    replay(key)
  }
}
export async function loadMain(profile:string){
  if(get().status!=='online'||!get().bots.some(b=>b.id===profile&&!b.members&&!b.hidden))throw Error('Reconnect and choose an available Bot.')
  const key=keyFor(profile)
  if(!get().threads[key])set(s=>({threads:{...s.threads,[key]:{...emptyThread(profile),draft:read('draft:'+key,'')}}}))
  const t=get().threads[key]
  if(!t.submitting && !t.running && (!t.sid || t.error || t.cachedAt))await loadChat(key,true)
  const next=get().threads[key]
  if(!next || loading.has(key)||next.cachedAt||next.loading || next.error || next.profile!==profile)throw Error('Wait for this conversation to finish loading.')
  return next
}
// Only an answer showing in an open Favorites card counts as a viewed reply.
// A saved answer in a different page, or another turn in the same chat, does not.
const openAsks=new Map<string, HTMLElement>()
export function showInlineAsk(action:string, element:HTMLElement){
  openAsks.set(action,element)
  return ()=>{ if(openAsks.get(action)===element)openAsks.delete(action) }
}
function inlineAnswerShown(chat: Thread, message: Thread['rows'][number]){
  const state=get()
  if (state.modal || state.manage || !document.hasFocus() || document.visibilityState!=='visible') return false
  for (const [action, element] of openAsks){
    const answer=state.quickReplies?.[action]
    if (!answer || chat.profile!==answer.profile || chat.sid!==answer.sid || !element.checkVisibility()) continue
    if (quickReply(chat.rows,answer) === message) return true
  }
  return false
}
export async function quickSend(profile:string,text:string,command=false,action?:string,files?:Attachment[],verify?:()=>void){
  const t=await loadMain(profile)
  verify?.()
  if((!text.trim()&&!files?.length)||t.submitting||t.prompts.length||t.readonly||t.branch||t.archived||t.running||get().host?.readOnly)
    throw Error('Check the selected Bot and finish any pending turn before sending.')
  const key=keyFor(profile)
  const id=crypto.randomUUID()
  const pass:{id:string;files?:Attachment[];receipt?:import('./shared/types').Receipt;inline?:{action:string;at:number}}={id,files,inline:action?{action,at:Date.now()}:undefined}
  await send(text,false,undefined,key,command,pass)
  const next=get().threads[key]
  const row=next?.rows.find(m=>m.id===id)
  if(!pass.receipt||pass.receipt.status==='unknown'||!next?.sid||row?.delivery==='unknown'||row?.delivery==='failed')throw Error(row?.delivery==='failed'?'Could not send. Check the original chat.':'Delivery unconfirmed. Check the chat before trying again.')
  return {key,sid:next.sid,id,run:pass.receipt.run}
}
export function restoreSend(
  key: string,
  payload: Pick<Outgoing, 'text' | 'roomThread' | 'fresh' | 'draftTitle'>,
  files: Attachment[] = [],
) {
  const t = get().threads[key]
  if (
    !t ||
    t.submitting ||
    t.readonly ||
    t.quoted ||
    t.files.length ||
    t.links?.length ||
    (t.draftTitle && t.draftTitle !== payload.draftTitle) ||
    (t.draft && t.draft !== payload.text)
  ) {
    toast('Finish the current draft first. Your unsent message is still available.')
    return false
  }
  const quoted = payload.roomThread ? t.rows.find((m) => m.roomThread === payload.roomThread) : undefined
  if (payload.roomThread && !quoted) {
    toast('Open the original group thread before replying. The recovery copy stays in Settings.')
    return false
  }
  const prefix = quoted ? ' > ' + short(quoted.text, 1000) + '\n\n' : ''
  if (payload.fresh && payload.draftTitle && !t.draftTitle) nameDraft(key, payload.draftTitle)
  const restored=splitLinks(payload.text)
  if (prefix && restored.text.startsWith(prefix.trimStart()))
    restored.text=restored.text.slice(prefix.trimStart().length)
  update(key, { files, quoted, links:restored.links.length?restored.links:undefined })
  setDraft(restored.text, key)
  return true
}
export function editFailed(id: string, key: string) {
  const payload = retries.get(id)
  const t = get().threads[key]
  if (!payload || payload.profile !== t?.profile || (payload.sid && payload.sid !== t?.sid))
    return toast('Open the original chat to edit this message.')
  if (restoreSend(key, { ...payload, draftTitle: t.draftTitle }, payload.files)) {
    discardFailed(id, key)
    return true
  }
}
export async function checkFailed(id:string,key=get().key) {
  const t=get().threads[key]
  if(!t || !t.rows.some(m=>m.id===id&&m.delivery==='unknown'))return
  try{
    const result=await window.hq.call('recoveryCheck',{profile:t.profile,id})
    const now=get().threads[key]
    if(now?.profile!==t.profile||now.sid!==t.sid||!now.rows.some(m=>m.id===id&&m.delivery==='unknown'))return
    if(result==='accepted'){
      discardFailed(id,key)
      await loadChat(key,true)
      toast('The gateway accepted this message.')
      return true
    }
    return false
  }catch(error){toast(error)}
}
export function discardFailed(id: string, key = get().key) {
  const thread = get().threads[key]
  removedSends.add(id)
  if(removedSends.size>512)removedSends.delete(removedSends.values().next().value!)
  const failed = retries.get(id)
  if (!thread?.draft && failed && read('draft:' + key, '').trim() === splitLinks(failed.text).text) save('draft:' + key, '')
  update(key, (t) => ({ ...t, rows: t.rows.filter((m) => m.id !== id) }))
  if(failed && (failed.files.length || splitLinks(failed.text).links.length) && thread && !thread.files.length && !thread.links?.length) void persistFiles(key,thread.profile,[],toast)
  retries.delete(id)
  const profile = get().threads[key]?.profile
  if (profile) void window.hq.call('recoveryRemove', { profile, id }).catch(toast)
}
const stops=new Set<string>()
export async function interrupt(key = get().key) {
  const t = get().threads[key]
  if (!t?.sid || t.readonly || get().host?.readOnly || get().status !== 'online') return
  const token=JSON.stringify([t.profile,t.sid,t.generation,t.turn?.id])
  if(stops.has(token))return
  stops.add(token)
  try {
    if (t.profile.startsWith('room:')) {
      await window.hq.rpc('default', 'groups.stop', { room_id: t.sid })
      await loadChat(key,true)
    }
    else
      await window.hq.rpc(t.profile, 'session.interrupt', {
        session_id: t.sid,
        execution_generation: t.generation,
        hold_queue: true,
      })
    if (get().threads[key]?.running) update(key, { activity: 'Stopping…' })
    window.setTimeout(() => {
      if (get().threads[key]?.running) void loadChat(key, true)
    }, 1500)
    window.setTimeout(()=>stops.delete(token),1500)
    return true
  } catch (e) {
    stops.delete(token)
    toast(e)
  }
}
export async function shareText(text:string) {
  if(get().host?.platform==='darwin')return window.hq.call('shareText',{text})
  if(navigator.share) {
    try{await navigator.share({text})}catch(e){if(!(e instanceof DOMException && e.name==='AbortError'))throw e}
  } else {
    await navigator.clipboard.writeText(text)
    toast('Copied to clipboard')
  }
}

export async function exportChat(options:TranscriptOptions=defaultTranscript,share=false,stillOpen=()=>true) {
  const t=current(),bot=activeBot(),key=get().key
  if(!t||!bot||t.profile!==bot.id)return
  try {
    if(t.cachedAt||t.loading||t.error)throw Error('Wait for this chat to finish loading before sharing it.')
    if(t.running||t.submitting||t.queued.length)throw Error('Wait for this conversation to finish before exporting it.')
    if(!t.sid && t.next)throw Error('Could not load the entire chat. Nothing was exported.')
    const valid=()=>{
      const next=current()
      return stillOpen() && get().key===key && next?.sid===t.sid && next?.generation===t.generation &&
        next.revision===t.revision && next.rows===t.rows && !next.loading && !next.running && !next.submitting
    }
    // A room may have a trimmed or partially cached local log. Read from its
    // saved high-water mark and verify every event in each page before writing.
    const room=!!bot.members
    const sid=t.sid || ''
    let page: Page=t
    if(room){
      if(!sid)throw Error('This group has no saved history.')
      const {room:state}=await window.hq.rpc('default','groups.state',{room_id:sid})
      const end=state.latest_seq
      if(typeof end!=='number'||!Number.isSafeInteger(end)||end<=0)throw Error('No complete group history is available.')
      page=await roomPage(sid,end,180,true)
    }
    const rows=await wholeChat(page,cursor=>room?roomPage(sid,Number(cursor),180,true):historyPage(bot.id,sid,cursor),valid)
    const content=transcript(rows,bot.name,options,share)
    if(share){await shareText(content);return}
    const name=transcriptFilename(options.filename || (options.redact?'Conversation':bot.name+' conversation'),options.format)
    if(await window.hq.call('export',{name,content})){
      const request=get().shareRequest
      if(request?.key===key && get().threads[key]?.draft===request.command) {
        setDraft('',key)
        set({shareRequest:undefined})
      }
      toast('Conversation exported')
    }
  } catch(e){if(stillOpen())toast(e)}
}
let refreshTimer = 0
let groupTimer = 0
let groupVersion = 0
// A second HQ client can create, rename, or use a room while a different
// conversation is active. Refresh room rows without navigating away or
// replacing the active direct-chat draft.
export async function syncGroups() {
  const generation = ++groupVersion,
    version = rosterVersion
  if (get().status !== 'online' || isOpenClaw(get().host)) return
  try {
    const list = await window.hq.rpc('default', 'groups.list', {})
    if (generation !== groupVersion || version !== rosterVersion) return
    const previous = new Map(
      get()
        .bots.filter((b) => b.members)
        .map((b) => [b.id, b]),
    )
    const rooms = list.rooms.map(placedRoom).map((bot) => {
      const old = previous.get(bot.id)
      if (old && !bot.appRoom && (old.roomRevision ?? 0) > (bot.roomRevision ?? 0)) return old
      return {
        ...bot,
        preview: old?.preview || '',
        lastActive: Math.max(old?.lastActive ?? 0, bot.lastActive),
      }
    })
    const selected = get().active
    if (selected.startsWith('room:') && !rooms.some((r) => r.id === selected)) {
      void selectBot('default')
      toast('That group is no longer available.')
    }
    set((state) => ({ bots: [...state.bots.filter((b) => !b.members), ...rooms] }))
    const openRoom = () => get().noChat ? undefined : get().active
    if (openRoom()?.startsWith('room:')) void loadChat(get().key, true)
    const queue = rooms.filter(
      (bot) =>
        bot.id !== openRoom() &&
        bot.roomSeq &&
        (!bot.preview || previous.get(bot.id)?.roomSeq !== bot.roomSeq),
    )
    for (const bot of queue) {
      if (generation !== groupVersion || version !== rosterVersion) break
      const page = await roomPage(bot.id.slice(5), bot.roomSeq!, 24).catch(() => null)
      const last = page?.rows.findLast((m) => m.role === 'assistant' || m.role === 'user')
      if (!last || generation !== groupVersion || version !== rosterVersion || bot.id === openRoom())
        continue
      const preview = [
        last.author || 'You',
        short(cleanPreviewText(last.text) || last.files?.[0]?.name || 'Attachment'),
      ].join(': ')
      patchBot(bot.id, { preview, lastActive: last.time })
      const { prefs } = get()
      const old = previous.get(bot.id)
      if (
        old &&
        last.role === 'assistant' &&
        last.time > (old.lastActive || 0) &&
        old.roomSeq !== bot.roomSeq
      ) {
        if (!prefs.unread.includes(bot.id)) pref({ unread: [...prefs.unread, bot.id] })
        if (alertsOn(prefs,bot.id,'groups')) {
          void window.hq
            .call('notify', {
              title: bot.name,
              profile: bot.id,category:'groups',eventId:last.id,
              detail: prefs.showBody ? notificationPreview((last.author || bot.name) + ': ' +
                (previewSource(last.text) || last.files?.[0]?.name || 'Attachment')) : 'New group message',
            })
            .catch(() => {})
        }
      } else if (prefs.seen[bot.id] === undefined) pref({ seen: { ...prefs.seen, [bot.id]: last.time } })
    }
  } catch {
    /* Keep the last room list during reconnects and on older gateways. */
  }
}
const creditClaims = new CreditClaims()
function notifyEvent(key:string,ev:Extract<DesktopEvent,{kind:'chat'|'request'}>,thread:Thread,body:string){
  const state=get()
  const bot=state.bots.find(b=>b.id===ev.profile)
  if(!bot||bot.hidden)return
  const n=eventNotice(ev,thread,state.prefs,bot.name,body)
  const front = document.hasFocus() && document.visibilityState==='visible'
  if(n?.category==='billing' && n.eventId && creditKey(n.eventId)){
    const claim=creditClaims.show(ev.profile,ev.sid,n.eventId,n.occurrence||'')
    if(claim.withdraw)clearNotices({profile:ev.profile,category:'billing',eventId:claim.withdraw})
    if(!claim.fresh||front)return
  }else if(isForeground(key,state,front))return
  const levels=record(state.prefs.sessionPrefs.projectNotify)
  const project=projectAlertKey(thread,state.prefs,levels)
  if(n&&allowsProjectAlert(project&&levels[project],n.category??''))void window.hq.call('notify',n).catch(()=>{})
}
export function receive(ev: DesktopEvent) {
  if (ev.kind === 'linkedChat') return
  if (ev.kind === 'usageChanged' || ev.kind === 'macPushChanged') return
  if(ev.kind==='clawProgress'||ev.kind==='clawChange')return
  if (ev.kind === 'macShareReady' || ev.kind === 'macShortcut' || ev.kind === 'shortcutCancelled') return
  if (ev.kind === 'macAccessChanged') {
    if (ev.draft && !window.hq.utility && !document.querySelector('.mac-access')) toast('An email draft is ready in Settings → Device Access.')
    return
  }
  if(ev.kind==='vaultChanged')return
  if(ev.kind==='utilityAccess'){
    const host=get().host
    if(host)set({host:{...host,readOnly:ev.readOnly}})
    return
  }
  if(ev.kind==='utilityOwner'){
    const q=ev.intent
    if(q.type==='preferences')return pref(q.changes)
    if(q.type==='tasksChanged'){window.dispatchEvent(new Event('hq.tasks.changed'));return}
    const state=get()
    if(state.recording||state.modal||state.gatewayOpen)return toast('Finish the open action in this window first.')
    if(q.type==='gateways')return set({gatewayOpen:q.entry ?? true})
    if(q.type==='work')return navigate(q.page,q.profile)
    if(!state.bots.some(b=>b.id===q.profile))return toast('This Bot is no longer available.')
    if(q.type==='phone')return guardWorkspace(()=>void returnToCall(q,q.call).catch(toast))
    if(q.type==='draft'){
      if(state.host?.readOnly)return toast(readOnlyMessage)
      return startDraft(q.profile,q.text)
    }
    if(q.type==='chat')return guardWorkspace(()=>void selectBot(q.profile,q.sid).then(()=>{
      if(!q.note)return
      const t=current()
      if(!t||t.profile!==q.profile||t.sid!==q.sid||t.readonly||t.archived||t.loading||t.submitting||t.error||t.draft||t.quoted||t.files.length||get().host?.readOnly)return toast('Check the original chat first. Its draft is unchanged.')
      setDraft(q.note)
    }))
    return
  }
  if (ev.kind === 'gatewayTabs') return receiveGatewayTabs(ev.snapshot)
  if (ev.kind === 'gatewayTabPage') {
    if (!get().bots.some(b=>b.id===ev.profile) || get().recording) return
    if (ev.sid && lockedSession(ev.profile,ev.sid)) return toast('This chat is being updated. Wait or undo the deletion first.')
    if (ev.page && (!Object.hasOwn(destinations,ev.page) || !canOpenWork(get().host,ev.page))) return
    const { gatewayOpen, modal } = get()
    if (gatewayOpen || (modal && modal !== 'agent')) return toast('Finish the open action in this window first.')
    const jump = () => {
      set({windowJump:ev})
      if (ev.page) navigate(ev.page,ev.profile)
      else void selectBot(ev.profile,ev.sid)
    }
    return guardSettings(() => guardWorkspace(() => void guardBotInfo(jump)))
  }
  if(ev.kind==='watch'||ev.kind==='shells'||ev.kind==='liveVoice'||ev.kind==='commandHistory')return
  if(ev.kind==='noticeError')return toast(ev.detail)
  if(ev.kind==='noticeAnswer'){
    const key=eventKey(ev.profile,ev.sid)
    if(key && get().threads[key]?.sid===ev.sid)update(key,t=>({...t,
      rows:insertReceipt(t.rows,ev.receipt,ev.anchor),
      prompts:t.prompts.filter(q=>q.id!==ev.id||q.generation!==ev.generation||q.frame!==ev.frame)}))
    return
  }
  if (ev.kind==='releaseTools' || ev.kind==='audioInterrupted') {
    window.speechSynthesis?.cancel()
    return
  }
  if (ev.kind==='awake') {
    if(canReconnect()) void loadRoster('retry')
    else if(get().status==='online') {void refreshPreviews(); void syncGroups()}
    return
  }
  if (ev.kind === 'gatewaySwitching') {
    const { host } = get()
    if (host) set({ host: { ...host, canSwitchGateways: ev.available } })
    return
  }
  if (ev.kind==='gatewayRenamed') {
    const host=get().host
    if(host) set({host:{...host,gatewayName:ev.name}})
    return
  }
  if(ev.kind==='upload'){
    for (const [key,t] of Object.entries(get().threads)) {
      const rows = uploadProgress(t.rows, ev)
      if (rows !== t.rows) update(key, { rows })
    }
    return
  }
  if (ev.kind === 'attachmentLimit') {
    const { host } = get()
    if (host) set({ host: { ...host, attachmentLimitMB: ev.mb } })
    return
  }
  if (ev.kind === 'appUpdate') {
    const { host } = get()
    if (host) set({ host: { ...host, appUpdate: ev.phase } })
    return
  }
  if (ev.kind === 'hardware') {
    const { host } = get()
    if (host) set({ host: { ...host, hardware: ev.enabled } })
    return
  }
  if (ev.kind === 'refresh' && ev.jobs) return
  if(ev.kind==='sendSaved'){
    if(retries.get(ev.id)?.profile===ev.profile)savedSends.get(ev.id)?.()
    savedSends.delete(ev.id)
    return
  }
  if (ev.kind === 'recoveryUnavailable')
    return toast('Encrypted recovery unavailable. Keep this window open until delivery is confirmed.')
  if (ev.kind === 'browser') {
    const { browserOpen, workspace, modal } = get()
    return browserEvent(
      ev,
      browserOpen && !workspace && !modal ? current()?.browserScope : undefined,
      closeBrowser,
    )
  }
  if (ev.kind === 'navigate') {
    // A new device grant can arrive while Gateways is still open. Reconnect
    // without dismissing settings, changing the selection or clearing a draft.
    if (ev.action === 'reauthenticated' && isOpenClaw(get().host)) {
      void loadRoster('retry')
      return
    }
    if(ev.action.startsWith('desk.'))return
    if (ev.action === 'task' && ev.task) {
      if (get().modal || get().discardWork) return toast('Finish the open dialog to view Tasks.')
      return navigate('tasks', ev.profile, ev.task)
    }
    command(ev.action, ev.profile, ev.sid)
    return
  }
  if (ev.kind === 'voice'||ev.kind==='boardChanged') return
  if (ev.kind === 'refresh') {
    if (ev.rooms) {
      if (ev.profile === 'default') {
        clearTimeout(groupTimer)
        groupTimer = window.setTimeout(() => void syncGroups(), 350)
      }
      return
    }
    clearTimeout(refreshTimer)
    refreshTimer = window.setTimeout(() => {
      if (current()?.profile.startsWith('room:')) void loadChat(get().key, true)
      else void refreshPreviews()
    }, 850)
    return
  }
  if (ev.kind === 'connection') {
    flushDeltas()
    if (ev.state !== 'online')
      for (const [key, t] of Object.entries(get().threads)) {
        if (t.profile === ev.profile && t.prompts.length)
          update(key, {
            promptDisconnected: true,
            prompts: t.prompts.filter((q) => q.type !== 'secret' && q.type !== 'sudo'),
          })
      }
    // A transport can be ready even when the account's roster was refused.
    // A cold offline copy may only resume with a verified roster.
    if(ev.state==='online' && current()?.cachedAt && get().status!=='online') return
    if (ev.profile === 'default' && get().bots.length) {
      set({
        status: ev.state === 'online' ? 'online' : 'offline',
        error: ev.state === 'online' ? undefined : isOpenClaw(get().host) ? 'Reconnecting to OpenClaw…' : 'Reconnecting to Hermes…',
      })
    }
    if (ev.state === 'online') {
      for (const [key, t] of Object.entries(get().threads)) {
        if (t.profile === ev.profile && (t.sid || t.error) && !t.submitting && !loading.has(key))
          void loadChat(key, true)
      }
    }
    return
  }
  const key = eventKey(ev.profile, ev.sid)
  if(ev.kind==='chat' && ev.type==='process.finished'){
    const thread=key&&get().threads[key]
    if(key&&thread&&thread.sid===ev.sid)notifyEvent(key,ev,thread,'')
    return
  }
  if (!key) return
  const t = get().threads[key]
  if (loading.has(key) || t.submitting) {
    flushDeltas(key)
    const q = deferred.get(key) ?? []
    q.push(ev)
    deferred.set(key, q)
    return
  }
  if (isStreamDelta(ev) && typeof requestAnimationFrame === 'function') {
    const batch = streamDeltas.get(key) ?? []
    batch.push(ev)
    streamDeltas.set(key, batch)
    if (!streamFrame) streamFrame = requestAnimationFrame(() => flushDeltas())
    return
  }
  flushDeltas(key)
  if(ev.kind==='preview'){
    if(t.sid!==ev.sid||key!==get().key||get().modal||get().workspace||get().noChat)return
    if(ev.close){
      if(!ev.url||ev.url===t.suggestedPage?.url)update(key,{suggestedPage:undefined})
      if(get().browserOpen&&t.browserScope){
        const pages=usePages.getState()[t.browserScope]
        const tab=pages?.tabs.find(tab=>tab.id===pages.selected&&tab.sharing)
        if(tab&&tab.url===ev.url)void closeTab(t.browserScope,tab.id).catch(toast)
        else if(tab&&!ev.url)closeBrowser()
      }
    }else if(ev.url)update(key,{suggestedPage:{url:ev.url,label:ev.label}})
    return
  }
  if (ev.kind === 'request') {
    update(key, (old) => updateQuestion(old, ev.request))
    notifyEvent(key,ev,get().threads[key],'')
    return
  }
  if (ev.type === 'session.replay_gap') {
    void loadChat(key, true)
    return
  }
  update(key, (old) => eventIn(old, ev))
  const next = get().threads[key]
  if (next === t || queueCancellation(t, ev)) return
  if (isOpenClaw(get().host) && next.revision === undefined && t.running && !next.running &&
      ['message.complete','turn.interrupted','error'].includes(ev.type)) void loadChat(key, true)
  for(const old of t.prompts)if(!next.prompts.some(q=>q.id===old.id && q.generation===old.generation && q.frame===old.frame))
    clearNotices({profile:ev.profile,sid:ev.sid,eventId:'request:'+old.id+':'+old.generation})
  if(ev.type==='notification.clear'){
    const id=string(ev.payload.key??ev.payload.id)
    if(creditKey(id)){
      if(creditClaims.clear(ev.profile,ev.sid,id,ev.payload.scope))
        clearNotices({profile:ev.profile,eventId:id,category:'billing'})
      if(ev.payload.scope==='account')for(const [other,chat] of Object.entries(get().threads))
        if(chat.profile===ev.profile&&chat.attention?.some(n=>n.key===id))
          update(other,{attention:chat.attention.filter(n=>n.key!==id)})
    }else if(id)for(const category of ['billing','work'] as const)clearNotices({profile:ev.profile,sid:ev.sid,eventId:id,category})
  }
  if(['tool.complete','message.complete','error','turn.interrupted'].includes(ev.type)){
    const id=string(ev.payload.tool_id??ev.payload.tool_call_id??ev.payload.id)
    clearNotices({profile:ev.profile,sid:ev.sid,category:'computer',eventId:ev.type==='tool.complete' && id?'computer:'+id:undefined})
  }
  if (ev.type === 'message.complete' || ev.type === 'approval.request' || ev.type === 'clarify.request') {
    const last = next.rows.findLast(
      (r) =>
        (r.role === 'assistant' || r.role === 'error') &&
        (!ev.run || r.run === ev.run || (r.role === 'error' && !t.rows.includes(r))),
    )
    if (
      ev.type === 'message.complete' &&
      (!last ||
        t.rows.includes(last) ||
        hiddenMessage(ev.payload) ||
        (last.role !== 'error' && !responseText(assistantText(ev.payload,
          displayText(ev.payload, t.streamId && ev.payload.text == null ? t.segmentBuffer?.source : ''))).trim()))
    )
      return
    const shown = ev.type === 'message.complete' && last && lastShownMessage(next.rows)?.id === last.id
    const body = ev.type === 'message.complete'
      ? (shown ? short(cleanPreviewText(last.text)) : '') : 'Waiting for your reply'
    const when = Date.now()
    // The sidebar derives its waiting label from live prompts. Preserve the
    // conversation preview for a dismissal that produces no follow-up text.
    if (!next.requested && !key.includes('::draft-') && body)
      patchBot(ev.profile, { ...(ev.type === 'message.complete' ? { preview: body } : {}), lastActive: when })
    const state=get()
    const cue=completionSound(state.prefs)
    if(shown&&last.role==='assistant'&&!state.recording&&state.modal!=='voice'&&
      !isMuted(state.prefs,ev.profile)&&isForeground(key,state,document.hasFocus()&&document.visibilityState==='visible')){
       const levels=record(state.prefs.sessionPrefs.projectNotify)
       const folder=projectAlertKey(next,state.prefs,levels)
       if(allowsProjectAlert(folder&&levels[folder],'replies')){
         if(state.prefs.appearance[autoReadKey]===true&&t.running&&autoReadable(last)&&
            !t.prompts.length&&key===state.key&&!state.reply&&!state.browserOpen)
           set({readingReply:{key,id:last.id,run:ev.run||last.run}})
         else if(cue&&shouldPlayCue(key,when))void playCompletionSound(cue).catch(()=>{})
       }
    }
    const viewed = ev.type==='message.complete' && last && inlineAnswerShown(next,last)
    if (!viewed && !isForeground(key,state,document.hasFocus() && document.visibilityState==='visible')) {
      if(next.requested){
        update(key,{unread:true})
        const side=linkOf(next)
        if(side)setLink(side[0],{unread:true})
      }else if (!state.prefs.unread.includes(ev.profile)) pref({ unread: [...state.prefs.unread, ev.profile] })
      notifyEvent(key,ev,next,shown ? last.text : '')
    } else if(next.requested)noteSeen(key)
    else markSeen(ev.profile, when)
  } else notifyEvent(key,ev,next,'')
}

let checking = false
export async function refreshPreviews() {
  if (checking || get().status !== 'online') return
  checking = true
  try {
    const before = activeBot()
    await previews(get().bots, rosterVersion)
    const after = activeBot(),
      t = current()
    if (
      before &&
      before.id === after?.id &&
      after.lastActive > before.lastActive &&
      !t?.running &&
      !t?.requested &&
      !t?.submitting &&
      get().key === keyFor(after.id)
    ) {
      void loadChat(get().key, true)
    }
  } finally {
    checking = false
  }
}
export function command(action: string, profile?: string, sid?: string) {
  if (action === 'find' || action === 'refresh') {
    if (get().modal === 'agent' && action === 'find' && !get().gatewayOpen &&
        !get().discardWork && document.querySelectorAll('dialog[open]').length === 1 &&
        !document.querySelector(':popover-open,[role="menu"]')) {
      window.dispatchEvent(new Event('hq.settings.find'))
      return
    }
    if (pageCommand(action, get())) return
  }
  if (get().gatewayOpen) return
  if (action === 'gateways') return set({ gatewayOpen: true })
  if (isOpenClaw(get().host) && ['apps','new','agent','watch'].includes(action)) return
  if(get().host?.readOnly && ['new','attach','newChat','watch'].includes(action))return toast(readOnlyMessage)
  if (get().modal === 'agent' && action === 'search') {
    window.dispatchEvent(new Event('hq.settings.find'))
    return
  }
  // Global accelerators must not dismiss a settings review or an active Hermes wizard.
  if (get().modal === 'agent' || get().discardWork) return
  if (get().modal === 'otherChats' && ['compact', 'info', 'browser'].includes(action)) modal()
  if (get().noChat && ['find', 'info', 'browser', 'attach', 'export'].includes(action)) return toast('Select a Bot first.')
  if (get().workspace && ['info', 'browser', 'attach', 'export'].includes(action)) {
    guardWorkspace(() => {
      navigate('chat')
      command(action, profile, sid)
    })
    return
  }
  if (!get().bots.length) {
    if (get().localBots.length && (action === 'agent' || action === 'settings'))
      openAgent('settings', undefined, 'default')
    else if (action === 'refresh') void loadRoster('retry')
    return
  }
  switch (action) {
    case 'delivery':
      if (profile && sid && get().bots.some((b) => b.id === profile && !b.members)) {
        guardWorkspace(() => {
          void openDelivery(profile,sid)
        })
      }
      break
    case 'watch':
      if(profile && sid && get().bots.some(b=>b.id===profile&&!b.members))
        void selectBot(profile,sid).then(()=>{
          if(current()?.profile===profile && current()?.sid===sid && !current()?.error && current()?.rows.some(m=>m.pending && m.role==='tool' && computerCall(m.name||'')))modal('screen',profile)
          else toast('This computer session is no longer live.')
        })
      break
    case 'chat':
      if (profile && get().bots.some(b=>b.id===profile)) void selectBot(profile, sid)
      break
    case 'agent':
      openAgent()
      break
    case 'settings':
      settings()
      break
    case 'apps':
      modal('apps', workProfile())
      break
    case 'new':
    case 'search':
    case 'shortcuts':
      modal(action)
      break
    case 'newChat':
      newChat()
      break
    case 'find':
      findInChat()
      break
    case 'compact':
      if (window.innerWidth < 760) set((s) => ({ sidebarOpen: !s.sidebarOpen, floatInfo: false }))
      else if (get().sessionPanel && !get().workspace)
        set({ sessionPanel: get().sessionPanel === 'open' ? 'collapsed' : 'open' })
      else pref({ compact: !get().prefs.compact })
      break
    case 'browser':
      if (!get().modal) toggleBrowser()
      break
    case 'info':
      toggleInfo()
      break
    case 'attach': {
      const focus = document.activeElement
      const reply = focus?.closest('.reply-pane') ? get().reply : undefined
      if (!get().modal) void chooseFiles(false, reply?.key ?? get().key)
      break
    }
    case 'export':
      if(!get().modal && current()) modal('share')
      break
    case 'refresh': {
      // A local draft has no session to resume. Refresh the roster without
      // opening the profile's main conversation over the draft.
      const draft = get().key.includes('::draft-')
      void loadRoster(get().status === 'offline' ? 'retry' : draft ? 'poll' : 'refresh')
      break
    }
  }
}
// A background retry must not dismiss a setup step or tear down an offline
// Settings editor or terminal. An explicit check always remains available.
function canReconnect() {
  const s = get()
  return !setupPaused && s.status === 'offline' && (s.bots.length > 0 ||
    (!s.modal && !s.localGuide && !s.gatewayOpen && s.installation !== 'missing' && s.installation !== 'override'))
}
export function start() {
  if (!window.hq) {
    set({ status: 'offline', error: 'Open HQ Bot in the desktop app to connect to Hermes.' })
    return
  }
  const stop = window.hq.listen(receive)
  const stopMarks=startReadSync(get,pref,useHQ.subscribe)
  const stopSync=startSync(get,set,pref,useHQ.subscribe)
  const stopDeliveries = watchDeliveries(get, useHQ.subscribe)
  const stopContinuity=watchContinuity(get,useHQ.subscribe,toast)
  let publish:ReturnType<typeof setTimeout>|undefined
  let signature=''
  const stopPresence=useHQ.subscribe((s,old)=>{
    if(publish|| (s.bots===old.bots && s.threads===old.threads && s.status===old.status && s.prefs.seen===old.prefs.seen && s.prefs.unread===old.prefs.unread && s.prefs.muteUntil===old.prefs.muteUntil && s.prefs.muted===old.prefs.muted &&
      s.prefs.notifications===old.prefs.notifications && s.prefs.disabledAlerts===old.prefs.disabledAlerts && s.host?.macPush===old.host?.macPush))return
    publish=setTimeout(()=>{
      publish=undefined
      const state=get()
      const chats=Object.values(state.threads)
      const visible=state.bots.filter(b=>!b.hidden)
      const markers=visible.filter(b=>!b.members).map(b=>({
        profile:b.id,
        through:state.prefs.seen[b.id]??b.lastActive,
        mutedUntil:state.prefs.muted.includes(b.id)?Number.MAX_SAFE_INTEGER:state.prefs.muteUntil[b.id]||0,
        unread:state.prefs.unread.includes(b.id),
      }))
      const alerts=state.host?.macPush?{notifications:state.prefs.notifications,disabledAlerts:state.prefs.disabledAlerts}:undefined
      const data={state:state.status,markers,alerts,bots:visible.map(b=>{
        const own=chats.filter(t=>t.profile===b.id)
        const needs=own.find(t=>t.prompts.length || t.groupActions?.length)
        return {profile:b.id,name:b.name,working:own.some(t=>t.running),
          attention:needs?.sid,unread:!isMuted(state.prefs,b.id)&&hasUnread(b,state.prefs)?1:0}
      })}
      const next=JSON.stringify(data)
      if(signature!==next) {
        signature=next
        void window.hq.call('gatewayPresence',data).catch(()=>{})
      }
    },180)
  })
  void window.hq.call('host', undefined).then((host) => {
    if (host.platform === 'darwin' && !isOpenClaw(host))
      void window.hq.call('gatewayTabs', {}).then(receiveGatewayTabs).catch(toast)
    if (isOpenClaw(host) && !existingSettings) pref(defaultRail(host))
    set({ host, ...(host.gatewayPrefill ? { gatewayOpen: 'add' as const } : {}) })
  })
  let mounted=true
  void readRecent(get,set,(key)=>read('draft:'+key,'')).catch(()=>toast('Unable to read the offline copy. Check secure storage.'))
    .then(()=>{
       if(!mounted)return
       // A shelf may predate the last keystroke. Reopen the exact draft the
       // user chose, even when that project has no saved conversation yet.
       const {last,openDraft}=get().prefs
       const project=openDraft?.project
       if(openDraft?.profile===last && typeof last==='string'&&
         (!project || typeof project.id==='string'&&project.id.length<=512&&typeof project.name==='string')){
         const key = newDraftKey(last, project?.id)
         const fresh = newDraft(last, project)
         set(s=>({key,active:last,threads:{...s.threads,[key]:fresh}}))
       }
       return loadRoster('boot')
    }).then(async () => {
    if (!mounted||!get().bots.length) return
    const s=get(),page=s.prefs.launchPage
    if(page&&page!=='chat'&&['sessions','jobs','tasks','inbox'].includes(page)&&!s.prefs.openDraft&&!s.modal&&!s.workspace&&
       !s.windowJump&&!s.gatewayOpen&&!s.recording&&canOpenWork(s.host,page))navigate(page)
    try {
      const pending = await window.hq.call('recoveryList', undefined)
      if (pending.length) toast('Check unconfirmed messages in Settings → Backup & recovery.')
    } catch {
      toast('Could not read the encrypted recovery file.')
    }
  })
  let expiryTimer:number|undefined
  function expireMutes(){
    window.clearTimeout(expiryTimer)
    const saved=get().prefs.muteUntil
    const muteUntil=cleanMutes(saved)
    if(Object.keys(saved).length!==Object.keys(muteUntil).length)return pref({muteUntil})
    const next=Math.min(...Object.values(muteUntil))
    if(Number.isFinite(next))expiryTimer=window.setTimeout(expireMutes,Math.max(0,Math.min(2147483647,next-Date.now())))
  }
  const watchMutes=useHQ.subscribe((s,old)=>{if(s.prefs.muteUntil!==old.prefs.muteUntil)expireMutes()})
  expireMutes()
  const onFocus = () => {
    expireMutes()
    if (!get().workspace && !get().noChat) markSeen(get().active)
    void refreshFaces()
    void refreshPreviews()
    void syncGroups()
  }
  window.addEventListener('focus', onFocus)
  let backoff=0
  let reconnect:ReturnType<typeof setTimeout>|undefined
  const reconnectWhenVisible=()=>{
    if(canReconnect() && navigator.onLine && document.visibilityState==='visible')
      void loadRoster('retry')
  }
  const observe=useHQ.subscribe((s,prior)=>{
    if(s.status===prior.status)return
    clearTimeout(reconnect)
    if(s.status==='online') backoff=0
    if(s.status==='offline' && !/sign in|sign-in|refus|authoriz|permission|expired|credentials/i.test(s.error??''))
      reconnect=setTimeout(reconnectWhenVisible,Math.min(120000,5000*2**Math.min(5,backoff++)))
  })
  window.addEventListener('online',reconnectWhenVisible)
  document.addEventListener('visibilitychange',reconnectWhenVisible)
  const timer = setInterval(() => {
    if (document.visibilityState === 'visible') {
      void refreshFaces()
      void refreshPreviews()
      void syncGroups()
    }
  }, 45000)
  const rooms = setInterval(() => {
    const t = current()
    if (t?.profile.startsWith('room:') && !t.submitting && (t.running || document.hasFocus()))
      void loadChat(get().key, true)
  }, 4000)
  return () => {
    stop()
    mounted=false
    stopDeliveries()
    stopSync()
    stopMarks()
    stopContinuity()
    stopPresence()
    watchMutes()
    window.clearTimeout(expiryTimer)
    clearTimeout(publish)
    observe()
    clearTimeout(reconnect)
    window.removeEventListener('online',reconnectWhenVisible)
    document.removeEventListener('visibilitychange',reconnectWhenVisible)
    clearInterval(timer)
    clearInterval(rooms)
    clearTimeout(refreshTimer)
    clearTimeout(groupTimer)
    window.removeEventListener('focus', onFocus)
  }
}
