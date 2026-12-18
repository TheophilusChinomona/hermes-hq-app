import type {Data} from '../../electron/claw/fields'

export const usageKey='agent:main:proof'
export const usageDay='2026-02-02'
export function sessionStats(n=0) {
  const first=n===0
  return {
    agentId:'main',sessionId:'fiction-'+n,key:first?usageKey:'agent:main:sample-'+n,
    label:first?'Annual almanac':'Fictional volume '+n,model:first?'writer':'reader',
    modelProvider:first?'local':'studio',channel:first?'webchat':'books',creatorKey:first?'a':'b',
    contextWeight:{systemPrompt:{chars:44},tools:{listChars:20,schemaChars:12},skills:{promptChars:8},
      injectedWorkspaceFiles:[{injectedChars:40},{injectionStatus:'native_unverified',injectedChars:400}]},
    usage:{
      input:first?91:26,output:first?9:4,cacheRead:first?25:0,cacheWrite:first?5:0,
      totalCost:first?0.48:0.02,messageCounts:{total:first?5:2,errors:first?1:0},
      toolUsage:{totalCalls:1,tools:[{name:first?'Proofreader':'Covers',count:1}]},
      durationMs:first?120000:60000,
      lastActivity:Date.parse((first?'2026-02-02':'2026-02-01')+'T09:01:00Z'),
      dailyBreakdown:[{date:first?usageDay:'2026-02-01'}],
    },
    internalAuth:'not part of a usage report',
  }
}
export function analyticsFixture(q:Data={}) {
  const sessions=[sessionStats(),sessionStats(1)].filter(s=>!q.creatorKey||s.creatorKey===q.creatorKey)
    .map(s=>q.agentId==='maple'?{...s,key:s.key.replace('main','maple'),agentId:'maple',label:'Maple · '+s.label}:s)
  const days=sessions.map(s=>({
    date:s.usage.dailyBreakdown[0].date,messages:s.usage.messageCounts.total,errors:s.usage.messageCounts.errors,toolCalls:1,
    input:s.usage.input,output:s.usage.output,cacheRead:s.usage.cacheRead,cacheWrite:s.usage.cacheWrite,totalCost:s.usage.totalCost,
  }))
  const tokens=days.reduce((n,d)=>n+d.input+d.output+d.cacheRead+d.cacheWrite,0)
  const creatorOptions=[{key:'a',actor:{label:'Alice'}},{key:'b',actor:{label:'Robin'}}]
  return {
    startDate:q.startDate??'2026-01-05',endDate:q.endDate??usageDay,
    creatorOptions,sessions,aggregates:{
      sessionCount:sessions.length,daily:days,
      messages:{total:days.reduce((n,r)=>n+r.messages,0),user:sessions.length,assistant:sessions.length,errors:days.reduce((n,r)=>n+r.errors,0)},
      tools:{totalCalls:sessions.length,uniqueTools:sessions.length,tools:sessions.flatMap(s=>s.usage.toolUsage.tools)},
      latency:{avgMs:13.5,p95Ms:22},
      byAgent:[{agentId:q.agentId||'main',totals:{totalTokens:tokens}}],
      byModel:sessions.map(s=>({model:s.model,provider:s.modelProvider,totals:s.usage})),
      byProvider:sessions.map(s=>({provider:s.modelProvider,totals:s.usage})),
      byChannel:sessions.map(s=>({channel:s.channel,totals:s.usage})),
      byCreator:sessions.map(s=>({...creatorOptions.find(c=>c.key===s.creatorKey),sessionCount:1,totals:s.usage})),
    },
    cacheStatus:{status:'ready'},internalAuth:'not part of a usage report',
  }
}
export function turnStats() {
  return {points:[{totalTokens:70,cost:0.3},{input:49,output:11,cumulativeTokens:130,cost:0.18}]}
}
export function reviewMessages() {
  return {logs:[
    {role:'user',content:'Review these figures.'},
    {role:'assistant',content:'DO_NOT_RENDER',type:'analysis'},
    {role:'assistant',content:'DO_NOT_RENDER',display_content:''},
    {role:'system',content:'DO_NOT_RENDER'},
    {role:'assistant',content:'DO_NOT_RENDER',display_content:'The totals match.'},
  ]}
}
