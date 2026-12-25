import test from 'node:test'
import cases from './support/notification-preview.json'
import {notificationPreview,redactPrivate} from '../src/shared/notificationPreview'
import assert from 'node:assert/strict'
import {CreditClaims,fingerprint,alertsOn,changeMute,chatLayout,cleanMutes,eventNotice,isForeground,isMuted,matchesNotice,noticeKey,quietable,type NotificationPrefs} from '../src/shared/notifications'
import {emptyThread} from '../src/shared/messages'
import type {DesktopEvent,Question} from '../src/shared/types'
const prefs:NotificationPrefs={notifications:true,muted:[],muteUntil:{},showBody:false,approvalActions:true,disabledAlerts:[]}
const t={...emptyThread('atlas'),sid:'chat-42'}
const event=(type:string,payload={})=>({kind:'chat',profile:'atlas',sid:'chat-42',type,payload,generation:22,seq:3} as const)
test('mutes expire on the clock and survive restart without crossing profiles or rooms',()=>{
  for(const [owner,hours] of [['atlas',1],['room:look',8],['studio',168]] as const){
    const p=JSON.parse(JSON.stringify(changeMute(prefs,owner,hours,2)))
    const end=2+hours*3600000
    assert.ok(isMuted(p,owner,end-1))
    assert.equal(isMuted(p,'another',end-1),false)
    assert.deepEqual(cleanMutes(p.muteUntil,end),{})
    assert.equal(isMuted(p,owner,end),false)
    assert.deepEqual(changeMute(p,owner,undefined,end-1),{muted:[],muteUntil:{}})
    assert.deepEqual(changeMute(p,owner,undefined,end).muted,[owner])
  }
})
test('only the visible conversation suppresses alerts when panes overlap',()=>{
  const both={key:'parent',reply:{key:'child'}}
  const overlay=chatLayout(both,false,true)
  assert.equal(overlay.mainVisible,false)
  assert.equal(overlay.replyVisible,true)
  assert.equal(isForeground('parent',both,true),true)
  assert.equal(isForeground('child',both,true),true)
  const browser={...both,browserOpen:true}
  assert.equal(chatLayout(browser,false,true).mainVisible,false)
  assert.equal(isForeground('parent',browser,true),true)
  assert.equal(isForeground('child',browser,true),false)
  for(const cover of [{gatewayOpen:true},{modal:'settings'},{sidebarOpen:true,prefs:{compact:true}}]){
    assert.equal(isForeground('parent',{...both,...cover},true),false)
    assert.equal(isForeground('child',{...both,...cover},true),false)
  }
  assert.equal(chatLayout({...both,sidebarOpen:true},true,true).replyVisible,false)
  assert.equal(chatLayout({...both,sidebarOpen:true},false,false).mainVisible,true)
})
test('alerts respect category, privacy, exact chat visibility, replay and clear scope',()=>{
  const n=eventNotice(event('message.complete'),t,prefs,'Atlas','Secret')!
  assert.equal(n.detail,'New reply')
  assert.equal(eventNotice(event('message.complete'),t,{...prefs,showBody:true},'Atlas','Secret')!.detail,'Secret')
  assert.equal(noticeKey(n),noticeKey(eventNotice(event('message.complete'),t,prefs,'Atlas','Secret')!))
  assert.notEqual(noticeKey(n),noticeKey({...n,sid:'different'}))
  assert.equal(isForeground('a',{key:'b'},true),false)
  assert.equal(isForeground('a',{key:'b',reply:{key:'a'}},true),true)
  assert.equal(isForeground('a',{key:'a',workspace:{}},true),false)
  assert.equal(isForeground('a',{key:'a'},false),false)
  assert.equal(matchesNotice(n,{profile:'atlas',sid:'another'}),false)
  assert.equal(matchesNotice(n,{profile:'atlas',sid:'chat-42'}),true)
  assert.equal(matchesNotice({...n,task:'t1'},{profile:'atlas'}),false)
  assert.equal(matchesNotice({...n,delivery:true},{profile:'atlas',includeReminders:true}),true)
  const filters:NotificationPrefs={...prefs,disabledAlerts:['replies']}
  assert.equal(eventNotice(event('message.complete'),t,filters,'Atlas','Secret'),undefined)
  assert.equal(eventNotice(event('notification.show',{kind:'credit'}),t,filters,'Atlas','')?.category,'billing')
  assert.equal(eventNotice(event('error'),t,filters,'Atlas','')?.category,'errors')
  assert.equal(eventNotice(event('plugin.card'),t,filters,'Atlas','')?.category,'plugins')
  assert.equal(alertsOn({...prefs,notifications:false},'atlas','plugins'),false)
  const start=eventNotice(event('tool.start',{name:'computer_use',tool_id:'x'}),t,filters,'Atlas','',102)!
  assert.equal(start.expires,90102)
  assert.equal(start.eventId,'computer:x')
})
test('approval notifications open review even with legacy actions enabled',()=>{
  const request:Question={type:'approval',id:'a',rpc:true,title:'Private command',detail:'Never show me',generation:7,choices:['deny','once','session','always'],expiresAt:12}
  const ev:DesktopEvent={kind:'request',profile:'atlas',sid:'chat-42',request}
  const n=eventNotice(ev,t,prefs,'Atlas','',10)!
  assert.doesNotMatch(n.detail,/Private|Never/)
  assert.ok(!('decision' in n))
  assert.equal(eventNotice(ev,t,prefs,'Atlas','',12),undefined)
  assert.deepEqual(eventNotice(ev,t,{...prefs,approvalActions:false},'Atlas','',10),n)
  const secret=eventNotice({...ev,request:{...request,type:'secret'}},t,prefs,'Atlas','',10)
  assert.doesNotMatch(JSON.stringify(secret),/Private command|Never/)
  assert.ok(secret && !('decision' in secret))
})

