import type { ClawNeed as Need, ClawRow } from '../../src/shared/clawTools'
import { record } from '../../src/shared/identity'
import { at, dated, label, parts, rows, text, type Data } from './fields'
import { row, type Page } from './page'
import { approvalFamilies, decisionInfo, decisionRows, prefix } from './decision'
import { jobList, jobTitle, scheduleWords } from './cron'

const waiting = (d: Data) =>
  (!d.status || d.status === 'pending') &&
  (typeof d.expiresAtMs !== 'number' || d.expiresAtMs > Date.now())
const count = (n: number, one: string, many: string) => (n === 1 ? one : n + ' ' + many)

const many = (n: number) => (n > 1 ? { count: n } : {})

// Match HermesKit's OpenClawAttention. A read that is not allowed or fails adds
// nothing. Requests someone is waiting on come first, then access, then faults.
export async function needs(p: Page): Promise<Need[]> {
  const read = (method: string, grant?: Parameters<Page['can']>[1]) =>
    p.optional(method, {}, grant).catch(() => undefined)
  const [families, asked, devices, nodes, channels, backups] = await Promise.all([
    Promise.all(
      approvalFamilies.map(async (kind) => {
        const list = await read(prefix(kind) + '.approval.list', 'approvals')
        return (list ? (decisionRows(list) ?? []) : [])
          .map((item) => decisionInfo(item, kind))
          .filter((info) => !info.invalid && !info.expired)
      }),
    ),
    read('question.list', 'questions'),
    read('device.pair.list'),
    read('node.pair.list'),
    read('channels.status'),
    read('backup.status'),
  ])
  const found: Need[] = []
  const approvals = families.flat()
  if (approvals.length)
    found.push({
      title: count(approvals.length, 'Approval request', 'approval requests'),
      detail: approvals[0].command || approvals[0].title,
      open: 'decisions',
      tone: 'wait',
      ...many(approvals.length),
    })
  const questions = rows(asked?.questions ?? asked?.items)
    .map((d) => (typeof d.question === 'object' ? record(d.question) : d))
    .filter((d) => rows(d.questions).length && waiting(d))
  if (questions.length)
    found.push({
      title: count(questions.length, 'Question to answer', 'questions to answer'),
      detail: label(rows(questions[0].questions)[0], 'question', 'header'),
      open: 'questions',
      tone: 'wait',
      ...many(questions.length),
    })
  // One new phone can ask twice, as a device and as a node. Count it once.
  const asking = new Map<string, string>()
  for (const d of [...rows(devices?.pending), ...rows(nodes?.pending)]) {
    const id = label(d, 'requestId', 'id')
    const name = text(d.displayName)
    if (id) asking.set(name && d.remoteIp ? name + '|' + text(d.remoteIp) : id, name || 'New device')
  }
  if (asking.size)
    found.push({
      title: count(asking.size, 'Device wants access', 'devices want access'),
      detail: [...asking.values()].join(', '),
      open: 'pairing',
      tone: 'wait',
      ...many(asking.size),
    })
  const faulty = new Set<string>()
  for (const issue of rows(channels?.statusIssues)) {
    const id = text(issue.channel)
    if (!id || !text(issue.message) || faulty.has(id)) continue
    faulty.add(id)
    found.push({
      title: (text(record(channels?.channelLabels)[id]) || id) + ' isn’t working',
      detail: text(issue.message),
      open: 'channelManager',
      tone: 'bad',
    })
  }
  const failed = rows(backups?.targets).filter((t) => {
    const last = record(t.latest)
    return last.pushFailed === true || /^(failed|error)$/i.test(text(last.status))
  })
  if (failed.length)
    found.push({
      title: count(failed.length, 'Backup failed', 'backups failed'),
      detail: text(at(failed[0], 'latest', 'error')) || text(failed[0].target),
      open: 'systems',
      tone: 'bad',
      ...many(failed.length),
    })
  return found
}
export const needRow = (need: Need): ClawRow => ({
  ...row(need.title, need.detail),
  open: need.open,
  tone: need.tone,
})
export async function nextJobs(p: Page): Promise<ClawRow[]> {
  if (!p.can('cron.list')) return []
  const list = await jobList(p.call.bind(p))
  return list
    .map((job) => ({ job, next: Number(record(job.state).nextRunAtMs) || 0 }))
    .filter(({ job, next }) => job.enabled !== false && next > Date.now())
    .sort((a, b) => a.next - b.next)
    .slice(0, 3)
    .map(({ job, next }) => ({
      ...row(jobTitle(job), parts(dated('Next', next), scheduleWords(job.schedule))),
      open: 'schedules' as const,
    }))
}
