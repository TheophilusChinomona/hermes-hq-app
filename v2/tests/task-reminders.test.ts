import test from 'node:test'
import assert from 'node:assert/strict'
import { planReminders, readReceipts, reminderLife } from '../src/shared/taskReminders'

const now = Date.parse('2026-06-10T14:00:00Z')
const row = { id: 'a', title: 'Private task', due: '2026-06-10', alert: null }
const zone = 'America/Chicago'
test('scheduled reminders recheck at the exact deadline, honor zone changes and retain no titles', () => {
  const morning = planReminders([row], [], zone, now - 1600)
  assert.equal(morning.delay, 1600)
  assert.deepEqual(morning.send, [])
  const at = planReminders([row], [], zone, now)
  assert.equal(at.send[0].at, now)
  const prior = readReceipts(JSON.stringify([[row.id, now, false, row.title], ['broken'], {}]))
  assert.doesNotMatch(JSON.stringify(prior), /Private/)
  assert.equal(planReminders([row], prior, zone, now).send.length, 0)
  const shifted = planReminders([row], prior, 'America/Denver', now)
  assert.deepEqual([...shifted.clear], ['a'])
  assert.equal(shifted.send.length, 0)
  assert.equal(planReminders([row], shifted.keep, 'America/Denver', now + 3600000).send.length, 1)
})
test('complete, reopen, reload and duplicate wake events do not alert twice for one due time', () => {
  const complete = planReminders([], [['a', now]], zone, now + 200)
  assert.deepEqual([...complete.clear], ['a'])
  const reopening = planReminders([row], readReceipts(JSON.stringify(complete.keep)), zone, now + 400)
  assert.equal(reopening.send.length, 0)
  assert.equal(reopening.clear.size, 0)
  assert.equal(planReminders([row], [], zone, now + 91000).send.length, 0)
  const expired = planReminders([row], [['a', now]], zone, now + reminderLife)
  assert.equal(expired.keep.length, 0)
  assert.deepEqual([...expired.clear], ['a'])
})
test('pending alerts stay bounded across repeated refreshes and a changed time can replace the original', () => {
  const tasks = Array.from({ length: 80 }, (_, i) => ({ ...row, id: 't' + i }))
  const first = planReminders(tasks, [], zone, now)
  assert.equal(first.send.length, 60)
  assert.equal(
    planReminders(
      tasks,
      first.send.map((t) => [t.id, t.at]),
      zone,
      now,
    ).send.length,
    0,
  )
  const later = planReminders(
    [...tasks, { ...row, due: new Date(now + 5000).toISOString() }],
    first.send.map((t) => [t.id, t.at]),
    zone,
    now + 5000,
  )
  assert.equal(later.clear.size, 1)
  assert.deepEqual(
    later.send.map((t) => t.id),
    ['a'],
  )
  assert.equal(later.keep.filter(([, , withdrawn]) => !withdrawn).length, 59)
  const other = planReminders(
    [{ ...row, due: new Date(now + 5000).toISOString() }],
    [['a', now]],
    zone,
    now + 5000,
  )
  assert.deepEqual([...other.clear], ['a'])
  assert.equal(other.send[0].at, now + 5000)
})

