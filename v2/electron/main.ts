import { interfaceLanguage, uiText } from '../src/shared/localization'
import { isLoopbackHost } from '../src/shared/browser'
import {
  app,
  BrowserWindow,
  clipboard,
  ShareMenu,
  Notification,
  autoUpdater,
  globalShortcut,
  Menu,
  dialog,
  ipcMain,
  nativeTheme,
  net,
  powerMonitor,
  pushNotifications,
  screen,
  protocol,
  safeStorage,
  session,
  shell,
} from 'electron'
import { existsSync, readFileSync, writeFileSync,unlinkSync } from 'node:fs'
import { realpath, stat, readFile, writeFile, mkdtemp, rm } from 'node:fs/promises'
import {folderHint} from '../src/shared/folderPreferences'
import { homedir,hostname, userInfo } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { DesktopEvent, Ops, RpcName } from '../src/shared/types'
import { record, string, safeName } from '../src/shared/identity'
import {allowsRead,allowsQuery,readOnlyMessage} from '../src/shared/readOnly'
import { Folders } from './folders'
import { FavoriteFolders } from './favoriteFolders'
import { favoriteAccountDigest, favoriteStatus, localFavoriteGateway } from './favoriteStatus'
import {LinkPreviews} from './linkPreview'
import {WebVideos} from './webVideo'
import {BrowserHistory} from './browserHistory'
import { Recovery } from './recovery'
import { Uploads } from './uploads'
import {ToolOutputs} from './toolOutputs'
import {ConversationModes} from './conversationModes'
import { Delivery } from './delivery'
import {PreferenceSync} from './sync'
import { Continuity, SealedFile } from './continuity'
import {DesktopAlerts} from './notifications'
import {AnswerBook} from './answers'
import { cardAnswers, orderCheckout } from './cardAnswers'
import { CardCapabilities } from './cardCapabilities'
import {dockCommands,goCommands,menuState,restoreWindow} from './desktopMenu'
import type {DesktopMenu} from '../src/shared/desktop'
import { betaUpdates } from './betaUpdates'
import { MediaWindows } from './mediaWindows'
import { bindInlinePage } from './inlinePage'
import { Files, replyImageBytes, replyImageType } from './files'
import { DeviceAttachmentLimit } from './attachmentLimit'
import guideTopics from '../src/shared/hq2Guide.json'
import { hasWorkspace, openWorkspace, workspaceMenu } from './workspace'
import { screenSetupArchive, checkScreenSetup } from './screenSetup'
import { jobOperations } from './jobs'
import {modelSettings} from './modelSetup'
import {gatewayBackup} from './gatewayBackup'
import {HQImport} from './hqImport'
import {ArtifactLibrary} from './artifactLibrary'
import {OpenedFiles} from './openedFiles'
import {RemoteFiles} from './remoteFiles'
import {RemoteFolders} from './remoteFolders'
import { ArtifactGrants } from './artifactGrants'
import {TileWork} from './tileWork'
import { allowedDesktopFile, TileWindow } from './tileWindow'
import { managedTileRoot } from './managedTiles'
import { tileOperations } from './tiles'
import { MacShortcuts, type ShortcutWindow } from './macShortcuts'
import type { ShareChat } from '../src/shared/macShare'
import { connectAddress } from './connectLink'
import { DuplicateShare, MacShares, shareTicket } from './macShare'
import { MacTasks } from './macTasks'
import { DockIcon } from './dockIcon'
import { taskDocuments } from './taskDocuments'
import { taskChatIndex } from '../src/shared/taskChatIndex'
import { taskChats } from './taskChat'
import { createOwnedChat } from './ownedChat'
import { agentOperations, chatLinkStore, documentStore, localRoster, reminderStore } from './agent'
import { Hermes } from './gateway'
import {ThreadSeeds,withdrawQueued} from './threadSessions'
import {steerQueued,steerReceipt,withdrawSend} from './queuedInput'
import {AppGroups} from './appGroups'
import {RoomControls} from './roomControls'
import {schemaIndex} from '../src/shared/settingsIndex'
import {learningGraph} from '../src/shared/gatewayTools'
import {NotificationRoutes,type RestoredAlert} from './notificationRoutes'
import {QuitReminders} from './quitReminders'
import {browserPolicy} from './browserPolicy'
import {remoteEnvironment,EnvironmentReveal} from './environment'
import {connectorHealth,healthFile} from './connectorHealth'
import {marketCatalog} from './marketplace'
import {mcpPolicies} from './mcpPolicies'
import {jobExtras} from './jobExtras'
import {safetyRules} from './safetyRules'
import { followPage } from './pageLifecycle'
import { confirmDevice } from './userDevice/confirm'
import { findOnPath, UserDevices, type DeviceLink } from './userDevice/service'
import { detectDeviceFacts, realDescriptorHost } from './userDevice/descriptor'
import { USER_DEVICE_SETTINGS_FILE } from './userDevice/settings'
import {agentMachines} from './agentMachines'
import {shellMachines} from './shellMachines'
import {Composio,projectFile} from './composio'
import {ComposioApi} from './composioApi'
import {ComposioGateway} from './composioGateway'
import {connectorSignIn} from './connectorSignIn'
import {NousAccounts} from './nousAccounts'
import {McpAccounts} from './mcpAccounts'
import {LinkWallet} from './linkWallet'
import {OnePasswordManager} from './onePassword'
import {vaultManager} from './vault'
import {deviceSheet,approveDevice} from './deviceApproval'
import {ProviderSignIns} from './providerSignIn'
import {providerRotation,providerPool} from './providerPool'
import {browserCloud} from './cloudBrowser'
import { MacAccess, macFile, forgetMacAccess } from './macAccess'
import { nativeMacAccess, nativeMacPush, macPrivacy } from './macBridge'
import { MacPush } from './macPush'
import { Phone, assertPhoneIdle, phoneFile } from './phone'
import { talkTiming } from '../src/shared/talkEndpoint'
import { LiveVoice } from './liveVoice'
import { geminiModels, liveAccess, saveLiveAccess } from './liveAccess'
import { GatewayVersions } from './gatewayVersions'
import { shareDebugReport } from './debugShare'
import { speechToText, saveSpeechToText } from './speechToText'
import { LiveWords, openRecognizer, languageModel } from './liveWords'
import {remoteMessaging} from './remoteMessaging'
import {channelSetup} from './channelSetup'
import * as serviceSettings from './serviceSettings'
import * as maintenance from './maintenance'
import { skillReview } from './skillReview'
import {mergedChats,reviewProject,updateProjectReview} from './projectReview'
import { ViewingLease } from './viewing'
import {gatewayReadMark} from './readMark'
import {scopedHistory} from './scopedHistory'
import {ScreenShots} from './screenShots'
import {DashboardWindows} from './dashboardWindow'
import {dashboardManager} from './dashboard'
import {dashboardTransport,gatewayHttp,gatewayBytes,gatewayUpload,captureDownload,GatewayHttpError,responseJSON} from './gatewayHttp'
import {taskOutbox} from './taskOutbox'
import { CombinedTaskReads, type TaskSource } from './combinedTasks'
import { normalizeTaskList } from '../src/shared/tasks'
import { repeatRules } from '../src/shared/taskActions'
import {remoteTasks} from './remoteTasks'
import {remoteKanban} from './remoteKanban'
import { gbrainService } from './gbrain'
import {replyCSV} from '../src/shared/replyTable'
import {botHistory, searchMessages} from './sessionSearch'
import {createHash,randomUUID} from 'node:crypto'
import {Suggestions} from './suggestions'
import {pluginManager} from './plugins'
import {checkins} from './checkins'
import { extensionOperations } from './extensions'
import { HermesTerminal } from './terminal'
import { ChatBrowser } from './browser'
import { Screens } from './screen'
import {gatewayTranscript,gatewaySpeech,speechAvailability,memoMeta} from './speech'
import { transcribe } from './transcribe'

import { GatewayAccounts } from './accounts'
import { GatewayTabs } from './gatewayTabs'
import type { GatewaySelection } from '../src/shared/gatewayTabs'
import { OpenClawError } from './openClawTransport'
import { DesktopPreferences, preferencePath } from './uiPreferences'
import { OpenClawProfiles } from './openClawProfiles'
import { Page as ClawPage } from './claw/page'
import { gatewayTheme } from './claw/themes'
import { clawService } from './claw'
import { clawHost } from './claw/host'
import { openClawClient, openClawOperations, OpenClawSignIn } from './openClawAccount'
import {DirectoryReader} from './gatewayDirectory'
import { conversationClient } from './conversationClient'
import { GatewaySourceBroker } from './gatewaySourceBroker'
import { GatewaySessions, readGatewaySessions } from './gatewaySessions'
import { OwnerReads, type ReadOwner } from './ownerReads'
import { hermesSidebar, type SidebarBatch } from './linkedHistory'
import { toBot } from '../src/shared/identity'
import { LinkedChats } from './linkedChat'
import { readLinkedBots } from '../src/shared/linkedBots'
import {BackgroundGateways} from './backgroundGateways'
import {safePresence,type GatewayPresence,type GatewaySection} from '../src/shared/gateways'
import { RosterPhotos } from './rosterPhotos'
import { normalizeGateway, signInRemote, inspectGateway } from './remoteAuth'
import { accessSignIn } from './accessSignIn'
import {InstructionJournal} from './instructions'
import {WatchBrowser} from './watch'
import { publishWindowVisibility, reachesUtilities, UtilityWindows } from './utilityWindows'
import {BoardEvents} from './boardEvents'
import {pluginSocket} from './pluginSocket'
import {Shells,type ShellConsent} from './shells'
import {terminalAccess} from './terminalAccess'
import { CloudPortal, validGrant } from './cloudPortal'
import { CloudSleep } from './cloudSleep'
import { CloudManager } from './cloudManager'
import { archiveList, BotTransfer, savedGateway, targetLocked, transferOffer, unlessLocked } from './botTransfer'
import { CloudDesktop } from './cloudDesktop'
import { PrivateRecord } from './privateRecord'
import { CommandHistory } from './commandHistory'
import { PromptHistory } from './promptHistory'
import { ComposerReferences } from './composerReferences'
import { accessMessage, approvalRequest } from '../src/shared/hermesCommands'
import { billing } from './billing'
import { discoverOpenClaw } from './openClawDiscovery'
import { inspectOpenClawCertificate } from './openClawTrust'
import { SSHSignIn } from './sshIdentity'
import { sshPreviewTarget } from '../src/shared/ssh'
import { SSHGateway } from './sshGateway'
import { remoteAttach } from './remoteTransport'
import { clientFor, hydrateMacLoginEnv, hydrateWindowsInstall, localCommand, localInstallation } from './connection'
import {
  createProxyTlsSocket,
  installSystemCACertificates,
  installSystemNetwork,
  resolveSystemProxy,
} from './systemNetwork'
import { setNetworkProxy } from './networkProxy'
import { mkdirSync, rmSync } from 'node:fs'

declare const HQ_MAC_BETA: boolean
protocol.registerSchemesAsPrivileged([{scheme:'hq-plugin',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true}},{scheme:'hq-media',privileges:{standard:true,secure:true,stream:true,corsEnabled:true}}])
installSystemCACertificates()

// A packaged app inherits its product name and data directory from its manifest.
if (!app.isPackaged) {
  app.setName('HQ Bot')
  app.setPath('userData', process.env.HQ_BOT_TEST_HOME || join(app.getPath('appData'), 'HQ Bot Development'))
}

// Use a stable desktop data directory independent of the earlier local-only
// preview. macOS can run the new desktop without taking over a live old process.
const privatePreview = app.isPackaged && app.name === 'HQ 2 Preview'
if (privatePreview && !app.commandLine.hasSwitch('user-data-dir')) {
  const dir = join(app.getPath('appData'), 'HQ 2 Preview Desktop')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  app.setPath('userData', dir)
  app.setPath('sessionData', dir)
}
const root = app.getPath('userData')
const accounts = new GatewayAccounts(root, safeStorage, (available) => {
  for (const window of windows.values()) window.emit({ kind: 'gatewaySwitching', available })
})
const cloudSleep = new CloudSleep((hostname, asleep) => {
  for (const gateway of accounts.list().gateways) {
    if (gateway.engine || gateway.transport === 'ssh') continue
    if (new URL(gateway.base).hostname.toLowerCase().replace(/\.$/, '') !== hostname) continue
    if (asleep) forgetReader(gateway.id)
    background.sleepChanged(gateway.id, asleep)
    sourceBroker.changed(gateway.id)
  }
  shellMachinesChanged()
})
const cloud=new CloudManager(new CloudPortal(new PrivateRecord(join(root,'cloud-portal.bin'),safeStorage,validGrant),(input,init)=>fetch(input,init)),cloudSleep)
const cloudDesktop=new CloudDesktop()
// This launch shortcut can only prefill a form. Sign-in always requires a click.
let gatewayPrefill: { address: string; name: string } | undefined
if (app.commandLine.hasSwitch('hq-connect')) {
  try {
    const address = normalizeGateway(app.commandLine.getSwitchValue('hq-connect'))
    const name = app.commandLine.getSwitchValue('hq-name').trim().slice(0, 60)
    gatewayPrefill = { address, name }
  } catch {
    // Ignore malformed launch arguments.
  }
}

// A launch link belongs to the first local window. A reload after Cancel
// must not bring the old address back into a new sign-in.
function takeGatewayPrefill() {
  const value = gatewayPrefill
  gatewayPrefill = undefined
  return value
}

// The private preview records only the latest stage. Never persist addresses,
// account names, chat data, tokens or raw errors in diagnostics.
function gatewayStage(
  stage:
    | 'form-ready'
    | 'sign-in-started'
    | 'sign-in-failed'
    | 'sign-in-cancelled'
    | 'sign-in-ok'
    | 'online'
    | 'offline'
    | 'reconnecting'
    | 'roster-ready'
    | 'chat-ready',
) {
  if (!privatePreview) return
  try {
    writeFileSync(
      join(root, 'gateway-status.json'),
      JSON.stringify({ stage, version: app.getVersion(), at: Date.now() }),
      { mode: 0o600 },
    )
  } catch {
    // An unavailable diagnostic must never interrupt a connection.
  }
}

const mac = process.platform === 'darwin'
const dockIcon = mac ? new DockIcon(root) : undefined
const quitReminders=(()=>{
  if(!mac||!app.isPackaged)return
  try{return new QuitReminders(require(join(process.resourcesPath,'HQReminders.node')),join(root,'scheduled-reminders.json'))}
  catch{console.warn('Task reminders are available while HQ Bot is open.')}
})()
const windows = new Map<string, ReturnType<typeof desktop>>()
let updates: ReturnType<typeof betaUpdates> | undefined
const gatewayTabs = new GatewayTabs(root, safeStorage, () => accounts.list(), (snapshot) =>
  windows.get(snapshot.id)?.emit({ kind: 'gatewayTabs', snapshot }),
)
function updateBadge(){
  const count=background.unread+[...windows.values()].flatMap(w=>w.presence().bots).reduce((sum,b)=>sum+b.unread,0)
  if(mac && app.isReady())app.setBadgeCount(Math.min(count,9999))
}
const shortcuts = new MacShortcuts((foreground, scope) => {
  if (!windows.size) activate()
  const target = scope ? [...windows.values()].find(w => w.shortcutWindow.scope === scope)
    : windows.get(last) ?? windows.values().next().value
  if (foreground) target?.show()
  return target?.shortcutWindow
}, () => [...windows.values()].map(w => w.shortcutWindow))
const shares = new MacShares(root, gateway => windows.get(gateway)?.emit({ kind: 'macShareReady' }))
let last = ''
let quitConfirmed = false
let closedMenu:{id:string;state:DesktopMenu}|undefined
const systemKey='Command+Alt+Control+N'
function identityFor(id:string){
  return id ? JSON.stringify([id,accounts.base(id),accounts.identity(id)]) : JSON.stringify(['local',process.env.HERMES_HOME||homedir()])
}
function alertScope(id:string){return createHash('sha256').update(identityFor(id)).digest('hex')}
const pushNative=nativeMacPush()
const macPush=pushNative && new MacPush(root,safeStorage,pushNative,alertScope,(gateway,route)=>{
  openDesktop(gateway)
  windows.get(gateway)?.resumeAlert(route)
})
let startupPush:unknown
const testing=!app.isPackaged&&!!process.env.HQ_BOT_TEST_HOME
const notificationRoutes=mac && (app.isPackaged||testing) ? new NotificationRoutes(root,safeStorage,
  ids=>{if(app.isPackaged)Notification.remove(ids)},
  (gateway,scope,route)=>{
    if(scope!==alertScope(gateway))return false
    openDesktop(gateway)
    windows.get(gateway)?.resumeAlert(route)
    return true
  }) : undefined
let startupNotice=''
const restoredTasks=new Map<string,Electron.Notification>()
function activateNotice(key:string){
  if(notificationRoutes?.activate(key))return true
  if(!quitReminders?.accepts(key))return false
  restoredTasks.delete(key)
  openDesktop('')
  windows.get('')?.resumeAlert(key)
  return true
}
async function restoreNotifications(){
  if(!mac||!app.isPackaged)return
  try{
    const entries=await Notification.getHistory()
    for(const n of entries){
      if(quitReminders?.accepts(n.id)){
        restoredTasks.set(n.id,n)
        n.on('click',()=>{activateNotice(n.id)})
        n.on('close',()=>{restoredTasks.delete(n.id)})
      }else notificationRoutes?.attach(n)
    }
  }catch{/* Notification Center is unavailable. Live alerts continue. */}
}
const systemKeyPath=join(root,'system-new-chat')
let systemKeyOn=false
function setSystemKey(enabled?:boolean,restore=false){
 if(!mac)return false
 if(enabled===undefined||enabled===systemKeyOn)return systemKeyOn
 if(typeof enabled!=='boolean')throw Error('Choose whether to enable System-wide New Chat.')
 if(enabled){
    if(!testing&&!globalShortcut.register(systemKey,()=>dispatch('desk.new')))
      throw Error('This shortcut is in use. Choose a different shortcut in the other app.')
    try{if(!restore)writeFileSync(systemKeyPath,'1',{mode:0o600})}
    catch(error){if(!testing)globalShortcut.unregister(systemKey);throw error}
 }else{
    if(existsSync(systemKeyPath))unlinkSync(systemKeyPath)
    if(!testing)globalShortcut.unregister(systemKey)
 }
 return systemKeyOn=enabled
}
const attachmentLimit = new DeviceAttachmentLimit(root)
// One invitation across windows, including when Welcome opens a different gateway.
// An empty bookmark means the invitation is dismissed and no topic is in progress.
const guideFile = join(root, 'hq2-guide-topic')
const validGuideTopic = (value: string) => value === '' || guideTopics.some(({ id }) => id === value)
let guideBookmark: string | undefined
try {
  const saved = readFileSync(guideFile, 'utf8')
  if (validGuideTopic(saved)) guideBookmark = saved
} catch {
  // First launch or unavailable local storage.
}
const hardwarePath = join(root, 'software-rendering')
const startupHardware = !existsSync(hardwarePath)
if (!startupHardware) app.disableHardwareAcceleration()
const index = join(__dirname, '../renderer/index.html')
const entry = pathToFileURL(index).href

const combinedReads = new CombinedTaskReads()
const taskIncarnations = new WeakMap<object, string>()
function taskSources(): TaskSource[] {
  const roots = [{ id: '', name: 'This Mac', engine: undefined }, ...accounts.list().gateways]
  return roots.map(({ id, name, engine }) => {
    if (engine === 'openclaw') return { id, name, incarnation: 'unsupported:' + id, unsupported: true,
      current: () => accounts.list().gateways.some(row => row.id === id && row.engine === 'openclaw'),
      read: async () => { throw Error('unsupported') }, open: async () => { throw Error('unsupported') } }
    const open = windows.get(id)
    if (open) return open.taskSource(name)
    if (!id || sleeping(id)) return { id, name, incarnation: 'local-closed', current: () => !windows.has(id) && (!id || sleeping(id)),
      read: async () => { throw Error('offline') }, open: async () => { throw Error('offline') } }
    const session = accounts.session(id)
    const fetch = session.authenticatedFetch
    let incarnation = taskIncarnations.get(fetch)
    if (!incarnation) { incarnation = randomUUID(); taskIncarnations.set(fetch, incarnation) }
    const current = () => {
      try { return !windows.has(id) && accounts.session(id).authenticatedFetch === fetch }
      catch { return false }
    }
    return { id, name, incarnation, current,
      read: async () => {
        if (!current()) throw Error('unavailable')
        const answer = await responseJSON(await fetch('/api/plugins/hermes-hq-push/tasks?profile=default', {
          method: 'GET', headers: { accept: 'application/json' }, redirect: 'error',
          credentials: 'omit', signal: AbortSignal.timeout(25000),
        }))
        if (!current()) throw Error('unavailable')
        if (answer.enabled === false || record(answer.settings).enabled === false)
          return { rev: 0, tasks: [], enabled: false }
        if (!Number.isSafeInteger(answer.rev) || answer.unchanged === true || !Array.isArray(answer.tasks))
          throw Error('unavailable')
        const list = normalizeTaskList({ repeats: repeatRules, ...answer })
        if (new Set(list.tasks.map(t => t.id)).size !== list.tasks.length) throw Error('unavailable')
        return list
      },
      open: async task => {
        if (!current()) throw Error('unavailable')
        openDesktop(id)
        windows.get(id)?.openTask(task, () => {
          try { return accounts.session(id).authenticatedFetch === fetch }
          catch { return false }
        })
      },
    }
  })
}

