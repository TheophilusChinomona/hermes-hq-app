import assert from 'node:assert/strict'
import {test} from 'node:test'
import {ClawAnalytics,reportQuery} from '../electron/claw/analytics'
import type {ClawWire} from '../electron/claw/page'
import type {Data} from '../electron/claw/fields'
import {activityByTime,dailyCSV,filterSessions,noCriteria,reportJSON,sessionsCSV,type ReportRequest} from '../src/shared/clawAnalytics'
import {allowsRead} from '../src/shared/readOnly'
import {openClawOperations} from '../electron/openClawAccount'
import {analyticsFixture,reviewMessages,turnStats,usageDay,usageKey} from './support/claw-analytics'

const q:ReportRequest={profile:'main',range:'30d',allAgents:false,utc:true,historical:false}
function backend(){
  const state={valid:true,grant:true,unadvertised:false}
  const api=new ClawAnalytics()
  const calls:{method:string;params:Data}[]=[]
  const methods:Record<string,(params:Data)=>Data|Promise<Data>>={
    'sessions.usage':analyticsFixture,
    'sessions.usage.timeseries':turnStats,
    'sessions.usage.logs':reviewMessages,
    'usage.cost':()=>({totals:{totalCost:0.5}}),
    'sessions.list':()=>({}),
  }
  const wire:ClawWire={
    epoch:'first',valid:()=>state.valid,
    allows:grant=>state.grant&&grant==='read',
    supports:method=>!!methods[method]&&(!state.unadvertised||!method.startsWith('sessions.usage')),
    request:async(method,params)=>{calls.push({method,params});return methods[method](params)},
  }
  return {api,wire,methods,calls,state}
}

test('OpenClaw usage validates custom days, calendar mode, historical families and creator scope',async()=>{
  const {api,wire,calls}=backend()
  assert.deepEqual(reportQuery(q),{agentId:'main',mode:'utc',range:'30d'})
  const now=new Date('2025-12-31T23:00:00Z')
  assert.deepEqual(reportQuery({...q,range:'today'},now),{agentId:'main',mode:'utc',startDate:'2025-12-31',endDate:'2025-12-31'})
  for(const range of ['all','7d','1y','90d'] as const)assert.equal(reportQuery({...q,range}).range,range)
  const custom={...q,allAgents:true,utc:false,historical:true,creator:'b',range:'custom' as const,start:'2026-02-01',end:usageDay}
  const report=await api.read(wire,custom)
  assert.deepEqual(calls,[{method:'sessions.usage',params:{agentScope:'all',mode:'specific',timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone,
    startDate:custom.start,endDate:custom.end,creatorKey:'b',groupBy:'family',includeContextWeight:true,limit:1000}}])
  assert.equal(report.sessions.length,1)
  assert.equal(report.totals.cost,0.02)
  assert.equal(report.identities.length,2)
  await assert.rejects(api.read(wire,{...custom,end:'2026-02-29'}),/valid dates/)
  await assert.rejects(api.read(wire,{...custom,start:'2026-02-28'}),/valid dates/)
  await assert.rejects(api.read(wire,{...custom,creator:'\0'}),/identity/)
  await assert.rejects(api.read(wire,{...custom,allAgents:'true' as never}),/valid usage/)
  assert.equal(calls.length,1)
})

test('OpenClaw reports join sparse days, preserve missing prices, normalize rankings and never include raw account or context data',async()=>{
  const {api,wire,methods}=backend()
  methods['usage.cost']=()=>({daily:[{date:usageDay,totalCost:0.48},{date:usageDay,totalCost:0.48},
    {date:'2026-02-30',input:9000},{date:'2026-02-03',totalTokens:12,output:12}]})
  const report=await api.read(wire,q)
  assert.deepEqual(report.daily.map(d=>d.date),['2026-02-01',usageDay,'2026-02-03'])
  assert.equal(report.totals.tokens,172)
  assert.equal(report.totals.cost,undefined)
  assert.equal(report.sessions[0].contextTokens,31)
  assert.equal(report.sessions[0].duration,120000)
  assert.equal(report.tokensPerMinute,53)
  assert.equal(report.tools[0].count,1)
  assert.equal(report.models[0].name,'local · writer')
  assert.equal(report.providers[0].tokens,130)
  assert.equal(report.channels[1].tokens,30)
  assert.equal(report.creators[1].name,'Robin')
  assert.equal(report.p95Ms,22)
  assert.equal(report.errors,1)
  assert.ok(!JSON.stringify(report).includes('not part of a usage report'))
  const {weekdays,hours,errors}=activityByTime(report.sessions,true)
  assert.deepEqual(weekdays.slice(0,2),[30,130])
  assert.equal(hours[9],160)
  assert.equal(errors[9],1)
})

