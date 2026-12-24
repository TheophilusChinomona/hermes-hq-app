import type {Ops,RpcName} from './types'
import {record} from './identity'

export const readOnlyMessage='Read-only gateway. Open Gateways to allow changes.'
// A newly introduced IPC or RPC is never allowed implicitly. A read that
// supports an edit payload is tested with the actual arguments at dispatch.
const reads=new Set<keyof Ops>([
  'combinedTaskClose', 'combinedTaskSources', 'combinedTaskRead', 'combinedTaskOpen',
  'historyThumbnail','verifySession','replyAudience','settingsIndex','menuCommands',
  'commandHistory','promptHistory','referenceList','referenceReview','cancelUpload',
  'reviewAppUpdate', 'clawUpdates', 'guideBookmark',
  'dockIcon','speechStatus','liveAccess','geminiModels','speechToText','systemChat','shareMenuSettings','desktopMenu','closeWindow','host','gatewayInfo','localRoster','preview','history','sessions','searchMessages','taskChatIndex','taskReminders','reminderSchedule','taskPage','tasks',
  'connectorHealth','marketplace','skillInfo','serverFilters','toolOptions','toolModels','toolJob','computerUse','videoReady','toolsetUsage','endpoints','skillContent','learningGraph','learningRecord','clawCommands','clawRead','clawAnalytics','clawUsageDetail','clawUsage','maintenanceCheck','maintenanceReceipt','maintenanceStatus','billing','gatewayUsage','mergedChats','projectReview','agentUsage','agentLogs','agentConfig','agentCommands','agentCardEvidence','artifactList','remotePreview','replyImage','artifactPreview','tilePreview','tileWindow','getGroupFile',
  'toolOutput','modelContext','modelControls','recentChats','keepChats','clearChats','draftIndex','draftFiles','restoreFiles','recoveryList',
  'recoveryRemove','recoveryCheck','recoveryReview','recoveryDraft','gatewayRename','gatewayList','sshInspect','sshConnect','cancelSetup','gatewayProbe','gatewayAdd','openClawFind','openClawInspect','openClawAdd','gatewayCancel',
  'gatewayUse','gatewayVersions','gatewayMaintenance','gatewayTabs','gatewayPresence','gatewayBackground','gatewayDirectory','gatewayBrowse','gatewayRemove','gatewayReadOnly',
  'attachmentLimit','hardware','relaunch','notify','clearNotices','liveTool','notices','external','openWorkspace','browser','browserHistory','terminalClose',
  'screenCheck','screenShots','screenClose','folderOpen','folderClose','folderRead','folderChanges','folderDiff','folderPreview','folderReveal',
  'pick','stage','inspect','showFile','mediaClose','webVideoOpen','webVideoSave','memoAudio','mediaWindow','mediaThumb','fileRelease','fileExport','linkedNote','savePhoto','export','shareText','shareTable','linkPreview','hermesHelp'
])
const queries=new Set<RpcName>([
  'complete.slash',
  'profiles.describe','profiles.get_asset','projects.list','projects.tree','projects.project_sessions','session.context_breakdown',
  'session.control.read','rollback.list','rollback.diff','inbox.list','subagent.tail','learning.frames','insights.get',
  'bot_delivery.list','delegation.status','session.foreign.list','session.foreign.preview','subagent.list','process.list','plugins.list','mcp.servers.status','commands.catalog','setup.status','setup.runtime_check','mcp.catalog',
  'model.options','provider.auth.status','session.stats','session.account_usage','usage.bars','connectors.catalog','connectors.list','connectors.operation.status',
  'connectors.tools','vault.list','vault.sources','display.status','display.thumbnail','groups.list','groups.log',
  'groups.state','groups.capabilities'
])
export function allowsRead(key:keyof Ops,payload:unknown){
  const q=record(payload)
  switch(key){
    case 'gatewaySessions': return q.action === 'list' || q.action === 'open' || q.action === 'close'
    case 'linkedSidebar':
    case 'linkedBots':return true
    case 'linkedChat':return (q.action==='side'&&record(q.request).action==='history')||['open','close','read','sessions','saveFile','remove'].includes(String(q.action))||(q.action==='select'&&!q.fresh)
    case 'favoriteStatus':return true
    case 'skillReview':return q.action==='preview'||q.action==='scan'||q.action==='withdrawn'
    case 'chatApproval':return q.action==='status'
    // A local, already authorized call can always be stopped, including after a mode switch.
    case 'macShortcut':return q.action==='ready'||q.action==='reply'
    case 'macPush':return q.action==='status'||q.action==='disable'
    case 'macShare':return q.action==='peek'||q.action==='finish'||q.action==='move'
    case 'taskDocument':return q.action==='preview'
    case 'macTasks':return q.action==='discard'||q.action==='privacy'
    case 'macAccess':return ['status','stop','privacy','clear','discard'].includes(String(q.action))
    case 'phone':return q.action==='history'||q.action==='recent'||q.action==='status'||q.action==='check'||q.action==='cancel'||q.action==='hangup'
    case 'clawTheme':return q.save===undefined
    case 'clawTool':return q.action==='page'||q.action==='controlUi'||q.action==='visit'||q.action==='back'||q.action==='refresh'||q.action==='close'||q.action==='cancel'||q.action==='stop'
    case 'clawSide':return q.action==='history'
    case 'composio':return q.action==='status'||q.action==='catalog'||q.action==='detail'||q.action==='cancel'
    case 'nous':return q.action==='list'||q.action==='labels'||q.action==='impact'
    case 'dashboardPages':return q.action==='list'||q.action==='open'
    case 'gbrain':return q.action==='status'||q.action==='pages'||q.action==='page'||q.action==='facts'||q.action==='ask'
    case 'groupControl':return q.action==='policy'&&q.value===undefined
    case 'readMark':return q.intent===undefined
    case 'instructions':return q.action==='read'||q.action==='forget'
    case 'environmentReveal':return q.action==='hide'
    case 'providerSignIn':return q.action==='list'||q.action==='accounts'||q.action==='cancel'
    case 'providerRotation':
    case 'mcpAccounts':return q.action==='list'||q.action==='cancel'||q.action==='configuration'||q.action==='logs'
    case 'linkWallet':return q.action==='status'||q.action==='close'
    case 'onePassword':return q.action==='status'||q.action==='close'
    case 'vault':
    case 'providerPool':
    case 'browserPolicy':
    case 'browserCloud':return !q.edit
    case 'watchConfig':return !q.change
    case 'shells':return q.action==='inspect'||q.action==='close'||q.action==='forget'
    case 'watchBrowser':return q.action==='visibility'||q.action==='start'||q.action==='join'||q.action==='close'||q.action==='send'&&['view','follow','tab','ack','give'].includes(String(record(q.input).type))
    case 'browser':return q.action!=='share'||q.enabled===false
    case 'managePlugin':return q.action==='summary'||q.action==='updates'||q.action==='cancel'
    case 'checkins':return q.action==='overview'
    case 'deck':return q.action==='read'
    case 'agentChatCards':case 'watchBoard':return true
    case 'agentBoard':return !q.manage&&!q.newBoard&&!q.create
    case 'agentTask':case 'pluginAction':return !q.change
    case 'agentPairing':case 'agentKeys':case 'agentWebhooks':case 'agentAdvanced':case 'agentChannels':case 'agentMemory':return !q.edit
    case 'hqImport':return q.action!=='recover'
    case 'gatewayBackup':return q.action==='export'||q.action==='discard'
    case 'modelSetup':return q.action==='load'
    case 'jobDetails':return ['catalog','builtins','choices','get','runs','output'].includes(String(q.action)) && typeof q.action==='string'
    case 'safetyRules':return q.action==='read'
    case 'userDevice':return q.action==='status'
    // Testing a machine is a change: Hermes starts its own server there and leaves the tunnel open.
    case 'agentMachines':return q.action==='list'
    case 'jobExtras':return q.action==='support'||q.action==='exists'
    case 'tileWork':case 'tiles':return q.action==='list'
    case 'pageVersions': case 'tileVersions':return q.action==='list'||q.action==='preview'
    case 'cloud':return ['login','logout','list','detail','connect','discard'].includes(String(q.kind))
    case 'roster':return !q.start
    case 'open':return q.connect!=='start'
    default:return reads.has(key)
  }
}
export function allowsQuery(method:RpcName,params:unknown) {
  if(method==='skills.manage')return ['browse','search','inspect'].includes(String(record(params).action))
  if(method==='cron.manage')return record(params).action==='list'
  return queries.has(method)
}