const directory=new Map<string, DirectoryReader>()
const directoryGeneration = new Map<string, string>()
const directoryMarkers = new Map<string, ReadonlyMap<string, import('../src/shared/gateways').GatewayMarker>>()
const sourceBroker = new GatewaySourceBroker(() => {
  const roots = [{id:'', name:'Local Hermes', engine:undefined}, ...(accounts.canSwitchGateways ? accounts.list().gateways : [])]
  return roots.map(({id,name,engine}) => {
    const open = windows.get(id)
    const generation = JSON.stringify([id ? accounts.directoryGrant(id) : identityFor(''), open?.sourceGeneration() ?? 'closed'])
    const asleep = sleeping(id)
    const permissions = JSON.stringify(['directory', open?.readOnly() ?? false, asleep])
    return {id,name,engine,generation,permissions,
      ...(asleep ? {sleeping:true, presence: ():GatewayPresence => ({state:'offline', bots:[]})} : open ? {presence: () => open.presence()} : {}),
      read: () => {
        if (directoryGeneration.get(id) !== generation) forgetReader(id)
        let reader = directory.get(id)
        if (!reader) {
          reader = directoryFor(id, directoryMarkers.get(id))
          directory.set(id, reader)
          directoryGeneration.set(id, generation)
        }
        // profiles.list already includes current canonical sessions. Never fan
        // out inbox/history reads for every Bot just to display this directory.
        return reader.read(true)
      },
      close: () => {
        if (directoryGeneration.get(id) !== generation) return
        forgetReader(id)
        if (!windows.has(id)) releaseGateway(id)
      },
    }
  })
}, undefined, undefined, (id,value) => background.report(id,value))
// Closed accounts may advertise labels, never an authenticated read handle.
const sidebarReads: OwnerReads<SidebarBatch> = new OwnerReads(source => windows.get(source)?.sessionOwner(), sourceBroker.budget)
accounts.onDirectoryChange = () => { sourceBroker.changed(); shellMachinesChanged() }
const background=new BackgroundGateways(connectionFor,updateBadge,(id, markers) => {
  directoryMarkers.set(id, markers)
  const release = sourceBroker.retain(id)
  return {read: () => sourceBroker.read(id), close: () => {
    directoryMarkers.delete(id)
    release()
  }}
})
function sleeping(id: string) {
  return !!id && !accounts.isOpenClaw(id) && !accounts.sshRecord(id) && cloudSleep.has(accounts.base(id))
}
// Skip machines that would need waking, signing in or a new SSH connection.
const gatewayVersions = new GatewayVersions(() => accounts.list().gateways
  .filter(({ id, engine, transport }) => !engine && !sleeping(id) && (transport !== 'ssh' || windows.has(id)))
  .map(({ id }) => ({ id, grant: accounts.directoryGrant(id), fetch: () => accounts.session(id).authenticatedFetch })))
const rosterPhotos = new RosterPhotos()
const photoGrant = (id: string) => String(id ? accounts.directoryGrant(id) : identityFor(''))
function directoryFor(id: string, markers?: ReadonlyMap<string, import('../src/shared/gateways').GatewayMarker>) {
  return new DirectoryReader(connectionFor(id), markers,
    accounts.isOpenClaw(id) ? () => {
      const chat = openClawClient(accounts, id, () => {})
      const profiles = new OpenClawProfiles(join(root, 'gateways', id), safeStorage)
      return {
        roster: async () => profiles.apply(await chat.roster({}, true)),
        photo: profile => chat.rpc(profile, 'profiles.get_asset', { name: profile, asset: 'avatar' }),
        close: () => chat.close(),
      }
    } : undefined, () => sleeping(id), {
      offline: () => sourceBroker.offline(id),
      reconnected: () => { void sourceBroker.reconnected(id).catch(() => sourceBroker.offline(id)) },
      ...(id && mac && !accounts.isOpenClaw(id) ? { listing: () => userDevices().listing(id) } : {}),
    }, (rows, load) => rosterPhotos.read(id, photoGrant(id), rows, load))
  if (!gatewayInUse(id)) accounts.release(id)
}
// Which Bots on other machines may use this Mac. One authority serves every window.
let deviceAuthority: UserDevices | undefined
const userDevices = () => deviceAuthority ??= new UserDevices(join(root, USER_DEVICE_SETTINGS_FILE), deviceId =>
  detectDeviceFacts(realDescriptorHost({
    appVersion: app.getVersion(),
    findOnPath: command => findOnPath(command, localCommand().env.PATH),
    hermesToolsDirs: [join(process.env.HERMES_HOME || join(homedir(), '.hermes'), 'tools')],
  }), deviceId))
function connectionFor(id:string, current: () => void = () => {}, userDevice?: DeviceLink['declaration']):typeof clientFor {
  return id
    ? (profile='default',_start=false,rooms=false)=>clientFor(profile,false,rooms,()=>{
        current()
        const session=accounts.session(id)
        if(session.ssh)return session.ssh.attach(profile,rooms)
        return remoteAttach(accounts.base(id),profile,session.authenticatedFetch,rooms,session.access)
      },rooms?undefined:userDevice)
    :clientFor
}
// Terminal tabs in one window can run on another saved gateway.
function shellMachinesChanged() { for (const window of windows.values()) window.shells.machinesChanged() }
function gatewayInUse(id: string): boolean { return windows.has(id) || [...windows.values()].some(window => window.linked.uses(id) || window.shells.uses(id)) }
function releaseGateway(id: string) {
  if (!gatewayInUse(id)) accounts.release(id)
}
function forgetReader(id:string){
  directory.get(id)?.close()
  directory.delete(id)
  directoryGeneration.delete(id)
}
async function gatewayDirectory(refresh:boolean, linkedSource?:string):Promise<GatewaySection[]>{
  const sections = sourceBroker.sections().filter(s => linkedSource === undefined || s.id === linkedSource)
    .map(s => background.refreshing(s.id) ? {...s, background:true} : s)
  if (!refresh) return sections.map(s => !s.sleeping && !windows.has(s.id) && !background.refreshing(s.id)
    ? {...s, state:'closed' as const, bots:[]} : s)
  return Promise.all(sections.map(async source => ({...source, ...await sourceBroker.read(source.id)})))
}
function openDesktop(id: string, refresh = false, stayInPicker = false) {
  if (refresh) for (const window of windows.values()) window.linked.invalidate(id)
  forgetReader(id)
  // Signing in from Add Bots should leave the picker in front. Refresh an
  // existing source's credentials without opening or activating its window.
  if (stayInPicker) {
    windows.get(id)?.refresh()
    if (background.refreshing(id)) void background.refresh(id)
    return
  }
  background.opened(id)
  const prior = windows.get(id)
  if (prior) {
    prior.show()
    if (refresh) prior.refresh()
    return
  }
  const context = desktop(id)
  windows.set(id, context)
  sourceBroker.changed(id)
  context.createWindow()
}

function activate() {
  if (windows.size) {
    ;(windows.get(last) ?? [...windows.values()][0]).show()
    return
  }
  let id = ''
  try {
    const list=accounts.list()
    id=closedMenu&&(closedMenu.id===''||list.gateways.some(g=>g.id===closedMenu?.id))?closedMenu.id:list.active
  } catch {
    /* The gateway dialog reports a locked vault. */
  }
  openDesktop(id)
}

let startupReady: Promise<void> = Promise.resolve()

// Only the live bundled picker can request names. Never put names, messages
// or file paths on DistributedNotificationCenter.
async function chooseShareChat(path: string) {
  await app.whenReady()
  const native = nativeMacAccess()
  if (!native) return
  const request = { action: 'sharePicker', path }
  try {
    if ((await native(request)).status !== 'done') return
    const candidates = [...windows].flatMap(([gateway, context]) => {
      const { state, bots } = context.presence()
      if (state !== 'online' || context.readOnly()) return []
      const gatewayName = context.shortcutWindow.name?.() || 'Local Hermes'
      return bots.slice(0, 30).flatMap(({ profile, name }) => {
        const owner = context.shareOwner(profile)
        if (!owner) return []
        const label = gatewayName + ' · ' + name + ' @' + profile
        return [{ context, route: { gateway, profile, owner }, label }]
      })
    }).slice(0, 60)
    // Keep the Bot picker usable if a profile is offline or slow. Stop
    // scheduling reads before the extension's ten-second deadline.
    const deadline = Date.now() + 6000
    const rows = new Map<string, ShareChat[]>()
    const queue = [...candidates]
    const workers = Array.from({ length: 4 }, async () => {
      while (queue.length && Date.now() < deadline) {
        const item = queue.shift()!
        rows.set(item.route.owner, await item.context.shareChats(item.route.profile).catch(() => []))
      }
    })
    await Promise.race([Promise.all(workers), new Promise(resolve => setTimeout(resolve, 6100))])
    const choices: { id: string; label: string }[] = []
    for (const { context, route, label } of candidates) {
      if (context.shareOwner(route.profile) !== route.owner) continue
      choices.push({ id: shares.choices.issue(route), label: label + ' · Bot Chat' })
      for (const chat of (rows.get(route.owner) ?? []).slice(0, 6)) {
        if (choices.length >= 120) break
        const suffix = chat.sid.slice(-6)
        const duplicate = rows.get(route.owner)?.some(other => other.sid !== chat.sid && other.sid.endsWith(suffix))
        choices.push({ id: shares.choices.issue({ ...route, chat }),
          label: label + ' · ' + chat.title + ' · ' + (duplicate ? chat.sid : suffix) })
      }
      if (choices.length >= 120) break
    }
    await native({ ...request, choices })
  } catch { /* The picker retains Continue without a selection. */ }
}

async function receiveMacShare(path: string) {
  const ticket = shareTicket(path)
  if (!mac || !ticket) return
  await app.whenReady()
  await startupReady
  activate()
  const gateway = windows.has(last) ? last : windows.keys().next().value
  if (gateway === undefined) return
  let received = false
  try {
    await shares.receive(path, gateway, route => {
      const window = windows.get(route.gateway)
      if (!window || window.shareOwner(route.profile) !== route.owner) return false
      window.show()
      return true
    })
    received = true
  } catch (error) {
    if (error instanceof DuplicateShare) {
      // The first read owns the receipt. A premature failure could cause the
      // extension to remove a document while the receiver is still copying it.
      if (error.pending) return
      received = true
    } else {
      windows.get(gateway)?.emit({ kind:'noticeError', detail:'Could not open these items. Try sharing fewer files.' })
    }
  }
  // Only the originating extension owns and removes its temporary file.
  await nativeMacAccess()?.({ action:'shareReceipt', ticket, received }).catch(() => {})
}
function externalEntry(args:string[]){
  const action=args.includes('--new-chat')?'desk.new':args.includes('--favorites')?'desk.go.quick-actions':
      args.includes('--search-sessions')?'desk.searchChats':undefined
  if(action)dispatch(action)
  else activate()
}
let updateMenus=()=>{}
function dispatch(action: string) {
  const focused=BrowserWindow.getFocusedWindow()
  if(focused){
    // Players, dashboards, widgets and separate views have no chat to close.
    const web=focused.webContents
    if(action==='desk.close'&&![...windows.values()].some(ctx=>ctx.owns(web)&&!ctx.utilities.has(web)))return focused.close()
    for(const [gateway,ctx] of windows)if(ctx.utilities.has(focused.webContents)){
      if(!action.startsWith('desk.talk')){ctx.show();last=gateway}
      break
    }
  }
  // Mute and End work while another app is frontmost.
  if(!action.startsWith('desk.talk'))activate()
  windows.get(last)?.action(action)
}