test('OpenClaw usage list combines field searches, wildcards, exact facets, pinned and recently viewed ordering with safe CSV and JSON',async()=>{
  const {api,wire}=backend()
  const report=await api.read(wire,q)
  const [a,b]=report.sessions
  const filter=(search:string)=>filterSessions(report.sessions,{...noCriteria,search},[],[],true)
  assert.deepEqual(filter('agent:ma* provider:LO* model:*ter channel:chat has:errors mintokens:130 tool:Proof*'),[a])
  assert.deepEqual(filter('key:*sample-1 fictional'),[b])
  assert.deepEqual(filter('mintokens:131'),[])
  assert.deepEqual(filter('has:errors model:read'),[])
  assert.deepEqual(filterSessions(report.sessions,{...noCriteria,list:'viewed'},[],[b.id,a.id],true),[b,a])
  assert.deepEqual(filterSessions(report.sessions,{...noCriteria,list:'pinned'},[a.id],[b.id],true),[a])
  assert.deepEqual(filterSessions(report.sessions,{...noCriteria,day:usageDay,tool:'Proofreader',model:'writer',channel:'webchat',provider:'local'},[],[],true),[a])
  for (const sort of ['tokens','cost','errors','messages','recent'] as const)
    assert.deepEqual(filterSessions(report.sessions,{...noCriteria,sort,ascending:true},[],[],true),[b,a])
  assert.match(sessionsCSV([{...a,label:'=7+5'}]),/'=7\+5/)
  assert.match(dailyCSV(report),/2026-02-02,91,9,25,5,130,0\.48,5,1,1/)
  const json=reportJSON(report,[a])
  assert.equal(JSON.parse(json).sessions.length,1)
  assert.ok(!json.includes(report.token)&&!json.includes(a.id)&&!json.includes(b.label))
})

test('OpenClaw usage handles unadvertised session methods with read permission, suppresses internal logs and expires details on disconnect',async()=>{
  const {api,wire,state,calls}=backend()
  state.unadvertised=true
  const report=await api.read(wire,q)
  const selected={profile:q.profile,id:report.sessions[0].id,token:report.token}
  const detail=await api.detail(wire,selected)
  assert.equal(detail.turns[1].cumulativeTokens,130)
  assert.deepEqual(detail.logs.map(l=>l.content),['Review these figures.','The totals match.'])
  assert.deepEqual(calls.slice(2),[
    {method:'sessions.usage.timeseries',params:{key:usageKey,agentId:'main'}},
    {method:'sessions.usage.logs',params:{key:usageKey,agentId:'main',limit:50}},
  ])
  await assert.rejects(api.detail(wire,{...selected,profile:'maple'}),/changed/)
  await assert.rejects(api.detail(wire,{...selected,id:usageKey}),/changed/)
  await assert.rejects(api.detail({...wire,epoch:'second'},selected),/changed/)
  state.grant=false
  await assert.rejects(api.read(wire,q),/permissions/)
  await assert.rejects(api.detail(wire,selected),/permissions/)
  assert.equal(calls.length,4)
  state.valid=false
  await assert.rejects(api.detail(wire,selected),/changed/)
  for(const op of ['clawAnalytics','clawUsageDetail','clawUsage'] as const) {
    assert.ok(allowsRead(op,{}))
    assert.ok(openClawOperations.has(op))
  }
})

test('OpenClaw usage rejects mismatched agents, creators, date ranges, late replies and wrong-session details',async()=>{
  const {api,wire,methods,state}=backend()
  const report=await api.read(wire,q)
  methods['sessions.usage.logs']=()=>({key:'agent:main:wrong',...reviewMessages()})
  await assert.rejects(api.detail(wire,{profile:q.profile,token:report.token,id:report.sessions[0].id}),/changed/)
  methods['sessions.usage.logs']=reviewMessages
  methods['sessions.usage.timeseries']=()=>({sessionId:'replacement',...turnStats()})
  await assert.rejects(api.detail(wire,{profile:q.profile,token:report.token,id:report.sessions[0].id}),/changed/)
  methods['sessions.usage']=()=>analyticsFixture({agentId:'maple'})
  await assert.rejects(api.read(wire,q),/different agent/)
  methods['sessions.usage']=()=>analyticsFixture()
  await assert.rejects(api.read(wire,{...q,creator:'b'}),/identity/)
  await assert.rejects(api.read(wire,{...q,range:'custom',start:'2024-02-01',end:'2024-02-02'}),/different dates/)
  methods['sessions.usage']=()=>{state.valid=false;return analyticsFixture()}
  await assert.rejects(api.read(wire,q),/changed/)
})

test('Incomplete OpenClaw usage never substitutes unfiltered costs, exports placeholder totals or reads private automation messages',async()=>{
  const {api,wire,methods,calls}=backend()
  methods['sessions.usage']=()=>{
    const data=analyticsFixture()
    return {...data,cacheStatus:{status:'warming'},sessions:[{...data.sessions[0],computing:true},{...data.sessions[1],key:'agent:main:cron:task'}]}
  }
  const report=await api.read(wire,q)
  assert.equal(report.pending,true)
  assert.equal(report.sessions[0].tokens,undefined)
  assert.equal(report.sessions[0].inspectable,false)
  assert.match(sessionsCSV(report.sessions),/writer,,,,/)
  const detail=await api.detail(wire,{profile:q.profile,id:report.sessions[1].id,token:report.token})
  assert.ok(!detail.hasLogs&&!calls.some(c=>c.method==='sessions.usage.logs'))
  methods['sessions.usage']=()=>{throw Error('Unavailable')}
  assert.equal((await api.read(wire,q)).costOnly,true)
  await assert.rejects(api.read(wire,{...q,creator:'a'}),/permissions/)
  await assert.rejects(api.read(wire,{...q,historical:true}),/permissions/)
  assert.equal(calls.filter(c=>c.method==='usage.cost').length,2)
})

test('OpenClaw daily model fallback groups equal provider labels without dropping a second provider or guessing missing costs',async()=>{
  const {api,wire,methods}=backend()
  methods['sessions.usage']=()=>({aggregates:{modelDaily:[
    {provider:'Local',model:'Ink',tokens:12,cost:0.03},
    {provider:'Local',model:'Ink',tokens:28},
    {provider:'Another',model:'Ink',tokens:8,cost:0.1},
  ]}})
  const report=await api.read(wire,q)
  assert.deepEqual(report.models.map(r=>[r.name,r.tokens,r.cost]),[['Local · Ink',40,undefined],['Another · Ink',8,0.1]])
})