test('reply previews match the native credential and formatting rules', () => {
  for (const {name,input,output} of cases.redactions) assert.equal(redactPrivate(input),output,name)
  for (const {name,input,output} of cases.previews) assert.equal(notificationPreview(input),output,name)
})

test('enabled alerts protect titles and reply bodies before clipping them', () => {
  const text = '<think>Hidden</think>Ready. **Password:** sampleWord42, API_KEY=secretKey42'
  const alert = (showBody:boolean, preview = text) =>
    eventNotice(event('message.complete'), t, {...prefs, showBody}, 'Bot DB_PASSWORD=hidden42', preview)!
  assert.equal(alert(false).detail, 'New reply')
  assert.equal(alert(true).title, 'Bot DB_PASSWORD=••••')
  assert.equal(alert(true).detail, 'Ready. Password: ••••, API_KEY=••••')
  assert.equal(alert(true, '[SILENT]').detail, 'New reply')
  assert.equal(alert(true, 'Ready.\n[Hermes HQ app note, not from the person: Hidden]').detail, 'Ready.')
  const long = 'A'.repeat(146)+' sk-proj-'+'x42'.repeat(22)
  assert.equal(alert(true, long).detail, 'A'.repeat(146)+' ••••')
})

test('choosing a permanent mute replaces a timed mute and remains muted on reselection', () => {
  const timed = changeMute(prefs, 'jasper', 1)
  const permanent = changeMute(timed, 'jasper', 'forever')
  assert.deepEqual(permanent.muted, ['jasper'])
  assert.equal(permanent.muteUntil.jasper, undefined)
  assert.deepEqual(changeMute(permanent, 'jasper', 'forever'), permanent)
  assert.equal(isMuted(changeMute(permanent, 'jasper'), 'jasper'), false)
})

test('credit alerts use the event key and occurrence, with independent mutes and per-session claims',()=>{
  const claims = new CreditClaims()
  const key='credits.depleted'
  const n=eventNotice(event('notification.show',{key,title:'Update',id:'depletion-1'}),t,prefs,'Atlas','')!
  assert.equal(n.category,'billing')
  assert.match(n.detail,/paused/)
  const restored=eventNotice(event('notification.show',{key:'credits.restored',title:'Update'}),t,prefs,'Atlas','')!
  assert.match(restored.detail,/restored/)
  assert.notEqual(fingerprint(n),fingerprint({...n,occurrence:'depletion-2'}))
  for(const off of [{muted:['atlas']},{muteUntil:{atlas:Date.now()+360000}},{disabledAlerts:['billing'] as const}])
    assert.equal(eventNotice(event('notification.show',{key}),t,{...prefs,...off} as NotificationPrefs,'Atlas',''),undefined)
  assert.equal(claims.show('atlas','a',key,'1').fresh,true)
  assert.equal(claims.show('atlas','b',key,'1').fresh,false)
  assert.equal(claims.clear('atlas','a',key,'session'),false)
  assert.equal(claims.clear('atlas','b',key,'session'),true)
  assert.equal(claims.show('atlas','a',key,'2').fresh,true)
  assert.equal(claims.show('atlas','a','credits.restored','3').withdraw,key)
  assert.equal(claims.show('atlas','b',key,'4').fresh,true)
  assert.equal(claims.show('jasper','b',key,'4').fresh,true)
  assert.equal(claims.clear('atlas','a',key,'account'),true)
  assert.equal(claims.show('jasper','b',key,'4').fresh,false)
})

test('a muted Bot still asks for approvals and answers and reports a failed turn', () => {
  for (const quiet of [{ ...prefs, muted: ['atlas'] }, { ...prefs, muteUntil: { atlas: Date.now() + 3600000 } }]) {
    const request = (type: Question['type']): DesktopEvent => ({ kind: 'request', profile: 'atlas', sid: 'chat-42',
      request: { type, id: type, rpc: true, title: 'Fictional', generation: 7, choices: ['deny', 'once'] } })
    const ask = (type: Question['type'], p = quiet) =>
      eventNotice(request(type) as Extract<DesktopEvent, { kind: 'request' }>, t, p, 'Atlas', '')?.category
    assert.equal(ask('approval'), 'approvals')
    assert.equal(ask('clarify'), 'questions')
    assert.equal(ask('secret'), 'questions')
    assert.equal(ask('approval', { ...quiet, disabledAlerts: ['approvals'] }), undefined)
    assert.equal(eventNotice(event('error'), t, quiet, 'Atlas', '')?.category, 'errors')
    const billing = { ...t, rows: [{ id: 'e', role: 'error' as const, text: 'Out of credits', time: 1, recovery: 'billing' as const }] }
    assert.equal(eventNotice(event('error'), billing, quiet, 'Atlas', '')?.category, 'billing')
    // Finished replies and background work stay quiet, whatever they ended with.
    assert.equal(eventNotice(event('message.complete'), t, quiet, 'Atlas', 'Done'), undefined)
    for (const failed of [true, false])
      assert.equal(eventNotice(event('process.finished', { process_id: 'p', failed }), t, quiet, 'Atlas', ''), undefined)
    // A deadline is the person's own, not one of the Bot's replies.
    assert.equal(alertsOn(quiet, 'atlas', 'tasks'), true)
    assert.equal(alertsOn(quiet, 'atlas', 'inbox'), false)
    assert.equal(alertsOn({ ...quiet, notifications: false }, 'atlas', 'approvals'), false)
  }
  assert.ok(!quietable.some(c => ['approvals', 'questions', 'errors'].includes(c)))
})
