// Runs only inside the temporary gateway owned by check-openclaw.ts. View
// builders may read from the test server. They cannot launch external UI.
import assert from 'node:assert/strict'
import type { OpenClawChat } from '../electron/openClawChat'
import { clawService } from '../electron/claw'
import type { ClawTool } from '../src/shared/clawTools'

export async function checkManagement(chat: OpenClawChat, profile: string, sid: string) {
  const wire = chat.tools(profile)
  assert.ok(wire.allows('admin', ''), 'The disposable gateway did not grant management access.')
  const service = clawService(
    (id) => chat.tools(id),
    {
      approve: async () => {
        throw Error('No device approvals expected while inspecting views.')
      },
      open: async () => {
        throw Error('Test gateways must not open external links.')
      },
    },
    () => true,
  )
  try {
    const commands = await chat.commands({ profile, sid })
    if (wire.supports('commands.list')) assert.ok(commands.length, 'Missing gateway command catalog.')
    await chat.sessions({ profile, query: 'test' })
    const views: [ClawTool, string][] = [
      ['agentManager', 'agents.list'],
      ['agentFiles', 'agents.files.list'],
      ['schedules', 'cron.list'],
      ['sessionWorkspace', 'sessions.list'],
      ['activity', 'sessions.list'],
      ['usageReport', 'sessions.usage'],
      ['pairing', 'device.pair.list'],
      ['decisions', 'exec.approval.list'],
      ['questions', 'question.list'],
      ['systems', 'system.info'],
      ['projects', 'projects.list'],
      ['worktrees', 'worktrees.list'],
      ['liveWorkspace', 'terminal.list'],
      ['configuration', 'config.get'],
      ['approvals', 'exec.approvals.get'],
      ['members', 'users.list'],
      ['profile', 'users.self'],
      ['skillManager', 'skills.status'],
      ['memorySettings', 'memory.search'],
      ['memoryImport', 'migrations.memory.plan'],
      ['meetings', 'transcripts.list'],
      ['skillLibrary', 'skills.library.list'],
      ['pluginManager', 'plugins.list'],
      ['portals', 'portal.list'],
      ['channelManager', 'channels.status'],
    ]
    const failures: string[] = []
    let count = 0
    for (const [section, method] of views) {
      if (!wire.supports(method)) continue
      try {
        const { panel } = await service.run({ action: 'page', section, profile })
        assert.ok(panel?.groups.length)
        assert.equal(panel.access, 'Management access')
        count++
        const errors = panel.groups.find((g) => g.title === 'Needs attention')
        if (errors) failures.push(section + ': ' + errors.rows.map((r) => r.title).join(', '))
        await service.run({ action: 'close', page: panel.id, profile })
      } catch (error) {
        failures.push(section + ': ' + (error instanceof Error ? error.message : 'Unavailable'))
      }
    }
    assert.deepEqual(failures, [])
    assert.ok(count >= 4, 'This OpenClaw version does not expose the expected management tools.')
    console.log(
      'Verified ' +
        count +
        ' management views and ' +
        commands.length +
        ' gateway commands on the temporary server.',
    )
  } finally {
    service.clear()
  }
}

export async function checkUsage(chat:OpenClawChat,profile:string,sid:string,answer:string) {
  const wire=chat.tools(profile)
  const query={profile,allAgents:false,range:'today' as const,utc:false,historical:false}
  const analytics=chat.analytics
  let report=await analytics.read(wire,query)
  for(let attempt=0;attempt<12 && (!report.sessions.some(s=>s.key===sid&&!s.computing)||report.pending);attempt++){
    await new Promise(resolve=>setTimeout(resolve,500))
    report=await analytics.read(wire,query)
  }
  assert.ok(!report.costOnly,'OpenClaw did not return the scoped session report')
  const session=report.sessions.find(s=>s.key===sid)
  assert.ok(session,'OpenClaw usage omitted the isolated chat')
  assert.ok(session.inspectable,'OpenClaw usage did not finish indexing the isolated chat')
  assert.equal(session.agent,profile)
  const detail=await analytics.detail(wire,{profile,id:session.id,token:report.token})
  assert.ok(detail.hasSeries && detail.hasLogs)
  assert.ok(detail.turns.length)
  assert.ok(detail.logs.find(row=>row.role==='assistant'&&row.content.includes(answer)))
  const family=await analytics.read(wire,{...query,range:'30d',utc:true,allAgents:true,historical:true})
  assert.ok(family.sessions.some(s=>s.key===sid))
  const dates=await analytics.read(wire,{...query,range:'custom',start:report.start,end:report.end})
  assert.ok(dates.sessions.some(s=>s.key===sid))
  console.log('Verified scoped and historical OpenClaw usage, custom dates, turns and visible messages.')
}