test('quit handoff reschedules the earliest sixty deadlines, withdraws edits and never writes titles to disk',async()=>{
 const {QuitReminders,reminderKey}=await import('../electron/quitReminders')
 const {mkdtempSync,readFileSync,rmSync}=await import('node:fs')
 const {join}=await import('node:path')
 const {tmpdir}=await import('node:os')
 const dir=mkdtempSync(join(tmpdir(),'hq-reminder-'))
 try{
  const file=join(dir,'receipts')
  const calls:{keep:string[],schedule:{key:string;body:string;at:number}[]}[]=[]
  const driver={async syncTasks(json:string){const batch=JSON.parse(json);calls.push(batch);return batch.schedule.map((d:{key:string})=>d.key)}}
  const run=new QuitReminders(driver,file)
  const later=Date.now()+100000
  const rows=Array.from({length:70},(_,i)=>({id:'task-'+i,title:'Private sample',at:later+i}))
  await run.refresh(rows)
  await run.refresh(rows.slice(1))
  await run.quit()
  const batch=calls.at(-1)!
  assert.equal(batch.schedule.length,60)
  assert.equal(batch.schedule[0].key,reminderKey(rows[1]))
  assert.doesNotMatch(readFileSync(file,'utf8'),/Private sample|task-/)
  const next=new QuitReminders(driver,file)
  await next.refresh([])
  await next.quit()
  assert.deepEqual(calls.at(-1),{keep:[],schedule:[]})
 }finally{rmSync(dir,{recursive:true,force:true})}
})

test('reopening before the deadline gives delivery back to the window, including after an interrupted close', async t => {
  const { QuitReminders, reminderKey } = await import('../electron/quitReminders')
  const { mkdtempSync, readFileSync, rmSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const dir = mkdtempSync(join(tmpdir(), 'hq-handoff-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  let time = now
  t.mock.method(Date, 'now', () => time)
  const file = join(dir, 'scheduled')
  const task = { id: 'pending', title: 'Private draft', at: now + 60000 }
  const key = reminderKey(task)
  const calls: number[] = []
  let release!: () => void
  const blocked = new Promise<void>(done => { release = done })
  const driver = {
    async syncTasks(input: string) {
      const batch = JSON.parse(input)
      calls.push(batch.schedule.length)
      if (!batch.schedule.length) return []
      await blocked
      return [key, 'unrequested']
    },
  }
  const reminders = new QuitReminders(driver, file)
  await reminders.refresh([task])
  const closing = reminders.suspend()
  const reopened = reminders.refresh([task])
  release()
  await closing
  assert.deepEqual(await reopened, [])
  assert.deepEqual(calls, [0, 1, 0])
  assert.equal(reminders.accepts(key), false)
  await reminders.suspend()
  await reminders.quit()
  assert.deepEqual(calls, [0, 1, 0, 1])
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), [key])
  const restarted = new QuitReminders(driver, file)
  assert.equal(restarted.accepts(key), true)
  await restarted.refresh([task])
  assert.equal(restarted.accepts(key), false)
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), [])
  time = task.at
  assert.deepEqual(await restarted.refresh([task]), [])
  await restarted.quit()
})

test('closing the window schedules the earliest 60 unique tasks, and a real due alert is not repeated', async t => {
  const { QuitReminders, reminderKey } = await import('../electron/quitReminders')
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const dir = mkdtempSync(join(tmpdir(), 'hq-handoff-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  let time = now
  t.mock.method(Date, 'now', () => time)
  const rows = Array.from({ length: 90 }, (_, i) => ({ id: 'job-' + i, title: '', at: now + (i + 1) * 10000 }))
  const queued: string[][] = []
  const reminders = new QuitReminders({
    async syncTasks(input) {
      const keys = JSON.parse(input).schedule.map((row: { key: string }) => row.key)
      queued.push(keys)
      return keys
    },
  }, join(dir, 'scheduled'))
  await reminders.refresh([...rows].reverse().concat(rows[0]))
  await reminders.suspend()
  assert.deepEqual(queued.at(-1), rows.slice(0, 60).map(reminderKey))
  time = rows[0].at + 5000
  const key = reminderKey(rows[0])
  assert.deepEqual(reminders.resolve(key), { ready: false })
  assert.deepEqual(await reminders.refresh(rows), [rows[0].id])
  assert.deepEqual(reminders.resolve(key), { ready: true, task: rows[0].id })
  assert.deepEqual(reminders.resolve(key), { ready: true })
  await reminders.refresh([])
  await reminders.quit()
  assert.deepEqual(queued.at(-1), [])
})