function desktop(id: string) {
  const dataRoot = id ? join(root, 'gateways', id) : root
  const lockFile=join(dataRoot,'read-only')
  const forcedReadOnly=process.env.HQ_BOT_READ_ONLY==='1'
  let readOnly=forcedReadOnly || existsSync(lockFile)
  let deviceReadOnly=false
  let writing=0
  let changingHandle=false
  function dispatchChecked(allowed:boolean,perform:()=>unknown) {
    if(allowed)return perform()
    if(readOnly || deviceReadOnly)throw Error(readOnlyMessage)
    if(changingHandle)throw Error('Wait for the Bot change to finish.')
    writing++
    try {return Promise.resolve(perform()).finally(()=>writing--)}
    catch(error){writing--;throw error}
  }
  let navigation:DesktopMenu={places:[],ready:false}
  let pendingConnect: string | undefined
  function reviewConnection(address?: string) {
    pendingConnect ??= address
    if (!navigation.ready || !pendingConnect) return
    const review = pendingConnect
    pendingConnect = undefined
    emit({ kind: 'reviewConnection', address: review })
  }
  let launchAction: (() => void) | undefined
  function action(action:string, profile?:string, valid?:()=>boolean){
    const deliver = () => {
      if (!valid || valid()) emit({kind:'navigate', action, profile})
    }
    if(!navigation.ready){launchAction=deliver;return}
    deliver()
  }
  const live = new Map<string, string>()
  let pending: { attempt: AbortController; kind: 'probe' | 'sshConnect' | 'other' } | undefined
  function beginAttempt(kind: 'probe' | 'sshConnect' | 'other', busy: string) {
    if (pending) {
      if (pending.kind !== 'probe') throw Error(busy)
      pending.attempt.abort()
      pending = undefined
    }
    const attempt = new AbortController()
    const current = { attempt, kind }
    pending = current
    return {
      attempt,
      isCurrent: () => pending === current,
      finish: () => {
        if (pending === current) pending = undefined
      },
    }
  }
  const pairing = new OpenClawSignIn()
  const sshSignIn=new SSHSignIn()
  const localOnly = 'This tool requires a local Hermes installation. Switch to Local Hermes in Gateways.'
  let win: BrowserWindow | null = null
  const utilities=new UtilityWindows(()=>win,index,intent=>emit({kind:'utilityOwner',intent}), (kind,tokens)=>{
    for (const token of tokens) live.delete(token)
    if(kind === 'screen') screens.close()
    else watcher.close()
  })
  let resumeTasks: (() => void) | undefined
  function emit(event: DesktopEvent) {
    if (event.kind === 'remoteTasks' || event.kind === 'connection' && event.profile === 'default' ||
        event.kind === 'refresh' && event.tasks) {
      for (const context of windows.values()) context.emit({ kind: 'combinedTasksChanged', source: id })
    }
    if (reachesUtilities(event)) utilities.send(event)
    if (event.kind === 'connection' && event.profile === 'default' && event.state === 'online') resumeTasks?.()
    if(event.kind==='watch' && utilities.route('watchBrowser','hq:event',event))return
    if(id&&event.kind==='preview'&&event.url){
      const parsed=URL.parse(event.url)
      const isLoopback=!parsed||isLoopbackHost(parsed.hostname)
      if(isLoopback&&!(accounts.sshRecord(id)&&sshPreviewTarget(event.url))){
        if(!event.close)emit({kind:'noticeError',detail:'This page runs on the gateway computer. Open a forwarded address in the browser.'})
        return
      }
    }
    if (id && event.kind === 'connection' && event.profile === 'default') gatewayStage(event.state)
    if (win && !win.isDestroyed()) win.webContents.send('hq:event', event)
  }
  function confirmReleaseTools(closing: boolean) {
    if(!live.size || !win || win.isDestroyed()) return true
    const description=[...new Set(live.values())].join(', ')
    const answer=dialog.showMessageBoxSync(win,{
      type:'question',message:closing?'End live activity and close?':'End live activity and switch gateways?',
      detail:'This will stop '+description+' in this window. Any unfinished recording will be discarded. Saved drafts stay here.',
      buttons:['Cancel',closing?'End and close':'End and switch'],defaultId:0,cancelId:0,noLink:true
    })
    return answer === 1
  }
  function stopLiveTools() {
    if (!live.size) return
    live.clear()
    utilities.closeViewers()
    clawTools?.closeLive()
    screens.close();words.close();void liveVoice.close()
    boardEvents.close();watcher.close()
    emit({kind:'releaseTools'})
  }
  function releaseTools(closing=false) {
    if (!confirmReleaseTools(closing)) return false
    stopLiveTools()
    return true
  }
  const browser = new ChatBrowser(() => win, emit, id, accounts.sshRecord(id)?()=>accounts.ssh(id)!:undefined)
  const linkPreviews=new LinkPreviews()
  const monitor=new TileWindow(event=>{
    if(win&&!win.isDestroyed()&&!win.webContents.isDestroyed())win.webContents.send('hq:tile-window',event)
  })
  const media=new MediaWindows()
  const webVideos=new WebVideos(media)
  const uploads = new Uploads()
  const files = new Files(dataRoot, !!id, (message, file, state) => emit({ kind: 'upload', message, file, state }), attachmentLimit.read)
  files.stream=(path,mime)=>media.open(path,mime)
  const remoteRequest:import('./remoteTransport').AuthenticatedFetch|undefined=id?(route,init)=>accounts.session(id).authenticatedFetch(route,init):undefined
  const device: DeviceLink | undefined = id && mac && !accounts.isOpenClaw(id) ? userDevices().connect({
    gateway: id, target: () => identityFor(id), name: () => accounts.name(id),
    allowed: () => !readOnly && !deviceReadOnly,
    redeclare: () => hermes.offerDevice(),
    settle: gone => hermes.settleDevice(gone),
    changed: () => emit({ kind: 'userDeviceChanged' }),
    confirm: profile => {
      const row = hermes.profiles.rows.get(profile)
      return !!row && confirmDevice(askingWindow(), (owner, options) => dialog.showMessageBoxSync(owner, options),
        { profile, name: toBot(row).name, gateway: accounts.name(id) }, interfaceLanguage(app.getPreferredSystemLanguages()))
    },
  }) : undefined
  const hermes: Hermes = new Hermes(files,emit,connectionFor(id,undefined,device?.declaration),browser,remoteRequest)
  hermes.device = device
  const claw = accounts.isOpenClaw(id) ? openClawClient(accounts,id,emit,files) : undefined
  const clawWindow = claw && clawHost(() => utilities.focused() ?? win, () => accounts.openClaw(id))
  const clawTools = claw && clawService(profile => claw.tools(profile), {
    // A section open in the separate Settings window saves, copies and uploads from there.
    ...clawWindow!,
    activity(page,kind){
      if(kind)live.set(page,'the OpenClaw '+kind)
      else live.delete(page)
    },
    live(packet){
      utilities.settings('hq:claw-live',packet)
      if(win&&!win.isDestroyed()&&!win.webContents.isDestroyed())win.webContents.send('hq:claw-live',packet)
    },
    workspace: new SealedFile<Record<string,Record<string,string>>>(dataRoot, safeStorage, 'claw-workspace-view'),
    ask: new SealedFile<import('./claw/page').AskSession[]>(dataRoot, safeStorage, 'custodian-sessions'),
    chat(profile, sid) {
      if (!claw.hasProfile(profile)) throw Error('Choose an available OpenClaw agent.')
      emit({kind:'navigate', action:'chat', profile, sid})
    },
  }, () => !readOnly && !deviceReadOnly)
  const chat = claw ?? hermes
  let setupId:string|undefined
  const profiles = claw ? new OpenClawProfiles(dataRoot,safeStorage) : undefined
  let summary:GatewayPresence={state:'connecting',bots:[]}
  let sourceGeneration = randomUUID()
  let markers:Ops['gatewayPresence'][0]['markers']=[]
  let destination:GatewaySelection|undefined
  let combinedTaskDestination: { id: string; valid: () => boolean } | undefined
  let maintenanceWanted = false
  const deliverSelection=()=>{
    if (maintenanceWanted && summary.state === 'online' && navigation.ready) {
      maintenanceWanted = false
      emit({ kind: 'navigate', action: 'maintenance' })
    }
    if (combinedTaskDestination && !combinedTaskDestination.valid()) combinedTaskDestination = undefined
    if (combinedTaskDestination && summary.state === 'online' && navigation.ready && (!id || taskAccess)) {
      const task = combinedTaskDestination.id
      combinedTaskDestination = undefined
      emit({ kind: 'navigate', action: 'task', profile: 'default', task })
    }
    if(!destination || summary.state!=='online' || !summary.bots.some(bot=>bot.profile===destination?.profile))return
    if (gatewayTabs.sharing(id))
      emit({kind:'gatewayTabPage',...destination})
    else if (!destination.page && destination.historyIndex === undefined)
      emit({kind:'navigate',action:'chat',...destination})
    destination=undefined
  }
  // Old profiles keep their existing store keys. After a confirmed deletion
  // a reused handle is a new identity, even on the same path and gateway.
  const generations=new Map<string,string>()
  const generationFile=(profile:string)=>join(dataRoot,'profiles',createHash('sha256').update(profile).digest('hex'))
  const generation=(profile:string)=>{
    const file=generationFile(profile)
    if(!generations.has(profile))generations.set(profile,existsSync(file)?readFileSync(file,'utf8'):'')
    return generations.get(profile)!
  }
  const ownerRoot=(profile:string)=>{
    if (claw) return claw.hasProfile(profile) ? 'openclaw:'+id+':'+profile : undefined
    const row=hermes.profiles.rows.get(profile)
    if (!row) return
    const home=row.path || (id? 'gateway:'+id+':'+profile : undefined)
    const revision=home&&generation(profile)
    return revision?JSON.stringify([home,revision]):home
  }
  const localOwnerRoot=(profile:string)=>{
    if (claw) return ownerRoot(profile)
    if(!hermes.profiles.rows.has(profile))return
    // A pathless local profile still owns its encrypted history and receipts.
    const local=JSON.stringify(['local',process.env.HERMES_HOME||join(homedir(),'.hermes'),profile])
    return ownerRoot(profile)??(generation(profile)?JSON.stringify([local,generation(profile)]):local)
  }
  hermes.threadSeeds=new ThreadSeeds(dataRoot,safeStorage,ownerRoot)
  hermes.conversation=new ConversationModes(dataRoot,ownerRoot)
  hermes.commandHistory=new CommandHistory(
    profile => {
      const owner = localOwnerRoot(profile)
      return owner && JSON.stringify([identityFor(id),owner])
    },
    (profile,sid) => emit({kind:'commandHistory',profile,sid}),
    {root:dataRoot,cipher:safeStorage},
    detail => emit({kind:'noticeError',detail}),
  )
  const promptHistory=new PromptHistory(profile => {
    const owner = localOwnerRoot(profile)
    return owner && JSON.stringify([identityFor(id),owner])
  },dataRoot,safeStorage)
  const service=gatewayHttp(hermes,remoteRequest)
  hermes.displayHistory.source=service
  const fromHere:import('./botTransfer').TransferEnd=q=>service({...q,profile:'default',includeDefaultProfile:true,largeToolOutput:true,explain:true})
  const transfer=new BotTransfer(fromHere,undefined,archiveList(join(dataRoot,'bot-copy-cleanup.json')))
  // Every gateway has its own lock. This window's lock says nothing about another one's.
  const gatewayLocked=(source:string):boolean=>readOnly || deviceReadOnly || !!windows.get(source)?.readOnly() ||
    existsSync(join(source ? join(root, 'gateways', source) : root, 'read-only'))
  const listSessions=async (q:Ops['sessions'][0])=>{
    if (!['archived','pinned','unread'].includes(q.scope??'')) return hermes.sessions(q)
    const list = await (id ? scopedHistory(service,q) : hermes.sessions(q))
    return hermes.visibleSessions(q.profile, list, q.scope === 'unread')
  }
  const dashboard=new DashboardWindows(dashboardTransport(hermes,remoteRequest),()=>readOnly||deviceReadOnly,()=>win??undefined)
  function vaultChanged(profile?:string){
    browser.revokeLogin(profile)
    const event={kind:'vaultChanged',profile} as const
    utilities.send(event)
    emit(event)
  }
  const serviceRpc:import('./mcpAccounts').ServiceRpc=(profile,method,params,timeout=45000)=>hermes.client(profile).request(method,params,timeout)
  const composio=new Composio(new ComposioGateway(serviceRpc,service,localOwnerRoot),new ComposioApi(),
    projectFile(dataRoot,safeStorage),()=>approveDevice('reveal'),url=>shell.openExternal(url),()=>!claw&&!readOnly&&!deviceReadOnly)
  const nous=new NousAccounts(serviceRpc,profile=>endpointOwner(profile),()=>[...hermes.profiles.rows.keys()],url=>shell.openExternal(url),url=>connectorSignIn(win??undefined,url))
  const mcpAccounts=new McpAccounts(serviceRpc,service,profile=>endpointOwner(profile),url=>shell.openExternal(url))
  const wallet=new LinkWallet(service,localOwnerRoot,url=>shell.openExternal(url))
  const passwords=new OnePasswordManager(service,localOwnerRoot,()=>approveDevice('vault'),vaultChanged)
  const providerAuth=new ProviderSignIns(service,localOwnerRoot,url=>shell.openExternal(url))
  const library=new ArtifactLibrary(dataRoot,safeStorage,profile=>hermes.profiles.rows.has(profile)?
    ownerRoot(profile)??JSON.stringify(['local',process.env.HERMES_HOME||homedir(),profile,generation(profile)]):undefined,
    profile=>hermes.client(profile))
  const remoteFiles=id?new RemoteFiles(service,(url,init)=>accounts.session(id).authenticatedFetch(url,init),media,ownerRoot):undefined
  const opened=new OpenedFiles(remoteFiles)
  files.opened=opened
  if(remoteFiles)remoteFiles.opened=opened
  // Keep the original All Bots location. Individual approvals are keyed by
  // this gateway and profile generation, never by a synced path.
  function folderSetting(profile:string){
    if(profile==='default')return join(dataRoot,'default-project-folder.json')
    const root=localOwnerRoot(profile)
    if(!root)throw Error('Choose an available Bot.')
    const key=createHash('sha256').update(JSON.stringify([profile,root])).digest('hex')
    return join(dataRoot,'project-folder-'+key+'.json')
  }
  const readDefaultFolder=(profile:string):string=>{
    const file=folderSetting(profile)
    if(!existsSync(file))return ''
    const value=JSON.parse(readFileSync(file,'utf8'))
    if(typeof value!=='string'||!folderHint(value))throw Error('Choose a default project folder again.')
    return value
  }
  async function checkDefaultFolder(profile:string,path:string){
    if(!path)return ''
    if(remoteFiles){
      const browse=new RemoteFolders(remoteFiles)
      const chosen=await browse.open(profile,undefined,path)
      await browse.list({...chosen,path:'',hidden:false})
      return chosen.root
    }
    if(await realpath(path).catch(()=>'')!==path||!(await stat(path)).isDirectory())
      throw Error('The default project folder changed. Choose it again in Typing & shortcuts.')
    return path
  }
  if(!claw)hermes.defaultFolder=async profile=>{
    const owner=localOwnerRoot(profile)
    const path=readDefaultFolder(profile)||(profile!=='default'?readDefaultFolder('default'):'')
    if(!path)return ''
    if(!owner)throw Error('Choose an available Bot.')
    const checked=await checkDefaultFolder(profile,path)
    if(owner!==localOwnerRoot(profile))throw Error('This Bot changed. Choose its working folder again.')
    return checked
  }
  const remoteFolders=remoteFiles?new RemoteFolders(remoteFiles):undefined
  const favoriteGatewayId = id || localFavoriteGateway(dataRoot, alertScope(id))
  // The local gateway's public ID is empty. Bind persisted links to the
  // current Hermes home so changing HERMES_HOME cannot redirect a message.
  const localSource = 'local:' + alertScope('')
  const linkFile = new SealedFile<import('../src/shared/linkedBots').LinkedSource[]>(dataRoot, safeStorage, 'linked-bots-' + alertScope(id))
  const linked: LinkedChats = new LinkedChats(id,
    {
      read: () => readLinkedBots(linkFile.read()).map(s => s.id === localSource ? { ...s, id: '' } : s),
      save: rows => linkFile.save(rows.map(s => s.id ? s : { ...s, id: localSource })),
    },
    // The link picker needs identities only. Keep activity and pending
    // request identifiers in the separate All Gateways directory.
    async (refresh, source) => (await gatewayDirectory(refresh, source)).map(section => ({
      ...section,
      bots: section.bots.map(({profile, name, face}) => ({profile, name, face, unread: 0, working: false})),
    })),
    (source, notify) => conversationClient(sourceBroker, alertScope(source), source, (source, check) => {
      if (source) accounts.name(source) // Validate the saved account before deriving a path.
      const path = source ? join(root, 'gateways', source) : root
      const appearance = accounts.isOpenClaw(source) ? new OpenClawProfiles(path, safeStorage) : undefined
      const sourceFiles = new Files(path, !!source, undefined, attachmentLimit.read)
      const deliver = (event: DesktopEvent) => { try { check(); notify(event) } catch { /* Revoked source. */ } }
      const connect = connectionFor(source, check)
      const ownedConnection: typeof clientFor = (...args) => { check(); return connect(...args) }
      const client = appearance ? openClawClient(accounts, source, deliver, sourceFiles, check)
        : new Hermes(sourceFiles, deliver, ownedConnection)
      const fetch: import('./remoteTransport').AuthenticatedFetch = (route, init) => {
        check()
        return accounts.session(source).authenticatedFetch(route, init)
      }
      const linkedHttp = source && client instanceof Hermes ? gatewayHttp(client, fetch) : undefined
      if (linkedHttp && client instanceof Hermes) client.displayHistory.source = linkedHttp
      const remote = linkedHttp && client instanceof Hermes
        ? new RemoteFiles(linkedHttp, fetch, media, profile => {
            const bot = client.profiles.rows.get(profile)
            if (bot) return JSON.stringify([source, profile, bot.path])
          }) : undefined
      if (remote) sourceFiles.trackRemote = remote.track.bind(remote)
      return {
        hermes: client instanceof Hermes,
        roster: async () => {
          const bots = await client.roster({})
          return appearance ? appearance.apply(bots) : bots
        },
        mainSession: async bot => client instanceof Hermes ? client.mainSession(bot.id, true) : bot.session,
        open: input => client.open(input, true),
        sessions: async (profile, cursor, check) => {
          if (!(client instanceof Hermes)) return client.sessions({ profile, cursor, scope: 'stored' }, true)
          // Keep excluded parents until the linked directory has reconciled
          // aliases across pages. Only stored history has a cursor.
          const stored = await client.sessions({ profile, cursor, scope: 'stored' })
          check?.()
          if (stored.next_cursor) return stored
          const live = await client.sessions({ profile, scope: 'live' }).catch(() => undefined)
          return live ? { ...stored, sessions: [...stored.sessions, ...live.sessions] } : stored
        },
        answer: input => client.answer(input),
        stop: (profile, sid, generation) => client.rpc(profile, 'session.interrupt', {session_id: sid, execution_generation: generation}),
        model: input => client.modelChange(input),
        ...(client instanceof Hermes ? {
          protectedInput: mac && nativeMacAccess() ? input => readProtected(client,source,input,true) : undefined,
          queue: (profile,operation,params) => client.rpc(profile,({
            cancel:'prompt.cancel',steer:'prompt.steer_queued',replace:'prompt.replace_queued',resume:'prompt.resume_queue',
          } as const)[operation],params),
        } : {
          side: input => client.side(input),
          supportsSide: () => client.supportsSide(),
        }),
        transcribe: client instanceof Hermes ? (profile, data) =>
          gatewayTranscript(gatewayHttp(client, source ? fetch : undefined), profile, data, 'audio/wav') : undefined,
        memo: (data, metadata) => sourceFiles.temporaryMemo(data, metadata),
        pick: async remaining => {
          const result = await dialog.showOpenDialog(win!, { properties: ['openFile', 'multiSelections'] })
          if (result.canceled) return []
          check()
          if (result.filePaths.length > remaining) throw Error('Choose up to ' + remaining + ' more files.')
          const picked = []
          for (const path of result.filePaths) {
            const attachment = await sourceFiles.pick(path)
            if (attachment.mime === 'inode/directory') throw Error('Choose a file to attach.')
            picked.push(sourceFiles.grant(attachment.id).file)
          }
          return picked
        },
        save: async (profile, sid, file, check) => {
          await exportFile(file.name, async () => {
            check()
            const read = async () => {
              if (file.url && /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/.test(file.url)) {
                const bytes = Buffer.from(file.url.split(',')[1], 'base64')
                sourceFiles.checkSize(bytes.length)
                return bytes
              }
              if (file.path && file.id.startsWith('path:')) {
                if (remote) return remote.bytes(remote.check({profile,sid,path:file.path}), sourceFiles.maxBytes())
                if (!source) {
                  const path = await sourceFiles.validate(file.path)
                  sourceFiles.checkSize((await stat(path)).size)
                  return readFile(path)
                }
              }
              return sourceFiles.bytesFor(file)
            }
            const bytes = await read()
            check()
            return bytes
          })
        },
        send: (input, assigned, upload) => client.send(input, assigned, {
          ...upload, commit: () => { check(); upload.commit() },
        }),
        close: () => {
          client.close()
          if (source && !windows.has(source) && !directory.has(source) && !background.refreshing(source)) releaseGateway(source)
        },
      }
    }),
    gatewayLocked,
    (token, view) => emit({ kind: 'linkedChat', token, view }),
    sidebarReads,
  )
  const folders = new Folders(profile => hermes.profiles.rows.get(profile)?.path ? localOwnerRoot(profile) : undefined)
  const approveRemoteFolder = async (profile: string, path: string) => {
    const owner = win
    if (!owner || owner.isDestroyed()) return false
    const clean = (v: string) => v.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]+/g, ' ').trim().slice(0, 512)
    const response = await dialog.showMessageBox(owner, {
      type: 'question', buttons: ['Cancel', 'Open folder'], defaultId: 0, cancelId: 0, noLink: true,
      message: 'Open this folder on ' + clean(accounts.name(id)) + ' for @' + clean(profile) + '?',
      detail: clean(path) + '\n\nAllow browsing this gateway folder in this window.',
    })
    return response.response === 1 && !owner.isDestroyed() && win === owner
  }
  const favoriteFolders = new FavoriteFolders(folders, remoteFolders, localOwnerRoot,
    async (profile, hint) => {
      const result = await dialog.showOpenDialog(win!, {
        title: 'Choose a Favorites folder for @' + profile,
        buttonLabel: 'Allow access', properties: ['openDirectory'],
        defaultPath: hint.startsWith('/') ? hint : undefined,
      })
      return result.canceled ? undefined : result.filePaths[0]
    },
    approveRemoteFolder)
  if(remoteFiles)files.trackRemote=remoteFiles.track.bind(remoteFiles)
  const references=new ComposerReferences(files, remoteFolders??folders,
    profile=>{
      const owner=!claw && localOwnerRoot(profile)
      return owner?JSON.stringify([identityFor(id),owner]):undefined
    },
    (profile,sid)=>{
      if(!hermes.hasChat(profile,sid))throw Error('Open the original conversation first.')
      return hermes.chatDirectory(profile,sid)
    },
    async (profile,sid,word)=>{
      const client=hermes.client(profile)
      const result=await client.request<import('../vendor/hermes/gateway-contract.generated').CompletionItemsResult>(
        'complete.path',{session_id:sid,word},5000)
      if(client!==hermes.client(profile))throw Error('The gateway changed. Choose the reference again.')
      return result
    },remoteFiles)
  files.references=references
  hermes.outputs=new ToolOutputs(service,ownerRoot)
  hermes.shots=new ScreenShots(service,captureDownload(hermes,id?(route,init)=>accounts.session(id).authenticatedFetch(route,init):undefined),
    profile=>hermes.profiles.rows.has(profile)?ownerRoot(profile)??JSON.stringify(['local',profile,generation(profile)]):undefined)
  const voiceHost=id?()=>{
    const session=accounts.session(id)
    return {base:accounts.base(id),authenticatedFetch:session.authenticatedFetch,access:session.access,ssh:session.ssh?.socket}
  }:undefined
  const sockets=pluginSocket(hermes,voiceHost)
  const phoneIdentity=identityFor(id)
  const visibleAgents = new Set<string>()
  function sessionOwner(): ReadOwner<SidebarBatch> | undefined {
    if (sleeping(id) || !win || win.isDestroyed() || summary.state !== 'online' || identityFor(id) !== phoneIdentity) return
    // Presence can narrow the roster, never grant access. Bind each lease to
    // this live transport, account, profile homes and current read permission.
    const grants = new Map<string, unknown>()
    const mains = new Map<string, string | undefined>()
    const connection = hermes.connectionId('default')
    for (const { profile } of summary.bots) {
      if (claw) {
        if (!visibleAgents.has(profile) || !claw.hasProfile(profile)) continue
        const wire = claw.tools(profile)
        if (wire.valid() && wire.supports('sessions.list') && wire.allows('read', 'sessions.list'))
          grants.set(profile, [wire.epoch, wire.session])
      } else {
        const row = hermes.profiles.rows.get(profile)
        if (!row || !connection) continue
        const bot = toBot(row)
        if (bot.hidden || bot.members) continue
        grants.set(profile, [localOwnerRoot(profile), bot.session])
        mains.set(profile, bot.session)
      }
    }
    return {
      id, incarnation: JSON.stringify([sourceGeneration, connection, readOnly, deviceReadOnly, [...grants]]),
      permits: profile => grants.has(profile),
      read: async current => {
        const batch = await (claw ? claw.sidebar(current) : hermesSidebar(service, current, p => mains.get(p)))
        if (!current()) throw Error('This gateway changed. Refresh and try again.')
        // Attention can rank a verified chat, never introduce one.
        for (const { profile, attention } of summary.bots) {
          if (!attention) continue
          const chat = batch.rows.get(profile)?.find(row => row.sid === attention)
          if (chat) chat.attention = true
        }
        return batch
      },
    }
  }
  function sessionsSource(pages:number) {
    const owner = sessionOwner()
    if (!owner || !gatewayTabs.sharing(id)) return
    const bots = summary.bots.filter(bot=>owner.permits(bot.profile))
    return {
      ...owner, bots, writable:!readOnly && !deviceReadOnly, claw:!!claw,
      read: (current:()=>boolean) => readGatewaySessions(bots,pages,current,
        profile => claw ? claw.tools(profile).session : toBot(hermes.profiles.rows.get(profile)!).session,
        async (profile,cursor) => {
          if (claw) return claw.sessions({profile,cursor,scope:'stored'},true)
          const stored = await hermes.sessions({profile,cursor,scope:'stored'})
          if (cursor || !current()) return stored
          const live = await hermes.sessions({profile,scope:'live'}).catch(()=>undefined)
          return live ? {...stored,sessions:[...stored.sessions,...live.sessions]} : stored
        }),
    }
  }
  const gatewaySessions: GatewaySessions = new GatewaySessions(
    (source,pages)=>windows.get(source)?.sessionsSource(pages), sourceBroker.budget)
  function sessionsChanged() {
    if (gatewayTabs.sharing(id)) for (const [other,context] of windows)
      if (gatewayTabs.sharing(other)) context.emit({kind:'gatewayRosterChanged'})
  }
  const macNative = mac && !claw ? nativeMacAccess() : undefined
  let readingProtected = false
  async function readProtected(client: Hermes, source: string, q: Ops['answer'][0], linked: boolean) {
    const parent = win
    const native = linked ? nativeMacAccess() : macNative
    if (!native || !parent || parent.isDestroyed() || !parent.isFocused() || readingProtected || !/^[A-Za-z0-9_.-]{1,128}$/.test(q.profile))
      throw Error(linked ? 'Reopen the request in its original window.' : 'Reopen the vault request in its original window.')
    const prompt = client.protectedPrompt(q,linked)
    const gateway = source ? new URL(accounts.base(source)).host : 'Local Hermes'
    const handle = parent.getNativeWindowHandle()
    const windowHandle = Buffer.isBuffer(handle) && handle.length >= 8 ? handle.readBigUInt64LE(0).toString(16) : undefined
    readingProtected = true
    try {
      const result = await native({ action:'protectedPrompt', ...prompt, gateway, profile:q.profile, ...(windowHandle ? { windowHandle } : {}) })
      if (result.status === 'cancelled') return
      if (win !== parent || prompt.expires <= Date.now()) throw Error('Reopen the original request.')
      client.protectedPrompt(q,linked)
      const { identifier, value } = result
      if (result.status !== 'done' || typeof value !== 'string' || !value || value.length > 16_384 ||
          [value, identifier].some(field => typeof field === 'string' && /\x1dhermes-hq:|\\u001dhermes-hq:/i.test(field)) ||
          (prompt.field === 'save' && (typeof identifier !== 'string' || !identifier.trim() || identifier.length > 512)) ||
          (prompt.field === 'code' && (!value.trim() || value.length > 256)))
        throw Error('Could not read the response. Check the fields and try again.')
      return prompt.field === 'save' ? JSON.stringify({ identifier, password:value }) :
        prompt.field === 'code' ? value.trim() : value
    } finally { readingProtected = false }
  }
  const canWriteAccount = () => !!win && !win.isDestroyed() && !readOnly && !deviceReadOnly &&
    (!id || phoneIdentity === JSON.stringify([id,accounts.base(id),accounts.identity(id)]))
  const endpointOwner = (profile:string) => {
    const scope = !claw && localOwnerRoot(profile)
    return scope && identityFor(id) === phoneIdentity ? JSON.stringify([phoneIdentity,scope]) : undefined
  }
  const shareOwner = (profile: string) => {
    if (!canWriteAccount() || !shortcutProfiles.includes(profile) ||
        !summary.bots.some(bot => bot.profile === profile)) return
    const owner = localOwnerRoot(profile)
    return owner && JSON.stringify([phoneIdentity, profile, owner])
  }
  const shareChats = async (profile: string) => {
    const owner = shareOwner(profile)
    if (!owner || claw) return []
    const chats = await hermes.shareSessions(profile)
    if (owner !== shareOwner(profile)) throw Error('Choose the Bot again.')
    return chats
  }
  const writableEndpointOwner = (profile:string) => canWriteAccount() ? endpointOwner(profile) : undefined
  let accessRevision = 0
  // Keep durable owners independent of connection lifetimes. Refreshing a
  // login closes the old clients, even when the account name is unchanged.
  const syncScope = (profile:string, write=true) => {
    const owner = write ? writableEndpointOwner(profile) : endpointOwner(profile)
    const primary = hermes.connectionId('default')
    const connection = hermes.connectionId(profile)
    if (owner && primary && connection)
      return JSON.stringify([owner,profile,primary,connection,accessRevision])
  }
  const pluginChanges = new Map<string,number>()
  const cardScope = (profile:string) => {
    const scope = syncScope(profile)
    return scope && JSON.stringify([scope,pluginChanges.get(profile)])
  }
  const pluginsChanged = (profile:string) => {
    pluginChanges.set(profile,(pluginChanges.get(profile)??0)+1)
    if (profile === 'default') discoverTasks(true)
  }
  const push = !claw ? macPush?.bind({
    gateway:id,scope:alertScope(id),http:service,writable:canWriteAccount,
    generation:profile=>hermes.profiles.rows.has(profile)?generation(profile):undefined,
    warn:detail=>emit({kind:'noticeError',detail}),
    changed:()=>emit({kind:'macPushChanged'}),
  }) : undefined
  let shortcutProfiles: string[] = []
  const shortcutWindow: ShortcutWindow = {
    name: () => id ? accounts.name(id) : 'Local Hermes',
    scope: createHash('sha256').update(phoneIdentity).digest('hex').slice(0,32),
    generations: () => Object.fromEntries(shortcutProfiles.flatMap(profile =>
      localOwnerRoot(profile) ? [[profile, generation(profile)]] : [])),
    writable: canWriteAccount,
    emit,
    prepare: (path, message, writable) => shares.forShortcut(path, message, { root: dataRoot, files, writable }),
  }
  let away = false, suspended = false, switchedUser = false
  const makeViewing = () => !claw ? new ViewingLease(service, () =>
    canWriteAccount() && !away && !suspended && !switchedUser &&
    !!win?.isFocused() && win.isVisible() && !win.isMinimized() &&
    powerMonitor.getSystemIdleState(120) === 'active', profile => syncScope(profile, false)) : undefined
  let viewing = makeViewing()
  const macTasks = new MacTasks({
    native:macNative,
    owner:profile=>{
      if(id||claw||readOnly||deviceReadOnly||!win||win.isDestroyed()||!localOwnerRoot(profile))return
      return localOwnerRoot('default')
    },
    records:reminderStore(hermes.profiles),privacy:()=>macPrivacy('reminders')
  })
  const macAccess = new MacAccess({
    account: phoneIdentity,
    file: macFile(dataRoot, phoneIdentity, safeStorage),
    native: macNative, http: service, privacy: macPrivacy,
    writable: () => !!win && !win.isDestroyed() && !claw && !readOnly && !deviceReadOnly &&
      hermes.profiles.rows.has('default') && (!id || phoneIdentity === JSON.stringify([id,accounts.base(id),accounts.identity(id)])),
    visible: () => !!win && !win.isDestroyed() && win.isVisible() && !win.isMinimized() &&
      !away && !suspended && !switchedUser && ['active','idle'].includes(powerMonitor.getSystemIdleState(1)),
    approve: () => approveDevice('deviceAccess'),
    updated: (draft) => {
      const event: DesktopEvent = {kind:'macAccessChanged',draft}
      emit(event)
      utilities.send(event)
    },
  })
  const phone = new Phone(
    phoneFile(dataRoot, phoneIdentity, safeStorage),
    profile => !claw && (!id || phoneIdentity === identityFor(id)) ? localOwnerRoot(profile) : undefined,
    () => approveDevice('phone'),
    () => shell.openExternal('https://portal.samplehost.invalid/'),
    () => !claw && canWriteAccount(),
  )
  function confirmPhoneClose(quit = false) {
    if (!win || win.isDestroyed() || !phone.leavingCall()) return true
    return dialog.showMessageBoxSync(win, {
      type: 'warning',
      message: quit ? 'Quit while a phone call may be active?' : 'Stop checking this phone call?',
      detail: 'The call may continue and incur charges. Keep this window open to supervise or end the call.',
      buttons: ['Keep open', quit ? 'Quit anyway' : 'Close anyway'],
      defaultId: 0, cancelId: 0, noLink: true,
    }) === 1
  }
  // Quit asks here first. Nothing is shut down until every window agrees.
  function confirmQuit() {
    if (!win || win.isDestroyed()) return true
    return !changingHandle && utilities.canClose(win) && confirmPhoneClose(true) && confirmReleaseTools(true)
  }
  const liveVoice=new LiveVoice(service,localOwnerRoot,emit)
  const words=new LiveWords(localOwnerRoot,openRecognizer(hermes,app.isPackaged,voiceHost))
  const groupControls=new RoomControls(hermes)
  const appGroups=new AppGroups(hermes,dataRoot,safeStorage,profile=>{
    const row=hermes.profiles.rows.get(profile)
    return row&&(ownerRoot(profile)??JSON.stringify(['local',process.env.HERMES_HOME||homedir(),profile,generation(profile)]))
  },()=>!readOnly&&!deviceReadOnly,()=>emit({kind:'refresh',profile:'default',rooms:true}))
  const shells:Shells=new Shells(dataRoot,safeStorage,service,sockets,emit,{
    owner:id?JSON.stringify([id,accounts.base(id),accounts.identity(id)]):
      JSON.stringify(['local',process.env.HERMES_HOME||homedir()]),
    ...terminalAccess(()=>win,()=>id?accounts.name(id):'Local Hermes',()=>readOnly||deviceReadOnly)
  },claw?undefined:shellMachines({
    self:id,root,accounts,cipher:safeStorage,hermes,identity:identityFor,
    blocked:other=>sleeping(other)||gatewayLocked(other),
    open:(other):ShellConsent|undefined=>windows.get(other)?.shells.consent,
    confirm:other=>terminalAccess(()=>win,()=>accounts.name(other),()=>gatewayLocked(other)).confirm('allow'),
    release:other=>{if(!windows.has(other)&&!directory.has(other)&&!background.refreshing(other))releaseGateway(other)},
    changed:shellMachinesChanged,
  }))
  const boardEvents=new BoardEvents(sockets,board=>emit({kind:'boardChanged',board}))
  const watcher=new WatchBrowser(service,sockets,emit,()=>readOnly||deviceReadOnly,localOwnerRoot)
  const suggestions=new Suggestions(dataRoot,safeStorage,ownerRoot,service,cardScope)
  const cards = new CardCapabilities(service, writableEndpointOwner, cardScope)
  const managePlugin = pluginManager(hermes, endpointOwner,
    new SealedFile<import('./plugins').PluginOutcomes>(dataRoot, safeStorage, 'plugin-outcomes-' + alertScope(id)))
  const recovery = new Recovery(dataRoot, safeStorage, ownerRoot,files,(id,profile)=>emit({kind:'sendSaved',id,profile}))
  const delivery=new Delivery(recovery,hermes,appGroups)
  const continuity = new Continuity(dataRoot, safeStorage, files, ownerRoot, () => identityFor(id))
  const pages=new BrowserHistory(dataRoot,safeStorage,localOwnerRoot)
  const tileRoot=(profile:string)=>!id&&hermes.profiles.rows.has(profile)?
    managedTileRoot(dataRoot,JSON.stringify([profile,ownerRoot(profile)??process.env.HERMES_HOME??homedir(),generation(profile)])):undefined
  const extensions = extensionOperations(hermes,tileRoot)
  const tileWork=new TileWork(()=>hermes.client('default'))
  const imports=new HQImport(dataRoot,safeStorage,()=>id?accounts.nativeAccount(id):undefined,
    ()=>new Map([...hermes.profiles.rows.keys()].flatMap(profile=>{
      const key=ownerRoot(profile)
      return key?[[profile,key] as const]:[]
    })),async()=>{
      if(!win||win.isDestroyed())return
      const result=await dialog.showOpenDialog(win,{title:'Choose HQ Application Support',properties:['openDirectory']})
      return result.canceled?undefined:result.filePaths[0]
    },files)
  const desktopPrefs = new DesktopPreferences(dataRoot,safeStorage,remoteRequest ??
    preferencePath(process.env.HERMES_HOME || join(homedir(),'.hermes')))
  const synced=new PreferenceSync(dataRoot,safeStorage,()=>ownerRoot('default'),()=>hermes.client('default'),()=>syncScope('default'))
  const instructions=new InstructionJournal(dataRoot,safeStorage,profile=>{
    const row=hermes.profiles.rows.get(profile)
    return row&&(ownerRoot(profile)??JSON.stringify(['local',process.env.HERMES_HOME||homedir(),profile,generation(profile)]))
  })
  const answers=new AnswerBook(dataRoot,safeStorage,localOwnerRoot,chat)
  const alerts=new DesktopAlerts(()=>show(),emit,!!id,
    notificationRoutes?.bind({gateway:id,scope:alertScope(id),generation}))
  let pendingAlert:RestoredAlert|string|undefined
  function deliverAlert(){
    if(!pendingAlert || !navigation.ready || summary.state!=='online')return
    if(typeof pendingAlert==='string'){
      const opened=quitReminders?.resolve(pendingAlert)
      if(!opened?.ready)return
      pendingAlert=undefined
      if(opened.task)emit({kind:'navigate',action:'task',profile:'default',task:opened.task})
      else action('desk.go.tasks')
      return
    }
    const {profile,sid,delivery,task,generation:revision}=pendingAlert
    pendingAlert=undefined
    if(generation(profile)!==revision || !summary.bots.some(b=>b.profile===profile))return
    emit({kind:'navigate',action:task?'task':delivery?'delivery':'chat',profile,sid,task})
  }
  let warned = false
  const warnRecovery = () => {
    if (!warned) emit({ kind: 'recoveryUnavailable' })
    warned = true
  }
  const screens = new Screens((packet) => {
    if(utilities.route('screen','hq:screen',packet))return
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('hq:screen', packet)
  },id?()=>({base:accounts.base(id),access:accounts.session(id).access,ssh:accounts.session(id).ssh?.socket}):undefined)
  const terminal = new HermesTerminal(
    hermes.profiles,
    (packet) => {
      utilities.settings('hq:terminal', packet)
      if (win && !win.isDestroyed() && !win.webContents.isDestroyed())
        win.webContents.send('hq:terminal', packet)
    },
    (profile, sid) => hermes.hasChat(profile, sid),
  )
  const show = () => {
    if (!win) return createWindow()
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  }

  const localAgent = agentOperations(hermes.profiles)
  const messaging=id?remoteMessaging(service,endpointOwner):{}
  const serviceBytes = id && !claw ? gatewayBytes(hermes, remoteRequest) : undefined
  const serviceUpload = id && !claw ? gatewayUpload(hermes, remoteRequest) : undefined
  const combinedTasks = combinedReads.view(() =>
    mac && !claw && win && !win.isDestroyed() && phoneIdentity === identityFor(id) ? taskSources() : [])
  const taskWindowIncarnation = randomUUID()
  function taskSource(name: string): TaskSource {
    const lease = syncScope('default', false)
    const incarnation = JSON.stringify([taskWindowIncarnation, lease])
    const current = () => !!lease && windows.get(id)?.hermes === hermes && summary.state === 'online' &&
      syncScope('default', false) === lease
    return { id, name, incarnation, current,
      read: async () => {
        if (!current()) throw Error('unavailable')
        const list = await (tasksRemote ? tasksRemote.readSnapshot() : localAgent.tasks({ profile: 'default' }))
        if (!current()) throw Error('unavailable')
        return list
      },
      open: async task => {
        if (!current()) throw Error('unavailable')
        show()
        combinedTaskDestination = { id: task, valid: current }
        deliverSelection()
      },
    }
  }
  let taskAccess: boolean | undefined
  let taskProbe: string | undefined
  const taskOwner = (profile: string) => {
    const owner = endpointOwner(profile)
    return owner && win && !win.isDestroyed()
      ? JSON.stringify([owner, hermes.connectionId('default'), accessRevision]) : undefined
  }
  const tasksRemote = id && !claw ? remoteTasks(service, hermes.profiles, taskOwner, serviceBytes, available => {
    if (taskAccess === available) return
    if (!available) void forgetTaskList().catch(() => {})
    taskAccess = available
    emit({ kind: 'remoteTasks', available })
    if (available) deliverSelection()
    else combinedTaskDestination = undefined
  }) : undefined
  function discoverTasks(force = false) {
    const scope = taskOwner('default')
    if (!tasksRemote || !scope || (!force && taskProbe === scope)) return
    taskProbe = scope
    void tasksRemote.probe()
  }
  const { reconnect, forgetTaskList, ...taskOps } = taskOutbox(tasksRemote?.ops ?? localAgent,
    () => endpointOwner('default') || undefined, canWriteAccount,
    tasksRemote ? { root: dataRoot, cipher: safeStorage } : undefined, () => taskAccess !== false)
  if (tasksRemote) resumeTasks = () => {
    discoverTasks(true)
    void reconnect().then(list => {
      if (list) emit({ kind: 'refresh', profile: 'default', tasks: true })
    }).catch(() => { /* Tasks reports unavailable storage on the next read. */ })
  }
  const kanbanRemote =
    id && !claw && serviceBytes && serviceUpload
      ? remoteKanban(service, serviceBytes, serviceUpload, hermes.profiles, localOwnerRoot, () => canWriteAccount())
      : undefined
  const zeroUsage = { sessions: 0, calls: 0, input: 0, output: 0, cached: 0, reasoning: 0, estimate: 0, actual: 0 }
  const remoteUsageOp: ((q: Ops['agentUsage'][0]) => Promise<Ops['agentUsage'][1]>) | undefined =
    id && !claw
      ? async (q) => {
          if (!hermes.profiles.known(q.profile)) throw Error('Choose an existing Bot.')
          const owner = localOwnerRoot(q.profile)
          if (!owner) throw Error('Reconnect to this gateway to read usage.')
          const data = await maintenance.usage(
            service,
            q.days,
            [q.profile],
            () => localOwnerRoot(q.profile) === owner,
          )
          return {
            days: data.days,
            total: {
              ...zeroUsage,
              sessions: data.sessions ?? 0,
              input: data.input ?? 0,
              output: data.output ?? 0,
              cached: data.cacheRead ?? 0,
              estimate: data.cost ?? 0,
            },
            daily: data.daily.map((d) => ({
              ...zeroUsage,
              day: d.day,
              sessions: d.sessions ?? 0,
              input: d.input,
              output: d.output,
              estimate: d.cost ?? 0,
            })),
            models: data.models.map((m) => ({
              ...zeroUsage,
              name: m.name,
              sessions: m.sessions ?? 0,
              estimate: m.cost ?? 0,
            })),
            tasks: [],
            skills: data.skills.map((s) => ({ name: s.name, count: s.uses })),
            tools: [],
          }
        }
      : undefined
  const remoteUnlocked = new Set<string>([
    ...Object.keys(tasksRemote?.ops ?? {}),
    ...Object.keys(kanbanRemote ?? {}),
    ...(remoteUsageOp ? ['agentUsage'] : []),
  ])
  const agentKeys=id?remoteEnvironment(service,localOwnerRoot):localAgent.agentKeys
  const reveal=new EnvironmentReveal(service,localOwnerRoot,async q=>agentKeys(q),
    ()=>deviceSheet(w=>w===win||utilities.has(w.webContents)))
  const restricted = new Set<string>([
    ...Object.keys(localAgent).filter(
      key=>key!=='agentKeys'&&!Object.hasOwn(messaging,key)&&!remoteUnlocked.has(key),
    ),
    'gatewayInfo',
    'terminalOpen',
    'hermesHelp',
    'folderReveal',
  ])
  // Save and Share sheets belong to the window that asked. Read this before the first await.
  let asking:Electron.WebContents|undefined
  const askingWindow=()=>asking&&BrowserWindow.fromWebContents(asking)||win
  async function exportFile(name:string,read:()=>Promise<Uint8Array>,share=false,png=false,save?:(path:string)=>Promise<void>){
    const owner=askingWindow()
    if(!owner||owner.isDestroyed())throw Error('Reopen the file first.')
    const filename=safeName(name).replace(/^\.+/,'')||'Document'
    if(share){
      if(process.platform!=='darwin')throw Error('Save a copy before sharing it.')
      const data=await read()
      if(owner.isDestroyed())return false
      const dir=await mkdtemp(join(app.getPath('temp'),'hq-share-'))
      const path=join(dir,filename)
      const cleanup=()=>rmSync(dir,{recursive:true,force:true})
      try{
        await writeFile(path,data,{mode:0o600,flag:'wx'})
        new ShareMenu({filePaths:[path]}).popup({window:owner})
        app.once('before-quit',cleanup)
        setTimeout(()=>{
          app.off('before-quit',cleanup)
          void rm(dir,{recursive:true,force:true}).catch(()=>{})
        },30*60*1000).unref()
      }catch(e){cleanup();throw e}
      return true
    }
    const selected=await dialog.showSaveDialog(owner,{defaultPath:join(app.getPath('downloads'),filename),
      ...(png?{filters:[{name:'PNG image',extensions:['png']}]}:{}),properties:['showOverwriteConfirmation','createDirectory']})
    if(selected.canceled||!selected.filePath)return false
    if(save)await save(selected.filePath)
    else await writeFile(selected.filePath,await read(),{mode:0o600})
    return true
  }
  const ops: { [K in keyof Ops]: (args: Ops[K][0]) => Ops[K][1] | Promise<Ops[K][1]> } = {
    localRoster: () => {
      if (id) return { bots: [] }
      const installation = localInstallation()
      try {
        return { installation, bots: localRoster(hermes.profiles) }
      } catch {
        // An unreadable or uninitialized profile must not hide an installed CLI.
        return { installation, bots: [] }
      }
    },
    ...localAgent,
    ...(tasksRemote?.ops ?? {}),
    ...taskOps,
    ...(kanbanRemote ?? {}),
    ...(remoteUsageOp ? { agentUsage: remoteUsageOp } : {}),
    taskChatIndex: async () => {
      if (claw || (id && !tasksRemote)) return []
      // A sidebar read must never flush the Tasks outbox or open a session.
      const list = await (tasksRemote?.ops ?? localAgent).tasks({ profile: 'default' })
      return [...taskChatIndex(list)]
    },
    taskChat:taskChats({
      owner:profile=>!claw&&taskAccess!==false&&canWriteAccount()
        ? (tasksRemote ? taskOwner(profile) : localOwnerRoot(profile)) : undefined,
      list:tasksRemote?.ops.tasks??localAgent.tasks,
      create:(profile,params,verify)=>createOwnedChat(hermes.client(profile),profile,params,verify),
      link:tasksRemote?.chatLink??chatLinkStore(hermes.profiles),
    }),
    taskDocument:taskDocuments({
      available:(profile,write)=>!claw&&taskAccess!==false&&hermes.profiles.known(profile)&&(!write||canWriteAccount()),
      scope: tasksRemote ? () => taskOwner('default') : undefined,
      remotePreview: tasksRemote && remoteFiles ? async q => {
        const ref = await tasksRemote.attachment(q)
        if (files.hasCustomLimit()) files.checkSize((await remoteFiles.stat(ref)).size)
        return remoteFiles.preview(ref)
      } : undefined,
      files,
      store:tasksRemote?.documentStore??documentStore(hermes.profiles),
      pick:async()=>{
        const parent = BrowserWindow.getFocusedWindow()
        if (!parent || parent!==win && !utilities.has(parent.webContents)) throw Error('Reopen the original task.')
        const result=await dialog.showOpenDialog(parent,{title:'Attach a file or photo to this task',properties:['openFile']})
        if (!result.canceled && !parent.isDestroyed()) return result.filePaths[0]
      },
    }),
    ...messaging,
    agentKeys,
    environmentReveal:q=>reveal.run(q),
    artifactList:q=>library.list(q),
    artifactPreview:async q=>{
      const item=library.resolve(q)
      if(remoteFiles){remoteFiles.allow(q);return remoteFiles.preview(q)}
      files.track([{id:'chosen',role:'assistant',text:'',time:0,files:[{...item.file}]}],undefined,q.profile,q.sid)
      return {...await files.inspect(q.path,true,q.profile,q.sid),path:q.path}
    },
    remotePreview: async (q) => {
      if (!remoteFiles) throw Error('Select a remote Bot first.')
      const ref = remoteFiles.check(q)
      if (files.hasCustomLimit()) files.checkSize((await remoteFiles.stat(ref)).size)
      return remoteFiles.preview(ref)
    },
    historyThumbnail: ({ ticket }) => files.thumbnails?.resolve(ticket),
    replyImage: async (q) => {
      if (!replyImageType(q.path)) return
      if (remoteFiles) return remoteFiles.replyImage(remoteFiles.check(q), Math.min(replyImageBytes, files.maxBytes()))
      return files.replyImage(q.path, [hermes.profiles.rows.get(q.profile)?.path, hermes.chatDirectory(q.profile, q.sid)], q.profile, q.sid)
    },
    tileWindow:q=>monitor.apply(q),
    tileWork:q=>tileWork.apply(q),
    ...tileOperations(hermes,files,id?undefined:new ArtifactGrants(dataRoot,safeStorage,profile=>
      hermes.profiles.rows.has(profile) ? ownerRoot(profile)??JSON.stringify(['local',profile,generation(profile)]) : undefined
    ),()=>win,remoteFiles,tileRoot,id?service:undefined),
    ...jobOperations(hermes.profiles,id?service:undefined),
    modelSetup:modelSettings(service,ownerRoot),
    hqImport:q=>imports.request(q),
    gatewayBackup:gatewayBackup(service,ownerRoot,{
      pick:async()=>{
        if(!win||win.isDestroyed())return
        const result=await dialog.showOpenDialog(win,{title:'Import Hermes settings',filters:[{name:'Hermes settings',extensions:['json']}],properties:['openFile']})
        return result.canceled?undefined:result.filePaths[0]
      },
      save:async name=>{
        if(!win||win.isDestroyed())return
        const result=await dialog.showSaveDialog(win,{title:'Export Hermes settings',defaultPath:join(app.getPath('downloads'),name),
          filters:[{name:'Hermes settings',extensions:['json']}],properties:['showOverwriteConfirmation','createDirectory']})
        return result.canceled?undefined:result.filePath
      }
    }),
    openWorkspace: (q) =>
      q.id === 'gateway' ? emit({ kind: 'navigate', action: 'gateways' }) : openWorkspace(q),
    recentChats: ()=>continuity.recent(),
    keepChats: data=>continuity.keep(data),
    clearChats: ()=>continuity.clear(),
    draftIndex: input=>continuity.index(input?.generation),
    draftFiles: input=>continuity.remember(input),
    restoreFiles: input=>continuity.restore(input),
    desktopModels:async q=>{
      const scope=syncScope('default')
      const owner=writableEndpointOwner('default')
      if(!scope || !owner || claw)throw Error('Reconnect to a writable Hermes gateway.')
      const catalog=await hermes.client('default').request<import('../vendor/hermes/gateway-contract.generated').ModelOptionsResult>(
        'model.options',{picker_usage:false,include_unconfigured:false})
      return desktopPrefs.sync(owner,q,catalog.providers,()=>scope===syncScope('default') && owner===writableEndpointOwner('default'))
    },
    preferenceSync:q=>synced.perform(q),
    gatewayReadOnly:({enabled})=>{
      if (deviceReadOnly) return true
      if(typeof enabled!=='boolean' || forcedReadOnly || readOnly===enabled)return readOnly
      if(!win || win.isDestroyed())throw Error('Reopen Gateways to change read-only mode.')
      if(writing || live.size || appGroups.driver.busy)throw Error('Finish pending changes and live activity before changing access.')
      if(enabled){
        mkdirSync(dataRoot,{recursive:true,mode:0o700})
        writeFileSync(lockFile,'1',{mode:0o600})
        readOnly=true
        void viewing?.update()
        accessRevision++
        device?.accessChanged()
        macTasks.close()
        macAccess.pause()
        clawTools?.clear()
        reveal.clear()
        passwords.clear();wallet.clear();mcpAccounts.clear();nous.clear();composio.clear();dashboard.clear()
        providerAuth.clear()
        browser.revoke()
        utilities.closeViewers()
        boardEvents.close();watcher.close()
        shells.lock()
        alerts.clear({category:'approvals'})
        terminal.close()
        screens.close();words.close();void liveVoice.close()
      }else{
        const choice=dialog.showMessageBoxSync(win,{type:'question',message:'Allow changes to this gateway?',
          detail:'This window will be able to send messages, make decisions and change shared settings on '+(id?accounts.name(id):'Local Hermes')+'.',
          buttons:['Cancel','Allow changes'],defaultId:0,cancelId:0,noLink:true})
        if(choice===1){
          if(existsSync(lockFile))unlinkSync(lockFile)
          dashboard.clear()
          readOnly=false
          accessRevision++
          device?.accessChanged()
          macAccess.start()
        }
      }
      if (readOnly === enabled) {
        sourceGeneration = randomUUID()
        sourceBroker.changed(id)
        sessionsChanged()
      }
      for (const window of windows.values()) window.linked.accessChanged(id)
      shellMachinesChanged()
      hermes.invalidateReadCache()
      utilities.send({kind:'utilityAccess',readOnly:readOnly||deviceReadOnly})
      return readOnly
    },
    gatewayRename: ({id:other,name})=>{
      accounts.rename(other,name)
      windows.get(other)?.emit({kind:'gatewayRenamed',name:accounts.name(other)})
      gatewayTabs.accountsChanged()
      return accounts.list(id)
    },
    gatewayList: () => {
      const list = accounts.list(id)
      if (!id && !list.gateways.length) gatewayStage('form-ready')
      return list
    },
    systemChat:q=>setSystemKey(q.enabled),
    shareMenuSettings:()=>{
      if(!mac)throw Error('Share Menu is available on Mac.')
      return shell.openExternal('x-apple.systempreferences:com.apple.ExtensionsPreferences?extensionPointIdentifier=com.apple.share-services')
    },
    closeWindow:()=>{if(win&&!win.isDestroyed())win.close()},
    menuCommands: () => {
      if (!mac || id !== last) return []
      const commands: import('../src/shared/menuSearch').PaletteCommand[] = []
      for (const group of Menu.getApplicationMenu()?.items ?? []) {
        for (const item of group.submenu?.items ?? []) {
          if (!item.visible || !item.enabled) continue
          const action = item.id === 'advanced-settings' ? 'agent' :
            item.id?.startsWith('hq-command:') ? item.id.slice('hq-command:'.length) : undefined
          if (action) commands.push({ action, label: item.label, accelerator: item.accelerator ?? undefined })
        }
      }
      return commands
    },
    desktopMenu:q=>{
      navigation=menuState(q)
      reviewConnection()
      if(mac && win && !win.isDestroyed())win.webContents.setIgnoreMenuShortcuts(!!navigation.recordingShortcut)
      deliverAlert()
      if (combinedTaskDestination || maintenanceWanted) deliverSelection()
      if(id===last)updateMenus()
      if(navigation.ready&&launchAction){
        const pending=launchAction
        launchAction=undefined
        pending()
      }
    },
    liveTool: ({token,tool,active})=>{
      const names={microphone:'dictation',voice:'voice chat',screen:'the computer session',note:'the voice note',browser:'the browser session'}
      if(!/^[0-9a-f-]{36}$/.test(token) || !Object.hasOwn(names,tool)) throw Error('Invalid activity.')
      if(active) live.set(token,names[tool])
      else live.delete(token)
    },
    cloud:async q=>{
      if(!mac)throw Error('Finish or cancel the current sign-in first.')
      const flight=beginAttempt('other','Finish or cancel the current sign-in first.')
      const {attempt}=flight
      try{
        return await cloud.command(id,q,attempt.signal,{
          open:url=>shell.openExternal(url),
          clear:(account,agent)=>cloudDesktop.close(account,agent),
          desktop:(agent,account)=>cloudDesktop.open(agent,account,attempt.signal),
          connect:async(agent,account)=>{
            if(!releaseTools())throw Error('Gateway change cancelled.')
            accounts.prepareSignIn()
            const login=await signInRemote(agent.address!,url=>shell.openExternal(url),attempt.signal)
            cloud.portal.assert(account)
            if(attempt.signal.aborted||!win||win.isDestroyed())throw Error('Sign-in cancelled.')
            const next=accounts.add(login,agent.name)
            gatewayTabs.accountsChanged()
            openDesktop(next,true)
          }
        })
      }finally{flight.finish()}
    },
    botTransfer: async q => {
      if (q.action === 'offer' || q.action === 'start') {
        const refuse = (problem: string) => {
          if (q.action === 'start') throw Error(problem)
          return { offer: { problem, bots: [], taken: [], host: '' }, job: transfer.job }
        }
        if (claw) return refuse('OpenClaw bots cannot be copied to Hermes Cloud.')
        const origin = URL.parse(q.address)?.origin
        const saved = accounts.list().gateways.find(gateway => !gateway.engine && gateway.transport !== 'ssh'
          && URL.parse(accounts.base(gateway.id))?.origin === origin)
        if (!saved) return refuse('Connect this hosted agent to HQ first, then copy bots to it.')
        if (saved.id === id) return refuse('This window already shows this hosted agent. Open the gateway that has the bots, then copy from there.')
        if (sleeping(saved.id)) return refuse('Start this hosted agent first.')
        if (gatewayLocked(saved.id)) return refuse(targetLocked)
        const target = unlessLocked(savedGateway(accounts.session(saved.id).authenticatedFetch), () => gatewayLocked(saved.id))
        if (q.action === 'offer') return { offer: await transferOffer(fromHere, target), job: transfer.job }
        await transfer.start(q.address, target, q.bots)
      } else if (q.action === 'cancel') transfer.cancel()
      else if (q.action === 'undo') await transfer.undo()
      else if (q.action === 'clear') transfer.clear()
      return { job: transfer.job }
    },
    sshInspect:async input=>{
      if(!mac || (pending && pending.kind!=='probe'))throw Error('Finish or cancel the sign-in in progress.')
      accounts.prepareSignIn()
      const flight=beginAttempt('other','Finish or cancel the sign-in in progress.')
      const {attempt}=flight
      try{
        if('existing' in input){
          const login=accounts.sshRecord(input.existing)
          if(!login)throw Error('Select an SSH gateway.')
          return await sshSignIn.inspect(login,attempt.signal,{id:input.existing,login})
        }
        return await sshSignIn.inspect(input,attempt.signal)
      }finally{flight.finish()}
    },
    sshConnect:async input=>{
      if(!mac || (pending && pending.kind!=='probe'))throw Error('Finish or cancel the sign-in in progress.')
      if(!releaseTools())throw Error('Gateway change cancelled.')
      if(typeof input.name!=='string'||/[\x00-\x1f\x7f]/.test(input.name))throw Error('Check the gateway name.')
      const flight=beginAttempt('sshConnect','Finish or cancel the sign-in in progress.')
      const {attempt}=flight
      let link:SSHGateway|undefined
      const cancel=()=>link?.close()
      try{
        const {record,existing}=await sshSignIn.verify(input,attempt.signal)
        link=new SSHGateway(record.ssh)
        attempt.signal.addEventListener('abort',cancel,{once:true})
        await link.start()
        if(attempt.signal.aborted||!win||win.isDestroyed())throw Error('SSH sign-in cancelled.')
        const gateway=accounts.saveSSH(record,input.name,link,existing)
        link=undefined
        gatewayTabs.accountsChanged()
        sshSignIn.clear()
        openDesktop(gateway,true)
      }finally{
        attempt.signal.removeEventListener('abort',cancel)
        link?.close()
        flight.finish()
      }
    },
    gatewayProbe: async({address,access})=>{
      const flight=beginAttempt('probe','Finish or cancel the sign-in in progress.')
      try {return await inspectGateway(address,flight.attempt.signal,access)}
      finally{flight.finish()}
    },
    gatewayAdd: async (input) => {
      const {address,name,access}=input
      const linking = input.stayInPicker === true
      if(!linking && !releaseTools()) throw Error('Gateway change cancelled.')
      if (pending && pending.kind !== 'probe') throw new Error('Finish or cancel the sign-in in progress.')
      if (typeof name !== 'string' || typeof address !== 'string')
        throw new Error('Check the gateway address and name.')
      accounts.prepareSignIn()
      const flight = beginAttempt('other', 'Finish or cancel the sign-in in progress.')
      const { attempt } = flight
      gatewayStage('sign-in-started')
      let popup: ReturnType<typeof accessSignIn>|undefined
      try {
        if(access && input.method!=='password' && win)popup=accessSignIn(win,address,access,attempt)
        const verified = await signInRemote(address, popup?.open??((url) => shell.openExternal(url)), attempt.signal,input)
        if (attempt.signal.aborted || !win || win.isDestroyed()) throw new Error('Sign-in cancelled.')
        const gateway = accounts.add(verified, name, linking ? id : undefined)
        gatewayTabs.accountsChanged()
        gatewayPrefill = undefined
        gatewayStage('sign-in-ok')
        if (mac) app.focus({ steal: true })
        openDesktop(gateway, true, linking)
      } catch (error) {
        if (flight.isCurrent()) gatewayStage('sign-in-failed')
        throw error
      } finally {
        popup?.close()
        flight.finish()
      }
    },
    openClawFind:async()=>{
      if(!mac)throw Error('Finish the connection in progress first.')
      const flight=beginAttempt('probe','Finish the connection in progress first.')
      try{return await discoverOpenClaw(flight.attempt.signal)}
      finally{flight.finish()}
    },
    openClawInspect:async({address})=>{
      const flight=beginAttempt('probe','Finish the connection in progress first.')
      try{return await inspectOpenClawCertificate(address,flight.attempt.signal)}
      finally{flight.finish()}
    },
    openClawAdd: async (input) => {
      const linking = input.stayInPicker === true
      if (linking && input.gateway) throw Error('Reconnect an existing gateway from Gateways.')
      if (!linking && !releaseTools()) throw Error('Gateway change cancelled.')
      const flight = beginAttempt('other', 'Finish or cancel the sign-in in progress.')
      const { attempt } = flight
      try {
        const consent = pairing.confirmed(input)
        if(input.management===true && !consent.already)await approveDevice('management')
        attempt.signal.throwIfAborted()
        const gateway = await pairing.connect(accounts,input,attempt.signal)
        gatewayTabs.accountsChanged()
        if (!attempt.signal.aborted && win && !win.isDestroyed()) openDesktop(gateway, true, linking)
      } catch (error) {
        if (error instanceof OpenClawError && error.code === 'PAIRING_REQUIRED') {
          if (flight.isCurrent() && input.management === true) pairing.confirmed(input).keep()
          return { pairing: error.message, request: error.requestId }
        }
        // Retrying this address after a network failure must reuse the device
        // the user just approved. Cancel and closing the dialog clear its key.
        if (flight.isCurrent() && !(error instanceof OpenClawError &&
            ['CONNECT_FAILED', 'CONNECTION_LOST', 'TIMEOUT', 'RATE_LIMITED'].includes(error.code)))
          pairing.clear()
        throw error
      } finally {
        flight.finish()
      }
    },
    gatewayCancel: () => {
      const prior = pending
      if (prior) gatewayStage('sign-in-cancelled')
      prior?.attempt.abort()
      pending = undefined
      if (prior?.kind === 'sshConnect') return
      cloud.discard(id)
      sshSignIn.clear()
      pairing.clear()
    },
    gatewayBackground: ({enabled})=>background.option(id,enabled),
    gatewayViewing: targets => viewing?.update(targets),
    gatewayPresence: state=>{
      const previous = summary
      summary=safePresence(state?.state === 'online' && Array.isArray(state.bots)
        ? {...state, bots:rosterPhotos.live(id, photoGrant(id), state.bots)} : state, true)
      if (previous.state !== summary.state)
        for (const context of windows.values()) context.emit({ kind: 'combinedTasksChanged', source: id })
      if (previous.state !== summary.state) sourceGeneration = randomUUID()
      sourceBroker.changed(id)
      if (windows.size > 1 && gatewayTabs.sharing(id) &&
          JSON.stringify(previous) !== JSON.stringify(summary)) {
        for (const [other, context] of windows)
          if (other !== id && gatewayTabs.sharing(other)) context.emit({kind:'gatewayRosterChanged'})
      }
      // A linked reader may have lost or gained a live owner. Send no data.
      if (windows.size > 1 && (previous.state !== summary.state || summary.state === 'online')) {
        const roster = new Map(summary.bots.map(b => [b.profile, b]))
        for (const other of windows.values())
          if (previous.state !== summary.state ? other.linked.tracks(id) : other.linked.needsRefresh(id, roster))
            other.emit({ kind: 'linkedBotsChanged' })
      }
      deliverAlert()
      if (summary.state === 'online') discoverTasks()
      markers=Array.isArray(state.markers)?state.markers.slice(0,500).filter(m=>
        typeof m?.profile==='string' && m.profile.length<=512 && Number.isFinite(m.through) &&
        Number.isFinite(m.mutedUntil) && typeof m.unread==='boolean'
      ).map(({profile,through,mutedUntil,unread})=>({profile,through,mutedUntil,unread})):[]
      push?.presence({...safePresence(summary),markers,alerts:state.alerts})
      updateBadge()
      deliverSelection()
    },
    combinedTaskClose: () => combinedTasks.clear(),
    combinedTaskSources: () => combinedTasks.catalog(),
    combinedTaskRead: ({ token }) => combinedTasks.read(token),
    combinedTaskOpen: ({ token, id: task, rev }) => combinedTasks.open(token, task, rev),
    gatewayBrowse: q => {
      const sender = asking
      if (!sender || sender !== win?.webContents || !q || typeof q.view !== 'string' || !q.view || q.view.length > 128 ||
          !['start','refresh','stop','open'].includes(q.action) ||
          Object.keys(q).some(key => !['action','view','row'].includes(key))) throw Error('Choose an available gateway row.')
      const window = sender.id
      if (q.action === 'stop') { sourceBroker.stop(window, q.view); return {} }
      if (q.action === 'start') {
        return {sections: sourceBroker.start(window, q.view, sections => {
          if (!sender.isDestroyed()) sender.send('hq:event', {kind:'gatewayDirectoryChanged', view:q.view, sections})
        })}
      }
      if (q.action === 'refresh') return {sections: sourceBroker.refresh(window, q.view)}
      if (typeof q.row !== 'string') throw Error('Choose an available gateway row.')
      const target = sourceBroker.resolve(window, q.view, q.row, 'open')
      if (target.id === id && target.profile) return {local:{profile:target.profile, sid:target.sid}}
      // Preserve the existing owner-window navigation. Only an offered row can
      // choose its target; directory reads themselves never call openDesktop.
      ops.gatewayUse(target)
      return {}
    },
    gatewayDirectory: async ({refresh})=>(await gatewayDirectory(refresh===true))
      .map(section => ({...section, ...safePresence(section, true)})),
    linkedBots: async q => {
      const target = q.edit ?? q.info
      if (!target) return linked.list(q)
      // Only the two source-owned destinations are available. Recheck membership
      // on delivery too, since a cold window can finish launching after unlink.
      const { id: source, profile } = target
      const result = await linked.list({})
      const valid = () => windows.get(id)?.linked === linked && linked.includes(target)
      if (!valid()) throw Error('This link changed. Reopen the Bot from the list.')
      if (source) accounts.name(source)
      if (!releaseTools()) throw Error('Gateway change cancelled.')
      openDesktop(source)
      windows.get(source)?.action(q.edit ? 'editLinkedBot' : 'infoLinkedBot', profile, valid)
      return result
    },
    linkedSidebar: q => linked.sidebar(q),
    linkedChat: q => linked.request(q),
    gatewaySessions: q => {
      if (!mac || !asking || asking !== win?.webContents || !gatewayTabs.sharing(id))
        throw Error('Open Sessions with All Gateways Together enabled.')
      const writable = !readOnly && !deviceReadOnly
      if (q.action === 'close') { gatewaySessions.clear(); return }
      if (q.action === 'list')
        return gatewaySessions.list(gatewayTabs.request(id,{}).gateways.map(g=>g.id),q.pages,writable)
      const {target,edit} = gatewaySessions.take(q,writable)
      if (!edit) { ops.gatewayUse(target); return }
      const owner = windows.get(target.id)
      if (!owner || owner.readOnly()) throw Error(readOnlyMessage)
      if (target.id !== id && !releaseTools()) throw Error('Gateway change cancelled.')
      owner.show()
      owner.emit({kind:'gatewaySessionEdit',edit})
    },
    gatewayTabs: request => {
      if (!mac) throw Error('Shared window tabs are available on Mac.')
      const snapshot = gatewayTabs.request(id, request)
      if (!snapshot.enabled) for (const context of windows.values()) context.clearSessions()
      return snapshot
    },
    gatewayUse: ({ id: next, profile, sid, page, historyIndex, activationId }) => {
      if (page !== undefined || historyIndex !== undefined || activationId !== undefined) {
        if (!mac || !profile) throw Error('Choose an available gateway tab.')
        gatewayTabs.checkSelection(id, next, {profile,sid,page,historyIndex,activationId})
      }
      if(next!==id && !releaseTools()) throw Error('Gateway change cancelled.')
      if(profile!==undefined && (typeof profile!=='string'|| !profile || profile.length>512 ||
          (sid!==undefined && (typeof sid!=='string' || sid.length>512))))throw Error('Select an available conversation.')
      accounts.select(next)
      openDesktop(next)
      // macOS can defer focus until the screen unlocks. An explicit selection
      // still belongs to the target gateway's navigation history immediately.
      if (mac && profile) gatewayTabs.focus(next)
      if(profile) windows.get(next)?.select({profile,sid,page,historyIndex,activationId})
    },
    gatewayVersions: q => gatewayVersions.list(q.refresh === true),
    // The review and the update both run in the chosen gateway's own window.
    gatewayMaintenance: ({ id: next }) => {
      if (!accounts.list().gateways.some(gateway => gateway.id === next && !gateway.engine)) throw Error('Choose a saved Hermes gateway.')
      if (next !== id && !releaseTools()) throw Error('Gateway change cancelled.')
      accounts.select(next)
      openDesktop(next)
      windows.get(next)?.openMaintenance()
    },
    gatewayRemove: async ({ id: other }) => {
      if (!other || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(other) || windows.has(other)) throw new Error('Close that gateway’s window before removing it.')
      rosterPhotos.forget(other)
      const identity=JSON.stringify([other,accounts.base(other),accounts.identity(other)])
      const removed=join(root,'gateways',other)
      const removedPhone = phoneFile(removed, identity, safeStorage)
      assertPhoneIdle(removedPhone)
      const revoked=!mac || await forgetMacAccess(macFile(removed,identity,safeStorage),
        (path,init)=>accounts.session(other).authenticatedFetch(path,init))
      const pushRemoved=!macPush || await macPush.forget(other,async ({path,method,timeout})=>{
        if(identity!==identityFor(other)||windows.has(other)||method!=='DELETE')throw Error('The gateway changed.')
        return responseJSON(await accounts.session(other).authenticatedFetch(path,{
          method,redirect:'error',credentials:'omit',signal:AbortSignal.timeout(timeout??10000),
        }))
      })
      if (windows.has(other) || identity!==JSON.stringify([other,accounts.base(other),accounts.identity(other)]))
        throw Error('The gateway changed. Close its window and try again.')
      assertPhoneIdle(removedPhone)
      accounts.remove(other)
      userDevices().forgetGateway(other)
      for (const context of windows.values()) context.emit({ kind: 'combinedTasksChanged', source: other })
      for (const window of windows.values()) window.linked.invalidate(other)
      removedPhone.clear()
      notificationRoutes?.forget(other)
      shares.forget(other)
      gatewayTabs.accountsChanged()
      background.forget(other)
      forgetReader(other)
      if (!revoked) emit({ kind:'noticeError', detail:'Sharing stopped on this Mac. The gateway could not confirm removal.' })
      if (!pushRemoved) emit({kind:'noticeError',detail:'The gateway could not confirm removal of this Mac. Generic push alerts may continue.'})
      const {rm}=await import('node:fs/promises')
      await rm(removed,{force:true,recursive:true})
      return accounts.list(id)
    },
    ...extensions,
    pluginAction:async q=>{
      try{return await extensions.pluginAction(q)}
      finally{if(q.change)pluginsChanged(q.profile)}
    },
    connectorHealth:connectorHealth(serviceRpc,localOwnerRoot,healthFile(dataRoot,safeStorage)),
    dashboardPages:dashboardManager(service,localOwnerRoot,dashboard.open),
    gbrain:gbrainService(service, profile => claw ? undefined : localOwnerRoot(profile),
      profile => hermes.client(profile).request('plugins.list', {}), () => readOnly || deviceReadOnly),
    marketplace:marketCatalog(),
    managePlugin:async q=>{
      try{return await managePlugin(q)}
      finally{if(q.action==='confirm')pluginsChanged(q.profile)}
    },
    checkins:checkins(service,()=>Array.from(hermes.profiles.rows.keys())),
    deck:q=>{
      if(q.action==='sync')hermes.client(q.profile)
      return suggestions.apply(q)
    },
    reviewAppUpdate: () => updates?.review(),
    guideBookmark: (topic) => {
      if (!validGuideTopic(topic) || topic === guideBookmark) return
      writeFileSync(guideFile, topic, { mode: 0o600 })
      guideBookmark = topic
      for (const window of windows.values()) window.emit({ kind: 'guideBookmark', topic })
    },
    host: () => {
      let digest: string | undefined
      let gatewayName: string | undefined
      let account: { user: string; provider: string } | undefined
      if (id) {
        try { digest = favoriteAccountDigest(accounts, id) } catch {}
        try { gatewayName = accounts.name(id) } catch { gatewayName = 'Remote gateway' }
        try { account = accounts.identity(id) } catch {}
      }
      return {
        guideBookmark,
        appUpdate: updates?.phase,
        readOnly:readOnly || deviceReadOnly,forcedReadOnly,deviceReadOnly,
        attachmentLimitMB: attachmentLimit.read(),
        hardware: !existsSync(hardwarePath),
        startupHardware,
        name: process.env.HQ_BOT_NAME || userInfo().username,
        machine: hostname().replace(/\.local$/, ''),
        system: process.getSystemVersion(),
        version: app.getVersion(),
        platform: process.platform,
        quitReminders:!id&&!!quitReminders,
        macPush:!!push,
        protectedPrompt:!!macNative,
        nativeWorkspace: hasWorkspace(),
        gatewayId: favoriteGatewayId,
        favoriteAccountDigest: digest,
        pluginAccountScope: alertScope(id),
        gatewayName,
        canSwitchGateways: accounts.canSwitchGateways,
        remoteTasks: taskAccess,
        account,
        engine:claw ? 'openclaw' : undefined,
        clawCatalogs: claw?.catalogs,
        gatewayPrefill: id ? undefined : takeGatewayPrefill(),
        zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      }
    },
    favoriteStatus: async ({profile}) => {
      const owner = localOwnerRoot(profile)
      if (!owner || claw) throw Error('Choose a Hermes Bot on this gateway.')
      const report = await favoriteStatus(profile, hermes.profiles.rows.get(profile)?.path, id ? service : undefined)
      if (localOwnerRoot(profile) !== owner) throw Error('The selected Bot changed. Refresh Favorites.')
      return report
    },
    gatewayInfo: async ({ profile }) => {
      const home = hermes.profiles.rows.get(profile)?.path
      if (!home) throw new Error('Profile unavailable.')
      const contents = await readFile(join(home, 'gateway_state.json'), 'utf8').catch(() => null)
      if (!contents) return { platforms: [] }
      const state = record(JSON.parse(contents))
      return {
        version: string(state.code_version),
        status: string(state.gateway_state),
        platforms: Object.entries(record(state.platforms)).map(([label, entry]) => ({
          label,
          state: string(record(entry).state),
        })),
      }
    },
    terminalOpen: (q) => terminal.start(q),
    terminalClose: ({ id }) => terminal.close(id),
    hermesHelp: (q) => terminal.help(q),
    providerKey: (q) => hermes.providerKey(q),
    sessionControl: (q) => hermes.sessionControl(q),
    chatReport: (q) => hermes.chatReport(q),
    chatCommand: (q) => {
      if (claw || !q.sid || !hermes.hasChat(q.profile,q.sid)) throw Error('Open this conversation first.')
      return hermes.commands.run(q)
    },
    promptHistory: ({profile,add,clear}) => {
      if (clear) promptHistory.clear()
      return !profile ? [] : add ? promptHistory.add(profile,add) : promptHistory.list(profile)
    },
    chatApproval: (q) => {
      if (claw || !q.sid || !hermes.hasChat(q.profile,q.sid)) throw Error('Open this conversation first.')
      return hermes.chatApproval(q)
    },
    commandHistory: ({profile,sid}) => !claw && sid && hermes.hasChat(profile,sid)
      ? hermes.commandHistory.list(profile,sid) : [],
    toolOutput:q=>hermes.outputs.read(q),
    screenShots:q=>hermes.shots!.command(q),
    screenCheck: async ({profile}) => {
      const status = await hermes.client(profile).request<import('../vendor/hermes/gateway-contract.generated').DisplayStatus>(
        'display.status', {profile}, 8000).catch(() => undefined)
      return checkScreenSetup(service,profile,status)
    },
    screenSetup:async()=>{
      const {sha256,data}=await screenSetupArchive(app.isPackaged ? process.resourcesPath : join(app.getAppPath(),'assets'))
      return {sha256,file:await files.stage('hermes-hq-screen-setup.zip',data)}
    },
    modelContext:async({profile})=>{
      const info=await service({profile,path:'/api/model/info',timeout:12000})
      const tokens=(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0?v:undefined
      return {automatic:tokens(info.auto_context_length),configured:tokens(info.config_context_length),
        model:typeof info.model==='string'?info.model:undefined,provider:typeof info.provider==='string'?info.provider:undefined}
    },
    modelControls:q=>chat.modelControls(q),
    modelChange:q=>chat.modelChange(q),
    moveProjectChat: q=>hermes.moveProjectChat(q),
    sessionChange: (q) => chat.sessionChange(q),
    watchBoard:({board,cards})=>cards ? boardEvents.watchCards(cards) : boardEvents.watch(board),
    mcpPolicies:mcpPolicies(service,serviceRpc,localOwnerRoot),
    jobExtras:jobExtras(service,localOwnerRoot),
    safetyRules:safetyRules(service,localOwnerRoot),
    userDevice: q => {
      if (!device) return { offered: false }
      if (!hermes.profiles.rows.has(q.profile)) throw Error('Choose a Bot.')
      if (q.action === 'set') device.setMode(q.profile, q.on === true)
      const mode = device.mode(q.profile)
      return { offered: hermes.deviceBridge || mode !== 'unset', mode, gateway: accounts.name(id) }
    },
    agentMachines:agentMachines(service,()=>localOwnerRoot('default')),
    composio:q=>composio.run(q),
    nous:q=>nous.run(q),
    mcpAccounts:q=>mcpAccounts.run(q),
    linkWallet:q=>wallet.run(q),
    vault:vaultManager(serviceRpc,localOwnerRoot,vaultChanged),
    onePassword:q=>passwords.run(q),
    providerSignIn: async (q) => {
      const result = await providerAuth.run(q)
      if (
        q.action === 'sign_out' ||
        q.action === 'disconnect' ||
        ((q.action === 'poll' || q.action === 'submit') && result.message === 'Signed in. Account list refreshed.')
      ) {
        hermes.readCache.invalidateDomain('misc')
        emit({ kind: 'usageChanged', profile: q.profile, accounts: true })
      }
      return result
    },
    providerRotation: async (q) => {
      const result = await providerRotation(service, q)
      if (q.edit) {
        hermes.readCache.invalidateDomain('misc')
        emit({ kind: 'usageChanged', profile: q.profile, accounts: true })
      }
      return result
    },
    providerPool: async (q) => {
      const result = await providerPool(service, q)
      if (q.edit) {
        hermes.readCache.invalidateDomain('misc')
        emit({ kind: 'usageChanged', profile: q.profile, accounts: true })
      }
      return result
    },
    browserCloud:({edit})=>browserCloud(service,edit,base=>watcher.checkViewers(base)),
    browserPolicy:browserPolicy(service,localOwnerRoot,profile=>watcher.changing(profile)),
    watchConfig:({profile,change,sources,review})=>{
      hermes.client(profile)
      return watcher.config(profile,change,sources,review)
    },
    shells:q=>shells.command(q),
    watchBrowser:q=>{
      if(q.action==='start')hermes.client(q.profile)
      return watcher.command(q)
    },
    browserSnapshot:q=>browser.snapshot(q),
    browserLogin:q=>browser.login(q,profile=>hermes.client(profile)),
    browser: (q) => {
      if (claw && q.action === 'share' && q.enabled) throw Error('Sharing a browser page requires a Hermes gateway.')
      return browser.command(q)
    },
    browserHistory:q=>{
      if(q.action==='restore'){
        const identity=pages.identity(q.profile)
        browser.register(q.scope,{profile:q.profile,sid:q.sid},dataRoot,identity,q.signIns)
      }
      return pages.perform(q)
    },
    linkPreview: ({url})=>!app.isPackaged&&process.env.HQ_BOT_TEST_HOME ? {} : linkPreviews.lookup(url),
    screenOpen: ({ profile, id }) => screens.open(hermes.client(profile), profile, id),
    screenControl: ({ id, take, force }) => screens.control(id, take, force),
    screenClose: ({ id }) => screens.close(id),
    cancelSetup:({id:request})=>{
      if(!request||request!==setupId)return
      setupId=undefined
      chat.close()
      releaseGateway(id)
    },
    roster: async (q) => {
      if (q.restart || q.start) {utilities.closeViewers();macTasks.close();macAccess.pause();screens.close();words.close();void liveVoice.close();boardEvents.close();watcher.close();shells.lock();appGroups.close()}
      setupId=q.setupId
      const result = await chat.roster(q).finally(()=>{if(setupId===q.setupId)setupId=undefined})
      if (claw) {
        const viewOnly = result.some(bot => bot.gatewayReadOnly)
        if (viewOnly !== deviceReadOnly) {
          if (viewOnly) clawTools?.clear()
          deviceReadOnly = viewOnly
          for (const window of windows.values()) window.linked.accessChanged(id)
          utilities.send({kind:'utilityAccess',readOnly:readOnly||deviceReadOnly})
        }
      }
      else if(!readOnly){
        macAccess.start()
        void composio.reconcile().catch(()=>{})
        void transfer.sweep()
      }
      if (!claw) phone.resume()
      if (id) gatewayStage('roster-ready')
      shortcutProfiles = result.filter(bot => !bot.members).map(bot => bot.id)
      if (!profiles) return result
      const agents = profiles.apply(result)
      visibleAgents.clear()
      for (const agent of agents) if (!agent.hidden && !agent.members) visibleAgents.add(agent.id)
      return agents
    },
    preview: (q) => claw ? claw.preview(q) : hermes.preview(q.profile),
    open: async (q) => {
      const result = await chat.open(q)
      if (result.subscriptionOnly) return result
      if (q.showCards && !claw && !result.readonly && !result.archived && writableEndpointOwner(q.profile)) {
        void cards.announce(q.profile).catch(() => {})
        void suggestions.announce(q.profile).catch(() => {})
      }
      if(result.sid && !result.reuseHistory)result.rows=answers.rows(q.profile,result.sid,result.rows,!!result.next)
      if (id) gatewayStage('chat-ready')
      return result
    },
    replyAudience: q=>claw ? true : hermes.replyAudience(q),
    verifySession: q => claw ? false : hermes.verifySession(q),
    history: async (q) => {
      const page=claw ? await claw.history(q) : await hermes.history(q)
      if(page.rows.length){
        const end=page.rows[page.rows.length-1].time
        page.rows=answers.rows(q.profile,q.sid,page.rows,!!page.next).filter(r=>!r.id.startsWith('request:') || r.time<=end)
      }
      return page
    },
    searchMessages: (q) => {
      if(claw)throw Error('This gateway includes message results in its chat list.')
      return searchMessages(service,listSessions,q)
    },
    sessions: (q) => {
      // OpenClaw's stored listing already includes active chats.
      if (q.scope === 'history') return claw ? claw.sessions({ ...q, scope: 'stored' }) : botHistory(listSessions, q)
      return claw ? claw.sessions(q) : listSessions(q)
    },
    branch: (q) => hermes.branch(q),
    withdrawQueued:q=>withdrawQueued(hermes,q),
    withdrawSend:q=>withdrawSend(hermes,q),
    steerQueued:q=>steerQueued(hermes,q),
    steerReceipt:q=>steerReceipt(hermes,q),
    rename: async q => { const result = await chat.rename(q); sessionsChanged(); return result },
    reactionSetting:async({profile,sid,on})=>{
      if(typeof on!=='boolean'||!hermes.hasChat(profile,sid))throw Error('Open a chat before changing reactions.')
      await hermes.client(profile).request('config.set',{key:'display.message_reactions',value:String(on),session_id:sid})
    },
    groupControl:q=>appGroups.isApp(q.id)?appGroups.control(q):groupControls.perform(q),
    appGroup:q=>appGroups.perform(q),
    channelSetup:channelSetup(service),
    skillInfo:q=>serviceSettings.skillInfo(service,q),
    lockSkill:q=>serviceSettings.lockSkill(service,q),
    serverFilters:q=>serviceSettings.serverFilters(service,q),
    saveFilters:q=>serviceSettings.saveFilters(service,q),
    toolsetUsage:q=>serviceSettings.toolsetUsage(service,q),
    toolOptions:q=>serviceSettings.toolOptions(service,q),
    toolModels:q=>serviceSettings.toolModels(service,q),
    changeTool:q=>serviceSettings.changeTool(service,q),
    installTool:q=>serviceSettings.installTool(service,q),
    toolJob:q=>serviceSettings.toolJob(service,q),
    computerUse:q=>serviceSettings.computerUse(service,q),
    grantComputerUse:q=>serviceSettings.grantComputerUse(service,q),
    videoReady:q=>serviceSettings.videoReady(service,q),
    endpoints:q=>serviceSettings.endpoints(service,q,endpointOwner),
    editEndpoint:q=>serviceSettings.editEndpoint(service,q,writableEndpointOwner),
    changeEndpoint:q=>serviceSettings.changeEndpoint(service,q,writableEndpointOwner),
    skillContent:async({profile,name})=>{
      if(typeof name!=='string'||!name||name.length>256||/[\/\\\x00-\x1F]/.test(name)||name==='.'||name==='..')throw Error('Choose an installed skill.')
      const info=await service({profile,path:'/api/skills/content',query:{name}})
      if(typeof info.content!=='string')throw Error('Skill details are unavailable.')
      return info.content
    },
    settingsIndex: async ({ profile }) => {
      if (claw) throw Error('Choose a Hermes gateway.')
      if (id) return schemaIndex(await service({profile, path: '/api/config/schema', includeDefaultProfile: true}))
      const {fields} = await localAgent.agentConfig({profile})
      return fields.map(({key, description}) => ({key, description}))
    },
    skillReview:skillReview(service),
    learningGraph:async({profile})=>learningGraph(await service({profile,path:'/api/learning/graph'})),
    learningRecord:async({profile,id})=>{
      if(!id||typeof id!=='string'||id.length>2048)throw Error('Choose a record in Star Map.')
      const result=await service({profile,path:'/api/learning/node',query:{id}})
      if(result.id&&result.id!==id||typeof result.content!=='string')throw Error('Refresh Star Map to review this record.')
      return result.content
    },
    clawLive:q=>{
      if(!clawTools)throw Error('Choose an OpenClaw gateway.')
      return clawTools.stream(q)
    },
    clawUpdates: ({ profile }) => {
      if (!clawTools) throw Error('Choose an OpenClaw gateway.')
      return clawTools.updateNotices(profile)
    },
    clawTool:q=>{
      if(!clawTools)throw Error('Choose an OpenClaw gateway.')
      return clawTools.run(q)
    },
    clawCommands:q=>{
      if(!claw)throw Error('Choose an OpenClaw gateway.')
      return claw.commands(q)
    },
    clawSide:q=>{
      if(!claw)throw Error('Choose an OpenClaw gateway.')
      return claw.side(q)
    },
    clawTheme:q=>{
      if(!claw?.catalogs?.themes)throw Error('Gateway theme sync is unavailable.')
      return gatewayTheme(new ClawPage(q.profile,claw.tools(q.profile),clawWindow!,()=>!readOnly&&!deviceReadOnly),q.save)
    },
    clawRead:q=>{
      if(!claw)throw Error('Choose an OpenClaw gateway.')
      return claw.readSection(q)
    },
    clawAnalytics: q => {
      if (!claw) throw Error('Choose an OpenClaw gateway.')
      return claw.analytics.read(claw.tools(q.profile), q)
    },
    clawUsageDetail: q => {
      if (!claw) throw Error('Choose an OpenClaw gateway.')
      return claw.analytics.detail(claw.tools(q.profile), q)
    },
    clawUsage: q => {
      if (!claw) throw Error('Choose an OpenClaw gateway.')
      return claw.usageLimits(q)
    },
    shareDebugReport:q=>shareDebugReport(service,q),
    maintenanceCheck:q=>maintenance.checkUpdate(service,q.force===true,q.summary===true),
    maintenanceReceipt:()=>maintenance.lastUpdate(service),
    maintenanceStatus:q=>maintenance.operationStatus(service,q),
    maintenanceRun:q=>maintenance.runMaintenance(service,q),
    maintenanceChange:q=>maintenance.changeUpdate(service,q),
    billing:q=>billing(hermes,q.profile),
    gatewayUsage:q=>{
      const roster=[...hermes.profiles.rows.keys()].map(profile=>[profile,localOwnerRoot(profile)] as const)
      return maintenance.usage(service,q.days,roster.map(([profile])=>profile),
        ()=>roster.length===hermes.profiles.rows.size && roster.every(([profile,owner])=>!!owner&&owner===localOwnerRoot(profile)))
    },
    mergedChats:q=>mergedChats(service,q),
    projectReview:q=>reviewProject(service,q),
    projectReviewChange:async q=>{
      if(q.kind!=='mark'){
        const projects=await hermes.client(q.profile).request<{projects:import('../vendor/hermes/gateway-contract.generated').ProjectInfo[]}>('projects.list',{})
        if(!projects.projects.some(p=>!p.archived&&p.primary_path?.replace(/\/+$/,'')===q.project))
          throw Error('This project folder changed. Review the project before continuing.')
      }
      await updateProjectReview(service,q)
    },
    readMark:q=>{
      hermes.client(q.profile)
      const scope=syncScope(q.profile,!!q.intent)
      return gatewayReadMark(service,q,()=>hermes.mainSession(q.profile),
        ()=>!!scope&&scope===syncScope(q.profile,!!q.intent))
    },
    sessionAction: async q => { const result = await chat.sessionAction(q); sessionsChanged(); return result },
    cancelUpload: (q) => uploads.cancel(q),
    sendGroup: (q) => {
      if (approvalRequest(q.text)) throw Error(accessMessage)
      return recovery.track(q, () => uploads.prepare(q, upload => {
        const client = hermes.client('default')
        if (!appGroups.isApp(q.sid)) return files.sendGroup(client, q, upload)
        const current = () => !upload?.signal.aborted && appGroups.isApp(q.sid) && hermes.peekClient('default') === client
        return appGroups.driver.send(q, () => files.roomMemo(client, q, service,
          gatewayUpload(hermes, remoteRequest), current, upload), upload)
      }), warnRecovery)
    },
    getGroupFile: (q) => files.getGroupFile(hermes.client('default'), q),
    send: (q) => recovery.track(q, assigned => uploads.prepare(q, upload => chat.send(q, assigned, upload)), warnRecovery),
    orderCheckout:async q=>{
      if(claw||!canWriteAccount())throw Error('Reopen the original order.')
      await cards.verify(q.profile, 'order')
      const url=await orderCheckout(hermes,q)
      if(!canWriteAccount())throw Error('Reopen the original order.')
      await shell.openExternal(url)
    },
    cardAccess: q => cards.report(q.profile, q.repair === true),
    answerCard: cardAnswers(hermes, recovery, warnRecovery, suggestions, canWriteAccount, cards),
    dismissQuestionCard: q => {
      if (!chat.hasChat(q.profile, q.sid)) throw Error('Reopen the original conversation first.')
      answers.dismissCard(q)
    },
    recoveryList: () => recovery.list(),
    recoveryRemove: ({ id, profile }) => recovery.dismiss(id, profile),
    recoveryDraft:({profile,id})=>recovery.draft(profile,id),
    recoveryReview:q=>claw ? claw.review(recovery,q) : delivery.review(q.profile,q.sid),
    recoveryCheck:q=>claw ? claw.check(recovery,q) : delivery.check(q.profile,q.id),
    connectionCard: (q) => hermes.connectionCard(q),
    answer: async(q) => {
      if (q.dismiss && q.type !== 'clarify') throw Error('Only a question can be dismissed.')
      if (q.managerTicket) {
        if (claw || !canWriteAccount()) throw Error('Reopen the original request.')
        const value = passwords.consume(q.managerTicket,q.profile,hermes.managerPrompt(q))
        q = {...q,managerTicket:undefined,value}
      } else if (q.type==='secret' && /\x1dhermes-hq:|\\u001dhermes-hq:/i.test(q.value)) {
        throw Error('Use the reviewed password manager action.')
      }
      if (q.nativeInput) {
        if (q.nativeInput!==true || claw || !canWriteAccount()) throw Error('Reopen the original request.')
        const value = await readProtected(hermes,id,q,false)
        if (value===undefined) return {cancelled:true}
        if (!canWriteAccount()) throw Error('Reopen the original request.')
        q={...q,nativeInput:undefined,value}
      }
      if(!claw && q.profile.startsWith('room:'))return appGroups.answer(q)
      const result=await answers.answer(q)
      if(!result.remaining?.length)alerts.clear({profile:q.profile,sid:q.sid,eventId:'request:'+q.id+':'+q.generation})
      return result
    },
    saveRule:q=>hermes.saveRule(q),
    instructions:q=>instructions.perform(q),
    photo:async q=>{
      try{return await hermes.profiles.photo(q)}
      finally{hermes.invalidateProfiles(q.profile)}
    },
    changeBotHandle:async q=>{
      const {profile,next}=q
      if(live.size||writing>1||appGroups.driver.busy)
        throw Error('Finish pending changes and live activity before changing a handle.')
      phone.assertIdle(profile)
      if(!hermes.profiles.rows.has(profile))throw Error('Refresh Bots before changing this handle.')
      if(recovery.list().some(r=>r.profile===profile)||continuity.index().some(r=>r.profile===profile)||
         instructions.perform({action:'read',profile}))
        throw Error('Resolve unconfirmed messages, draft attachments and unsaved instructions for this Bot first.')
      changingHandle=true
      try{
        mkdirSync(join(dataRoot,'profiles'),{recursive:true,mode:0o700})
        const bot=await hermes.profiles.changeHandle(q,async request=>{
          await appGroups.assertMemberIdle(profile,true)
          return service(request)
        })
        alerts.clear({profile,includeReminders:true})
        hermes.forgetProfile(profile,next)
        if (device) userDevices().forgetBot(id,profile,next)
        library.forget(profile)
        // Neither a later reuse of the old handle nor an earlier use of the
        // new one should unlock website sessions, attachments or cached tools.
        let cleanupFailed=false
        for(const handle of [profile,next]){
          const revision=randomUUID()
          utilities.closeViewers(handle)
          shortcuts.invalidateProfile(shortcutWindow, handle)
          generations.set(handle,revision)
          try{writeFileSync(generationFile(handle),revision,{mode:0o600})}
          catch{cleanupFailed=true}
        }
        try{continuity.forget(profile)}catch{cleanupFailed=true}
        references.forget(profile)
        try{hermes.commandHistory.forget(profile)}catch{cleanupFailed=true}
        try{promptHistory.forget(profile)}catch{cleanupFailed=true}
        return {bot,cleanupFailed}
      }finally{changingHandle=false}
    },
    deleteBot:async q=>{
      const {profile}=q
      if(live.size||writing>1||appGroups.driver.busy)throw Error('Finish live activity and pending changes before deleting a Bot.')
      phone.assertIdle(profile)
      changingHandle=true
      try{
        const exists=await hermes.profiles.canRemove(q)
        const identity=pages.identity(profile)
        const fresh=randomUUID()
        mkdirSync(join(dataRoot,'profiles'),{recursive:true,mode:0o700})
        const marker=generationFile(profile)
        if(exists){
          await appGroups.assertMemberIdle(profile,false)
          try{
            const result=await service({profile,path:'/api/profiles/'+encodeURIComponent(profile),method:'DELETE',purpose:'native-profile-registry',timeout:60000})
            if(result.ok===false||result.success===false)throw Error('The gateway did not remove this Bot.')
          }catch(e){
            if(!(e instanceof GatewayHttpError&&e.status===404))throw e
            if(await hermes.profiles.canRemove(q))throw Error('This gateway does not support deleting Bots.')
          }
        }
        utilities.closeViewers(profile)
        shortcuts.invalidateProfile(shortcutWindow, profile)
        generations.set(profile,fresh)
        alerts.clear({profile})
        hermes.forgetProfile(profile)
        if (device) userDevices().forgetBot(id,profile)
        let cleanupFailed=false
        for(const work of [
          ()=>writeFileSync(marker,fresh,{mode:0o600}),
          ()=>library.forget(profile),()=>instructions.forget(profile),()=>recovery.forget(profile),()=>continuity.forget(profile),()=>references.forget(profile),()=>hermes.commandHistory.forget(profile),()=>promptHistory.forget(profile),()=>pages.forget(identity),
          ()=>browser.forget(profile,dataRoot,identity),
        ])try{await work()}catch{cleanupFailed=true}
        return {removed:true,cleanupFailed}
      }finally{changingHandle=false}
    },
    create: q => hermes.createBot(q),
    edit: async (q) => {
      try{
        if(!profiles)return await hermes.profiles.edit(q)
        const agent = await profiles.save(q.profile,q.changes,()=>claw!.updateIdentity(
          q.profile,q.changes,()=>!readOnly&&!deviceReadOnly,()=>approveDevice('gatewayEdit')))
        if (agent.hidden || agent.members) visibleAgents.delete(agent.id)
        else visibleAgents.add(agent.id)
        return agent
      }
      finally{hermes.invalidateProfiles(q.profile)}
    },
    configure: async (q) => {
      try{return await hermes.profiles.configure(q)}
      finally{hermes.invalidateProfiles(q.profile)}
    },
    folderOpen: async ({ profile, sid, projectId, startAt, favorite }) => {
      if (favorite) {
        if (claw || sid || projectId) throw Error('Choose a Favorites folder on a Hermes gateway.')
        return favoriteFolders.request(profile, startAt, favorite)
      }
      const hint=folderHint(startAt)
      if(startAt&&!hint)throw Error('Choose an available folder.')
      if (!hermes.profiles.rows.has(profile)) throw new Error('Choose an available profile.')
      if(remoteFolders){
        if(sid&&!hermes.hasChat(profile,sid))throw Error('Open this Bot’s chat first.')
        const path=projectId?(await hermes.project(profile,projectId)).primary_path:sid?hermes.chatDirectory(profile,sid):undefined
        if(projectId&&!path)throw Error('This project has no working folder.')
        if(!projectId&&hint&&hint!==path){
          if(!await approveRemoteFolder(profile,hint))return
          if(!hermes.profiles.rows.has(profile)||(sid&&!hermes.hasChat(profile,sid)))
            throw Error('Open this Bot’s chat first.')
          return remoteFolders.open(profile,sid,hint)
        }
        return remoteFolders.open(profile,sid,path||undefined)
      }
      const result = await dialog.showOpenDialog(win!, {
        title: 'Choose a folder to browse',
        buttonLabel: 'Browse',
        properties: ['openDirectory'],
        defaultPath: projectId ? (await hermes.project(profile,projectId)).primary_path??undefined :
            hint.startsWith('/')?hint:sid ? hermes.chatDirectory(profile, sid) : undefined,
      })
      if (result.canceled || !result.filePaths[0]) return
      return folders.open(profile, result.filePaths[0])
    },
    referenceList: q=>references.list(q),
    referencePick: q=>references.pick(q),
    referenceReview: q=>references.review(q),
    folderClose: ({ grant }) => (remoteFolders??folders).clear(grant),
    folderPreview: async (q) => {
      if(remoteFolders)return remoteFolders.preview(q)
      const path = await folders.file(q)
      const preview = await files.inspectTile(path,true,folders.root(q))
      if (path !== (await folders.file(q))) throw new Error('Choose the file again.')
      return { ...preview, path }
    },
    folderReveal: async (q) => shell.showItemInFolder(await folders.file(q)),
    folderRead: (q) => (remoteFolders??folders).list(q),
    folderChanges: (q) => (remoteFolders??folders).changes(q),
    folderDiff: (q) => (remoteFolders??folders).diff(q),
    defaultFolder: async ({action,path,profile='default'})=>{
      if(claw)throw Error('Choose a Hermes gateway.')
      const file=folderSetting(profile)
      if(action==='read')return readDefaultFolder(profile)
      if(action==='clear'){
        await rm(file,{force:true})
        return ''
      }
      if(action!=='choose')throw Error('Choose a folder.')
      let folder=''
      const hint=folderHint(path)
      if(remoteFiles){
        if(!hint)throw Error('Enter a full gateway folder path.')
        folder=hint
      }else{
        const chosen=await dialog.showOpenDialog(win!,{properties:['openDirectory'],defaultPath:hint.startsWith('/')?hint:undefined})
        if(chosen.canceled||!chosen.filePaths[0])return
        folder=await realpath(chosen.filePaths[0])
      }
      const checked=await checkDefaultFolder(profile,folder)
      if(!checked||!folderHint(checked)||file!==folderSetting(profile))throw Error('This folder changed. Choose it again.')
      await writeFile(file,JSON.stringify(checked),{mode:0o600})
      return checked
    },
    pick: async ({ folder, showHidden }) => {
      const result = await dialog.showOpenDialog(win!, {
        properties: folder && showHidden
          ? ['openDirectory', 'multiSelections', 'showHiddenFiles']
          : [folder ? 'openDirectory' : 'openFile', 'multiSelections'],
      })
      return Promise.all(result.filePaths.map((f) => files.pick(f)))
    },
    stage: ({ name, data }) => files.stage(name, data),
    inspect: ({ path }) => files.inspect(path),
    mediaThumb:q=>files.videoThumbnail(q),
    mediaClose:q=>media.release(q.ticket),
    webVideoOpen:q=>webVideos.open(q.url),
    webVideoSave:q=>webVideos.save(q.url,async name=>{
      const owner=askingWindow()
      if(!owner||owner.isDestroyed())return
      const {filePath}=await dialog.showSaveDialog(owner,{defaultPath:join(app.getPath('downloads'),safeName(name)),
        properties:['showOverwriteConfirmation','createDirectory']})
      return filePath
    }),
    memoAudio:q=>media.memoAudio(q.ticket),
    mediaWindow:q=>media.detach(q),
    fileExport:({token,share})=>exportFile(opened.name(token),()=>opened.bytes(token),share,false,path=>opened.saveCopy(token,path)),
    fileRelease:({token})=>opened.close(token),
    linkedNote:({token,href})=>opened.note(token,href),
    savePhoto:async({data,name,share})=>{
      if(!(data instanceof ArrayBuffer)||data.byteLength>25*1024*1024||
        Buffer.from(data,0,Math.min(8,data.byteLength)).toString('hex')!=='89504e470d0a1a0a')
        throw Error('Use a PNG photo up to 25 MB.')
      const filename=safeName(name).replace(/(?:\.png)?$/i,'')+'.png'
      return exportFile(filename,async()=>new Uint8Array(data),share,true)
    },
    showFile: async ({ path }) => shell.showItemInFolder(await files.validate(path)),
    notices: async () => {
      const root=app.getAppPath()
      if(app.isPackaged)return readFile(join(root,'THIRD-PARTY-NOTICES.txt'),'utf8')
      const files=['THIRD_PARTY.md','src/hq/LICENSE','vendor/hermes/LICENSE','src/components/terminal/fonts/LICENSE.txt']
      return (await Promise.all(files.map(path=>readFile(join(root,path),'utf8')))).join('\n\n')
    },
    // The page itself cannot read the clipboard. A Paste button asks for its text once.
    clipboardText: async () => {
      const owner = askingWindow()
      if (!owner || owner.isDestroyed() || !owner.isFocused()) throw Error('Return to HQ to paste.')
      return clipboard.readText()
    },
    external: async ({ url }) => {
      const link = new URL(url)
      if (!['https:', 'http:'].includes(link.protocol) || link.username || link.password)
        throw new Error('Only web links can open in your browser.')
      await shell.openExternal(link.href)
    },
    shareTable:async({rows})=>{
      if(!Array.isArray(rows)||!rows.length||!rows[0]?.length||rows.some(row=>
        !Array.isArray(row)||row.length!==rows[0].length||row.some(value=>typeof value!=='string')))
        throw Error('Open a table before sharing it.')
      const data=Buffer.from(replyCSV(rows))
      if(data.length>12*1024*1024)throw Error('This table is too large to share. Save the CSV file instead.')
      return exportFile('Table.csv',async()=>data,true)
    },
    shareText: async ({text,chooseFile})=>{
      const owner=askingWindow()
      if(process.platform!=='darwin'||!owner||owner.isDestroyed()||!owner.isVisible())throw Error('Open the app to share this text.')
      if(typeof text!=='string'||!text.trim())throw Error('There is no text to share.')
      if(Buffer.byteLength(text)>4*1024*1024)throw Error('This is too long for the system share menu. Export a file instead.')
      // The picker is the only source of a path. Never resolve a tool's file hint.
      if(chooseFile === true){
        const picked=await dialog.showOpenDialog(owner,{title:'Choose a file to share with this draft',properties:['openFile']})
        if(picked.canceled || !picked.filePaths.length || owner.isDestroyed() || !owner.isVisible())return
        new ShareMenu({texts:[text],filePaths:picked.filePaths}).popup({window:owner})
      } else new ShareMenu({texts:[text]}).popup({window:owner})
    },
    export: async ({ name, content }) => {
      const result = await dialog.showSaveDialog(askingWindow()!, {
        defaultPath: join(app.getPath('downloads'), safeName(name)),
        properties: ['showOverwriteConfirmation', 'createDirectory'],
      })
      if (result.canceled || !result.filePath) return false
      await writeFile(result.filePath, content, { mode: 0o600 })
      return true
    },
    reminderSchedule:({rows})=>{
      if(id||!quitReminders||!Array.isArray(rows)||rows.length>120)throw Error('Local reminder scheduling is unavailable.')
      return quitReminders.refresh(rows).then(result=>{deliverAlert();return result})
    },
    macPush:({action})=>{
      if(!push)throw Error('This build does not support Apple push notifications.')
      if(action==='status')return push.state()
      if(action!=='disable'&&action!=='enable')throw Error('Choose a notification setting.')
      return push.set(action==='enable')
    },
    notify: (n)=>{if(!push?.covers(n))alerts.send(n)},
    clearNotices:(target)=>alerts.clear(target),
    attachmentLimit: ({ mb }) => {
      attachmentLimit.set(mb)
      for (const window of windows.values()) window.emit({ kind: 'attachmentLimit', mb })
    },
    hardware: async ({ enabled }) => {
      if (enabled) await import('node:fs/promises').then((fs) => fs.rm(hardwarePath, { force: true }))
      else await writeFile(hardwarePath, '1')
      const current = !existsSync(hardwarePath)
      for (const window of windows.values()) window.emit({ kind: 'hardware', enabled: current })
    },
    relaunch: () => {
      app.relaunch()
      app.quit()
    },
    stageMemo:({data,wave,transcript})=>files.memo(data,memoMeta(data,wave,transcript)),
    speechClip:q=>gatewaySpeech(service,q),
    macShortcut: q => shortcuts.fromWindow(shortcutWindow, q),
    macShare: q => {
      if (!mac) throw Error('Use the Mac Share menu.')
      return shares.run(id, q, {
        root: dataRoot,
        files,
        writable: canWriteAccount,
        owner: shareOwner,
        chats: shareChats,
        move(other) {
          if (other === id || (other !== '' && !accounts.list(id).gateways.some(row => row.id === other)))
            throw Error('Choose a different saved gateway.')
          openDesktop(other)
        },
      })
    },
    dockIcon:q=>{
      if (!dockIcon) throw Error('Dock icons are only available on a Mac.')
      return dockIcon.run(q)
    },
    macTasks:q=>{
      if(!mac||claw||id)throw Error('Import reminders from Tasks on Local Hermes.')
      return macTasks.run(q)
    },
    macAccess:q=>{
      if(!mac||claw)throw Error('Device Access needs a Hermes connection on Mac.')
      return macAccess.run(q)
    },
    phone:q=>phone.run(q),
    liveVoice:q=>liveVoice.run(q),
    liveAccess:q=>liveAccess(service,q),
    geminiModels:q=>geminiModels(service,q),
    saveLiveAccess:q=>saveLiveAccess(service,q),
    speechToText:q=>speechToText(service,q),
    saveSpeechToText:q=>saveSpeechToText(service,q),
    liveWords:q=>words.run(q),
    languageModel:q=>languageModel(app.isPackaged,q),
    talkTiming: async ({ profile }) => {
      const config = await service({ profile, path: '/api/config', includeDefaultProfile: true, timeout: 3500 })
      return talkTiming(record(config.voice))
    },
    speechStatus:({profile})=>speechAvailability(service,profile),
    transcribe: ({ profile, data,mime='audio/webm',relay }) => {
      if (!hermes.profiles.rows.has(profile)) throw new Error('Unknown profile.')
      if(id&&!relay)throw Error('Choose gateway transcription in Voice & microphone first.')
      if(relay)return gatewayTranscript(service,profile,data,mime)
      return transcribe(profile, data,mime)
    },
  }

  // A separate Settings window can start a session. Closing it skips the page's own cleanup.
  const windowSessions = new Map<Electron.WebContents, Map<string, () => void>>()
  function endWithWindow(sender: Electron.WebContents, id: string, end: () => void) {
    if (!utilities.has(sender)) return
    let sessions = windowSessions.get(sender)
    if (!sessions) {
      sessions = new Map()
      windowSessions.set(sender, sessions)
      sender.once('destroyed', () => {
        for (const close of windowSessions.get(sender)?.values() ?? []) close()
        windowSessions.delete(sender)
      })
    }
    sessions.set(id, end)
  }
  function call(key: keyof Ops, payload: never, sender: Electron.WebContents) {
    if (key === 'gatewayViewing' && sender !== win?.webContents) throw Error('Open the conversation window.')
    const viewer = key === 'watchBrowser' ? 'watchBrowser' :
      key === 'screenOpen' || key === 'screenControl' || key === 'screenClose' ? 'screen' : undefined
    if (viewer && !utilities.ownsViewer(viewer,sender,string(record(payload).profile)))
      throw Error('Open this viewer in its own window.')
    if (!Object.hasOwn(ops, key)) throw new Error('Unknown HQ action')
    if (claw && !openClawOperations.has(key)) throw Error('This action requires a Hermes gateway.')
    if (
      id &&
      (restricted.has(key) ||
        (key === 'sessionChange' && record(payload).action === 'workspace'))
    )
      throw new Error(localOnly)
    const edits=record(record(payload).changes)
    const localAppearance=!!profiles && key === 'edit' && edits.name===undefined && edits.photoData===undefined
    // Viewing is gated by the focused window and account at dispatch. Its
    // lease must not hold the edit lock while a withdrawal is in flight.
    if (key === 'gatewayViewing') return ops.gatewayViewing(payload)
    const result=dispatchChecked(localAppearance || allowsRead(key,payload),()=>{
      asking=sender
      try{return ops[key](payload)}finally{asking=undefined}
    })
    if (key === 'terminalOpen') {
      const { id: session } = payload as Ops['terminalOpen'][0]
      endWithWindow(sender, 'terminal', () => terminal.close(session))
    }
    if (key === 'clawLive') {
      const { page } = payload as Ops['clawLive'][0]
      endWithWindow(sender, 'live', () => clawTools?.closeLive(page))
    }
    if(key==='liveTool'){
      const q=payload as Ops['liveTool'][0]
      utilities.live(sender,q.token,q.active)
    }
    return result
  }
  const boundsFile = join(dataRoot, 'window.json')
  function createWindow() {
    let bounds:unknown
    try{bounds=JSON.parse(readFileSync(boundsFile,'utf8'))}catch{/* First launch */}
    const size=restoreWindow(bounds,screen.getAllDisplays().map(d=>d.workArea),screen.getPrimaryDisplay().workArea)
    const w = new BrowserWindow({
      ...size,
      // CI displays can be smaller than the desktop layouts exercised by the fixtures.
      enableLargerThanScreen: testing,
      minWidth: 520,
      minHeight: 500,
      title: app.name,
      show: false,
      ...(mac
        ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 15 } }
        : { autoHideMenuBar: true }),
      backgroundColor: mac
        ? nativeTheme.shouldUseDarkColors
          ? '#0e0e0e'
          : '#f5f5f5'
        : nativeTheme.shouldUseDarkColors
          ? '#121212'
          : '#ffffff',
      webPreferences: {
        preload: join(__dirname, 'preload.cjs'),
        ...(id ? { partition: 'persist:hq-desktop-' + id } : {}),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false,
        spellcheck: true,
      },
    })
    win = w
    const presented = publishWindowVisibility(w)
    const awake=()=>{suspended=false;hermes.wakeReads();emit({kind:'awake'})}
    const lockShells=()=>shells.lock()
    const withdraw = () => { void viewing?.update() }
    w.on('blur', withdraw)
    w.on('hide', withdraw)
    w.on('minimize', withdraw)
    w.webContents.on('did-start-loading', withdraw)
    w.webContents.on('render-process-gone', withdraw)
    w.on('blur',()=>shells.blur())
    w.on('hide',lockShells)
    w.on('minimize',lockShells)
    const stopVoice = () => {
      emit({ kind: 'audioInterrupted' })
      words.close()
      void liveVoice.close()
    }
    // Lock, suspend and user switching can overlap. Resume alone never
    // cancels a lock or a different user's active session.
    const awayFromMac = () => { away = true; withdraw(); stopVoice() }
    const backAtMac = () => { away = false; emit({kind:'viewingRefresh'}) }
    const resign = () => { switchedUser = true; withdraw(); stopVoice() }
    const activate = () => { switchedUser = false; emit({kind:'viewingRefresh'}) }
    const suspend = () => { suspended = true; withdraw(); stopVoice() }
    powerMonitor.on('lock-screen',awayFromMac)
    powerMonitor.on('unlock-screen',backAtMac)
    powerMonitor.on('user-did-resign-active',resign)
    powerMonitor.on('user-did-become-active',activate)
    powerMonitor.on('lock-screen',lockShells)
    powerMonitor.on('suspend',lockShells)
    powerMonitor.on('suspend',suspend)
    w.once('closed',()=>{
      powerMonitor.removeListener('lock-screen',awayFromMac)
      powerMonitor.removeListener('unlock-screen',backAtMac)
      powerMonitor.removeListener('user-did-resign-active',resign)
      powerMonitor.removeListener('user-did-become-active',activate)
      powerMonitor.removeListener('lock-screen',lockShells)
      powerMonitor.removeListener('suspend',lockShells)
      powerMonitor.removeListener('suspend',suspend)
    })
    powerMonitor.on('resume',awake)
    w.once('closed',()=>powerMonitor.removeListener('resume',awake))
    const focus = () => {
      const previous=windows.get(last)
      if(last!==id && previous && !previous.releaseTools()) {
        previous.show()
        return
      }
      last = id
      gatewayTabs.focus(id)
      updateMenus()
      const advanced = Menu.getApplicationMenu()?.getMenuItemById('advanced-settings')
      if (advanced) advanced.visible = !id
    }
    focus()
    w.on('focus', focus)
    w.on('focus',()=>{hermes.wakeReads();emit({kind:'viewingRefresh'})})
    media.bind(w.webContents.session)
    bindInlinePage(w.webContents)
    configureDesktopPermissions(w.webContents.session)
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    w.webContents.on('will-navigate', (e) => e.preventDefault())
    w.webContents.on('will-attach-webview', (e) => e.preventDefault())
    w.once('ready-to-show', () => {
      w.show()
      presented()
      w.focus()
    })
    w.on('close', (event) => {
      if (changingHandle || (!quitConfirmed && (!utilities.canClose(w) || !confirmPhoneClose() || !releaseTools(true)))) {
        quitConfirmed = false
        event.preventDefault()
        return
      }
      const { x,y,width, height } = w.getNormalBounds()
      try {
        writeFileSync(boundsFile, JSON.stringify({ x,y,width, height }))
      } catch {
        /* size is optional */
      }
    })
    const browseWindow = w.webContents.id
    const closeViews = () => {
      combinedTasks.clear()
      combinedTaskDestination = undefined
      gatewaySessions.clear()
      sourceBroker.stop(browseWindow)
      sourceGeneration = randomUUID()
      summary = {state:'connecting', bots:[]}
      if (windows.has(id)) sourceBroker.changed(id)
      withdraw()
      files.thumbnails?.clear()
      continuity.endRestore()
      linked.close()
      shortcuts.disconnect(shortcutWindow)
      macTasks.close()
      utilities.close()
      live.clear()
      reveal.clear()
      passwords.clear();wallet.clear();mcpAccounts.clear();nous.clear();composio.clear();dashboard.clear()
      providerAuth.clear()
      pending?.attempt.abort()
      cloud.discard(id)
      transfer.cancel()
      sshSignIn.clear()
      pairing.clear()
      clawTools?.clear()
      claw?.close()
      pending = undefined
      folders.clear()
      favoriteFolders.clear()
      remoteFolders?.clear()
      opened.clear()
      monitor.clear()
      media.clear()
      boardEvents.close();watcher.close()
      shells.lock()
      browser.close()
      screens.close();words.close();void liveVoice.close()
      terminal.close()
    }
    followPage(w, device, {navigating: () => { navigation={places:[],ready:false} }, leave: closeViews, closed: () => {
      phone.close()
      media.dispose()
      windows.delete(id)
      for (const other of windows.values()) {
        other.emit({ kind: 'combinedTasksChanged', source: id })
        if (other.linked.tracks(id)) other.emit({ kind: 'linkedBotsChanged' })
      }
      sessionsChanged()
      gatewayTabs.closed(id)
      if(!windows.size)closedMenu={id,state:{...navigation,ready:false,talk:undefined,tasks:false,terminal:false,editing:false}}
      if (last === id) {
        last = windows.keys().next().value ?? ''
        gatewayTabs.focus(last)
      }
      updateMenus()
      alerts.dispose()
      push?.dispose()
      updateBadge()
      win = null
      macAccess.close()
      closeViews()
      appGroups.close()
      void Promise.all([viewing?.retire(), transfer.close()]).finally(() => {
        hermes.close()
        if (!windows.has(id) && !directory.has(id) && !background.refreshing(id)) releaseGateway(id)
      })
      if (!id) void quitReminders?.suspend().catch(() => console.warn('Could not schedule task reminders.'))
      background.closed(id,markers)
      sourceBroker.changed(id)
    }})
    void w.loadFile(index)
  }

  return {
    show,
    emit,
    createWindow,
    releaseTools,
    confirmQuit,
    prepareToQuit: () => {
      utilities.discard()
      stopLiveTools()
    },
    action,
    shortcutWindow,
    shareOwner,
    shareChats,
    wakeAccess: () => macAccess.wake(),
    reviewConnection,
    resumeAlert:(route:RestoredAlert|string)=>{pendingAlert=route;deliverAlert()},
    navigation:()=>navigation,
    taskSource,
    openMaintenance: () => { maintenanceWanted = true; deliverSelection() },
    openTask: (task: string, valid: () => boolean) => { combinedTaskDestination = { id: task, valid }; deliverSelection() },
    presence:()=>summary,
    sessionOwner, sessionsSource, clearSessions: () => gatewaySessions.clear(),
    sourceGeneration:()=>sourceGeneration,
    linked,
    shells,
    select:(chat:GatewaySelection)=>{destination=chat;deliverSelection()},
    call,
    rpc:(profile:string,method:RpcName,params:Record<string,unknown>)=>
      dispatchChecked(allowsQuery(method,params),()=>claw ? claw.rpc(profile,method,params) : appGroups.rpc(profile,method,params)),
    readOnly:()=>readOnly || deviceReadOnly,
    terminal,
    screens,
    hermes,
    files,
    utilities,
    owns: (web: Electron.WebContents) => web === win?.webContents||utilities.has(web),
    refresh: async () => {
      sourceGeneration = randomUUID()
      summary = {state:'connecting', bots:[]}
      sourceBroker.changed(id)
      combinedTasks.clear()
      combinedTaskDestination = undefined
      taskProbe = undefined
      tasksRemote?.invalidate()
      const old = viewing
      await old?.retire()
      if (old !== viewing || !win || win.isDestroyed()) return
      continuity.endRestore()
      linked.invalidate(id)
      reveal.clear()
      passwords.clear();wallet.clear();mcpAccounts.clear();nous.clear();composio.clear();dashboard.clear()
      providerAuth.clear()
      utilities.close()
      shells.lock()
      appGroups.close()
      clawTools?.clear()
      claw?.close()
      hermes.close()
      viewing = makeViewing()
      emit({ kind: 'navigate', action: 'reauthenticated' })
    },
    retireViewing: () => Promise.all([viewing?.retire(), transfer.close()]),
    shutdown: () => {
      device?.close()
      combinedTasks.clear()
      combinedTaskDestination = undefined
      continuity.endRestore()
      linked.close()
      reveal.clear()
      passwords.clear();wallet.clear();mcpAccounts.clear();nous.clear();composio.clear();dashboard.clear()
      providerAuth.clear()
      pending?.attempt.abort()
      terminal.close()
      screens.close();words.close();void liveVoice.close()
      boardEvents.close();watcher.close()
      shells.lock()
      appGroups.close()
      clawTools?.clear()
      claw?.close()
      hermes.close()
    },
  }
}
function trusted(e: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) {
  const context = [...windows.values()].find((w) => w.owns(e.sender))
  if (!context || !e.senderFrame || e.senderFrame !== e.sender.mainFrame || e.senderFrame.url !== entry)
    throw new Error('This request did not come from the desktop app.')
  return context
}
function configureDesktopPermissions(storage: Electron.Session) {
  // The local app and its utilities share this partition. Embedded pages
  // must never navigate to local files or load assets outside the bundle.
  storage.webRequest.onBeforeRequest({ urls: ['file://*/*'] }, (request, done) => {
    done({ cancel: !allowedDesktopFile(request.url, request.resourceType, index) })
  })
  const isDesktop = (web: Electron.WebContents | null) =>
    !!web && web.getURL() === entry && [...windows.values()].some((w) => w.owns(web))
  // Only the app document may copy. Embedded content and clipboard reads stay denied.
  const canCopy = (permission: string, details: { isMainFrame: boolean; requestingUrl?: string }) =>
    permission === 'clipboard-sanitized-write' && details.isMainFrame && details.requestingUrl === entry

  storage.setDevicePermissionHandler(() => false)
  storage.setDisplayMediaRequestHandler((_request, done) => done(null))
  storage.setPermissionRequestHandler((web, permission, done, details) => {
    done(
      isDesktop(web) &&
        (canCopy(permission, details) ||
          (permission === 'media' && details.isMainFrame &&
            'mediaTypes' in details &&
            !!details.mediaTypes &&
            details.mediaTypes.includes('audio') &&
            !details.mediaTypes.includes('video'))),
    )
  })
  storage.setPermissionCheckHandler(
    (web, permission, _origin, details) => isDesktop(web) && (canCopy(permission, details) || (permission === 'media' && details.isMainFrame)),
  )
}
function setup() {
  ipcMain.on('hq:terminal-input', (event, packet) => {
    try {
      const desktop=trusted(event)
      if(!desktop.readOnly())desktop.terminal.input(packet)
    } catch {
      /* A closing view can drop pending input. */
    }
  })
  ipcMain.on('hq:screen-data', (event, id: string, data: ArrayBuffer) => {
    try {
      const desktop=trusted(event)
      if(!desktop.readOnly() && desktop.utilities.ownsViewer('screen',event.sender))desktop.screens.send(id, data)
    } catch {
      /* Ignore frames from a closing window. */
    }
  })
  ipcMain.handle('hq:window',(event,q)=>trusted(event).utilities.command(event.sender,q))
  // Asking the Windows CLI where it lives takes seconds, so the window doesn't wait.
  const installFound = hydrateWindowsInstall()
  ipcMain.handle('hq:call', async (event, key: keyof Ops, payload) => {
    await installFound
    return trusted(event).call(key, payload as never,event.sender)
  })
  ipcMain.handle('hq:rpc', (event, profile: string, method: RpcName, params) => {
    return trusted(event).rpc(profile, method, params)
  })
  ipcMain.handle('hq:drop', (event, path: string) => {
    const { files } = trusted(event)
    if (!path) throw new Error('Drop a local file.')
    return files.pick(path)
  })
  const item = (label: string, action: string, accelerator?: string): Electron.MenuItemConstructorOptions => ({
    id: 'hq-command:' + action,
    label,
    accelerator,
    click: () => dispatch(action),
  })
  const settings = item('Settings…', 'settings', 'CmdOrCtrl+,')
  if (HQ_MAC_BETA) {
    if (privatePreview && process.arch === 'arm64') {
      updates = betaUpdates(autoUpdater, dialog, app.getVersion(),
        (id) => Menu.getApplicationMenu()?.getMenuItemById(id),
        (phase) => {
          for (const window of windows.values()) window.emit({ kind: 'appUpdate', phase })
        })
    }
  }
  let priorMenu=''
  updateMenus=()=>{
  const owner=windows.get(last)
  const id=owner?last:closedMenu?.id
  const state=owner?.navigation()??closedMenu?.state??{places:[],ready:false}
  const openClaw = !!id && accounts.isOpenClaw(id)
  const fingerprint=JSON.stringify([id,state])
  if(priorMenu===fingerprint)return
  priorMenu=fingerprint
  const menu: Electron.MenuItemConstructorOptions[] = [
    ...(mac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' },
              ...(updates ? [updates.menuItem()] : []),
              settings,
              { type: 'separator' },
              { role: 'services' },
              { type: 'separator' },
              { role: 'hide' },
              { role: 'hideOthers' },
              { role: 'unhide' },
              { type: 'separator' },
              { role: 'quit' },
            ],
          } as Electron.MenuItemConstructorOptions,
        ]
      : []),
    {
      label: 'File',
      submenu: [
        item(state.botChat?'Open Bot Chat':'New Chat','desk.new','CmdOrCtrl+N'),
        item('New Chat Here','desk.here','CmdOrCtrl+Alt+N'),
        item('New Chat With…','desk.with','CmdOrCtrl+Shift+N'),
        ...(!openClaw ? [item('New Bot…','new','CmdOrCtrl+Shift+Alt+N')] : []),
        item('Gateways…','gateways','CmdOrCtrl+Alt+G'),
        item('Add files…', 'attach', 'CmdOrCtrl+O'),
        item('Export conversation…', 'export', 'CmdOrCtrl+Shift+E'),
        ...(!mac ? [settings] : []),
        { type: 'separator' },
        item('Close Chat','desk.close','CmdOrCtrl+W'),
        {role:'close',label:'Close Window',accelerator:'CmdOrCtrl+Shift+W'},
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'pasteAndMatchStyle' },
        { role: 'selectAll' },
        { type: 'separator' },
        item('Open Quickly…', 'search', 'CmdOrCtrl+K'),
        item('Search Sessions…','desk.searchChats','CmdOrCtrl+Shift+F'),
        item('Find Next','desk.findNext','CmdOrCtrl+G'),
        item('Find Previous','desk.findPrevious','CmdOrCtrl+Shift+G'),
        item('Find in chat…', 'find', 'CmdOrCtrl+F'),
      ],
    },
    {
      label:'Chat',
      submenu:[
        item('Go to Message Field','desk.focus','CmdOrCtrl+L'),
        item('Expand Message Field','desk.expand',mac?'Control+Command+E':'Ctrl+Alt+E'),
        ...(mac?[item('Message Actions','desk.actions','Control+Enter')]:[]),
        ...(mac && !openClaw && state.canMemo ? [item('Dictate with Hermes','desk.dictate')] : []),
        {type:'separator'},
        item('Archive Chat…','desk.archive',mac?'Control+Command+A':'Ctrl+Alt+A'),
        ...(!openClaw ? [item('Delete Chat…','desk.delete',state.editing?undefined:'CmdOrCtrl+Backspace')] : []),
      ]
    },
    {label:'Go',submenu:goCommands(state,dispatch)},
    {
      label: 'View',
      submenu: [
        item('Show or Hide Sidebar','desk.sidebar',mac?'Control+Command+S':'Ctrl+Alt+S'),
        item('Show or Hide List','desk.list','CmdOrCtrl+Shift+L'),
        ...(state.tasks?[item('Show or Hide Tasks Sidebar','desk.taskSidebar',mac?'Control+Command+L':'Ctrl+Alt+L')]:[]),
        item('Toggle compact sidebar', 'compact', 'CmdOrCtrl+B'),
        item('Conversation details', 'info', 'CmdOrCtrl+I'),
        item('Browser', 'browser', 'CmdOrCtrl+Alt+B'),
        {
          ...item('Advanced Bot settings…', 'agent', 'CmdOrCtrl+Shift+,'),
          id: 'advanced-settings',
          visible:!last,
          acceleratorWorksWhenHidden: false,
        },
        ...(!openClaw ? [item('Connect apps', 'apps', 'CmdOrCtrl+Shift+A')] : []),
        item('Refresh', 'refresh', 'CmdOrCtrl+R'),
        { type: 'separator' },
        ...(mac ? [
          item('Make Text Bigger','desk.textBigger','Command+Plus'),
          item('Actual Size','desk.textNormal','Command+0'),
          item('Make Text Smaller','desk.textSmaller','Command+-'),
        ] : [{role:'resetZoom' as const},{role:'zoomIn' as const},{role:'zoomOut' as const}]),
        { role: 'togglefullscreen' },
      ],
    },
    ...workspaceMenu(
      () => dialog.showErrorBox('HQ Workspace', 'Could not open the bundled workspace.'),
      () => dispatch('gateways'),
    ),
    { role: 'windowMenu' },
    { role: 'help', submenu: [item('Keyboard shortcuts', 'shortcuts', 'CmdOrCtrl+/')] },
  ]
  const locale = interfaceLanguage(app.getPreferredSystemLanguages())
  function localizeMenu(items: Electron.MenuItemConstructorOptions[]) {
    for (const item of items) {
      if (item.label) item.label = uiText(item.label, locale)
      if (Array.isArray(item.submenu)) localizeMenu(item.submenu)
    }
    return items
  }
  Menu.setApplicationMenu(Menu.buildFromTemplate(localizeMenu(menu)))
  if(mac&&app.dock)app.dock.setMenu(Menu.buildFromTemplate(dockCommands(state,action=>{
    if(action.startsWith('desk.talk')){
       if(owner&&owner===windows.get(id??''))owner.action(action)
       return
    }
    if(id===undefined)return dispatch(action)
    if(windows.size&&(owner!==windows.get(id)||last!==id))return
    if(!windows.size)activate()
    const target=windows.get(id)
    if(!target)return
    target.show()
    target.action(action)
  },key => uiText(key, locale))))
  }
  updateMenus()
  if (updates) {
    setTimeout(() => updates?.check(false), 30_000).unref()
    setInterval(() => updates?.check(false), 6 * 60 * 60_000).unref()
  }
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  if (mac) app.once('ready',(_event,launch)=>{
    const notice=record(launch)
    if(notice.actionIdentifier==='com.apple.UNNotificationDefaultActionIdentifier'&&typeof notice.date==='number')
      startupPush={seal:record(notice.userInfo).seal,identifier:notice.identifier,at:notice.date*1000}
    if(notice.actionIdentifier!=='com.apple.UNNotificationDismissActionIdentifier')
      startupNotice=string(notice.identifier)
  })
  if (mac) app.on('open-url', (event, url) => {
    event.preventDefault()
    const address = connectAddress(url)
    if (!address) return
    void app.whenReady().then(() => {
      activate()
      ;(windows.get(last) ?? windows.values().next().value)?.reviewConnection(address)
    })
  })
  if (mac) app.on('open-file', (event, path) => {
    if (/\/HQBot-Picker-[a-f0-9-]{36}\.hqshare$/i.test(path)) {
      event.preventDefault()
      void chooseShareChat(path)
      return
    }
    if (!shareTicket(path)) return
    event.preventDefault()
    void receiveMacShare(path)
  })
  startupReady = app.whenReady().then(async () => {
    await hydrateMacLoginEnv({ isPackaged: app.isPackaged })
    const proxySession = session.fromPartition('hq-net-proxy')
    installSystemNetwork({ app, session: proxySession, net })
    setNetworkProxy({ resolve: resolveSystemProxy, openTls: createProxyTlsSocket })
    setup()
    dockIcon?.start()
    if (mac) void shares.initialize().catch(() => {})
    powerMonitor.on('resume',()=>{background.wake();macPush?.refresh()})
    if(mac&&existsSync(systemKeyPath)){
       try{setSystemKey(true,true)}catch{ /* In use by another application. Settings reports the inactive shortcut. */ }
    }
    notificationRoutes?.load()
    if(!macPush?.activate(startupPush)&&(!startupNotice || !activateNotice(startupNotice)))externalEntry(process.argv)
    startupPush=undefined
    void restoreNotifications().then(()=>macPush?.observe())
    if (macPush) pushNotifications.on('received-apns-notification', (_event, info) => {
      const gateway = macPush.deviceGateway(info)
      if (gateway !== undefined) void windows.get(gateway)?.wakeAccess().catch(() => {})
    })
    if (mac) shortcuts.start(nativeMacAccess())
    app.on('activate', () => {
      if (!windows.size) activate()
    })
  })
  app.on('second-instance',(_event,argv)=>void startupReady.then(()=>externalEntry(argv)))
  app.on('window-all-closed', () => {
    if(!mac||!app.isPackaged)app.quit()
  })
  let retiringViewing=false,viewingRetired=false
  let handingOff=false,handedOff=false
  app.on('before-quit', (event) => {
    if (!quitConfirmed) {
      if ([...windows.values()].some(desktop => !desktop.confirmQuit())) {
        event.preventDefault()
        return
      }
      quitConfirmed = true
      for (const desktop of windows.values()) desktop.prepareToQuit()
    }
    if (!viewingRetired && windows.size) {
      event.preventDefault()
      if (!retiringViewing) {
        retiringViewing = true
        void Promise.all([...windows.values()].map(desktop => desktop.retireViewing())).finally(() => {
          viewingRetired = true
          app.quit()
        })
      }
      return
    }
    if(quitReminders&&!handedOff){
      event.preventDefault()
      if(!handingOff){
        handingOff=true
        void quitReminders.quit().catch(()=>console.warn('Could not schedule task reminders.')).finally(()=>{
          handedOff=true
          app.quit()
        })
      }
      return
    }
    if(systemKeyOn&&!testing)globalShortcut.unregister(systemKey)
    shortcuts.close()
    shares.close()
    background.quit()
    accounts.close()
    cloudDesktop.close()
    for(const reader of directory.values()) reader.close()
    for (const desktop of windows.values()) desktop.shutdown()
    deviceAuthority?.cancelAll()
  })
  // Also reached by an exit that skips before-quit.
  app.on('quit', () => deviceAuthority?.cancelAll())
}
