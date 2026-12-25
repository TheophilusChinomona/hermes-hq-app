import assert from 'node:assert/strict'
import test from 'node:test'
import {allowsRead,allowsQuery} from '../src/shared/readOnly'
import {allowedMethods,type Ops,type RpcName} from '../src/shared/types'

test('gateway browsing cannot silently issue a write or acquire a new write path',()=>{
  for(const a of ['send','sendGroup','answer','answerCard','dismissQuestionCard','edit','configure','sessionAction','branch','taskUpdate','terminalOpen','screenOpen','agentUpdate','agentRun','providerKey','sessionControl','unclassified'] as const)
    assert.equal(allowsRead(a as keyof Ops,{}),false,a)
  for(const field of ['create','newBoard','manage'])assert.equal(allowsRead('agentBoard',{[field]:{}}),false)
  assert.equal(allowsRead('agentBoard',{board:'Example'}),true)
  assert.equal(allowsRead('agentMemory',{edit:{}}),false)
  assert.equal(allowsRead('tiles',{action:'list'}),true)
  assert.equal(allowsRead('tiles',{action:'move'}),false)
  assert.equal(allowsRead('tileVersions',{action:'restore'}),false)
  assert.equal(allowsRead('roster',{start:true}),false)
  assert.equal(allowsRead('open',{connect:'start'}),false)
  for(const name of allowedMethods.filter(m=>/\.(interrupt|read$|kill|start|stop|cancel|react|approve|steer|steer_queued|create|archive|rename|connect|update)$/.test(m)&&m!=='session.control.read'))
    assert.equal(allowsQuery(name,{}),false,name)
  // Reading aloud, its language and the microphone's status stay on this Mac.
  for (const op of ['macSpeech', 'textLanguage', 'speechLanguages', 'microphoneAccess'] as const) assert.ok(allowsRead(op, {}), op)
  assert.ok(allowsQuery('projects.tree',{preview_limit:1}))
  assert.ok(allowsQuery('cron.manage',{action:'list'}))
  assert.ok(!allowsQuery('cron.manage',{action:'run'}))
  assert.ok(!allowsQuery('example.unclassified' as RpcName,{}))
})
