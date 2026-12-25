import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { record, string } from '../../src/shared/identity'
import {
  at,
  date,
  label,
  longField,
  parts,
  pretty,
  rows,
  safe,
  text,
  textField,
  type Data,
  type Values,
  chip,
  sentence,
} from './fields'
import { body, row, screen, type Page } from './page'
import { optionalConfig, patch } from './config'
import { sessionOf } from './sessions'

// Bound the work for very long generated skills. Preserve common outer lines,
// and show whole changed blocks when the middle would need too large a matrix.
export function compareSkill(before: string, after: string) {
  if (before === after) return 'No changes.'
  const old = before.split(/\r?\n/),
    next = after.split(/\r?\n/)
  let lead = 0,
    end = 0
  while (lead < Math.min(old.length, next.length) && old[lead] === next[lead]) lead++
  while (
    end < Math.min(old.length, next.length) - lead &&
    old[old.length - end - 1] === next[next.length - end - 1]
  )
    end++
  const a = old.slice(lead, old.length - end),
    b = next.slice(lead, next.length - end)
  const out = old.slice(Math.max(0, lead - 3), lead).map((s) => '  ' + s)
  const n = b.length + 1
  if ((a.length + 1) * n > 1500000 || !b.length || !a.length) {
    for (const line of a) out.push('- ' + line)
    for (const line of b) out.push('+ ' + line)
  } else {
    const table = new Uint32Array((a.length + 1) * n)
    for (let i = a.length - 1; i >= 0; i--)
      for (let j = b.length - 1; j >= 0; j--) {
        const k = i * n + j
        table[k] = a[i] === b[j] ? 1 + table[k + n + 1] : Math.max(table[k + n], table[k + 1])
      }
    let i = 0,
      j = 0
    while (i < a.length || j < b.length) {
      const k = i * n + j
      if (i < a.length && j < b.length && a[i] === b[j]) {
        out.push('  ' + a[i++])
        j++
      } else if (j === b.length || (i < a.length && table[k + n] >= table[k + 1])) out.push('- ' + a[i++])
      else out.push('+ ' + b[j++])
    }
  }
  return [...out, ...old.slice(old.length - end, old.length - end + 3).map((s) => '  ' + s)].join('\n')
}
const max = 128000
const editable = (s: string) => s === safe(s, max) && !/__openclaw_redacted__|\[redacted\]/i.test(s)
const skillText = (content = '') =>
  longField('content', 'SKILL.md', content, false, 'Review all instructions before sharing this draft.', max)
const purpose = (v: Values) => ({
  ...(v.goal ? { goal: v.goal } : {}),
  ...(v.evidence ? { evidence: v.evidence } : {}),
})
const why = [longField('goal', 'Goal', '', true), longField('evidence', 'Evidence', '', true)]
const learningPrompt =
  'Review my recent conversations for repeated workflows, conventions and instructions. Suggest up to three reusable OpenClaw skills. Wait for my confirmation before creating a Skill Workshop proposal for the strongest candidate.'
function propose(skill: Data) {
  const name = text(skill.name)
  return screen(name, async (p) => {
    const agentId = p.profile
    const current = await p.call('skills.workshop.read', { agentId, name })
    if (current.name && current.name !== name) throw Error('Open the current skill again.')
    const content = string(current.content)
    p.group('Installed instructions', [
      body(
        name,
        content,
        editable(content) &&
          p.operation(
            'Propose changes',
            'skills.proposals.update',
            [
              textField('description', 'Description', current.description ?? skill.description, true),
              skillText(content),
              ...why,
            ],
            'Create an update proposal for ' + name + '. The installed skill stays unchanged.',
            (v) => ({
              agentId,
              skillName: name,
              content: v.content,
              ...(v.description ? { description: v.description } : {}),
              ...purpose(v),
            }),
            { done: () => ({ notice: 'Update proposed.', next: 'back' }) },
          ),
      ),
    ])
  })
}
function proposal(known: Data) {
  const proposalId = text(known.id),
    title = label(known, 'title', 'skillName', 'id')
  return screen(title, async (p) => {
    const agentId = p.profile
    const params = { agentId, proposalId }
    const inspect = () => p.call('skills.proposals.inspect', params)
    const data = await inspect()
    const current = record(data.record)
    if (current.id && current.id !== proposalId) throw Error('The proposal changed. Open it again.')
    const currentSkillName = text(current.skillName)
    const knownSkillName = text(known.skillName)
    const skillName = currentSkillName || knownSkillName
    const nameMismatch = !!currentSkillName && !!knownSkillName && currentSkillName !== knownSkillName
    const hash = text(data.revisionHash ?? current.revisionHash ?? known.revisionHash)
    const status = text(current.status ?? known.status) || 'pending'
    const degraded = text(current.degradedState ?? known.degradedState)
    const pending = !!hash && status === 'pending' && !degraded
    const content = string(data.content)
    const parseSupportFiles = (raw: unknown) => {
      const list = Array.isArray(raw) ? rows(raw) : []
      const valid =
        raw === undefined ||
        (Array.isArray(raw) &&
          list.length === raw.length &&
          raw.every((item) => item !== null && typeof item === 'object' && !Array.isArray(item)) &&
          list.every(
            (f) =>
              typeof f.path === 'string' &&
              !!f.path.trim() &&
              typeof f.content === 'string' &&
              editable(f.content),
          ))
      return { files: list, valid }
    }
    const parseKind = (item: Data, ref: Data) => {
      const itemKind = item.kind === undefined ? undefined : text(item.kind)
      const refKind = ref.kind === undefined ? undefined : text(ref.kind)
      const mismatch = itemKind !== undefined && refKind !== undefined && itemKind !== refKind
      const rawKind = itemKind ?? refKind
      const isCreate = !mismatch && rawKind === 'create'
      const isUpdate = !mismatch && (rawKind === 'update' || rawKind === undefined)
      return { isCreate, isUpdate, valid: isCreate || isUpdate }
    }
    const fieldState = (obj: Data, key: string) =>
      Object.hasOwn(obj, key) ? { present: true, value: obj[key] } : { present: false, value: undefined }
    const sameField = (a: Data, b: Data, key: string) =>
      isDeepStrictEqual(fieldState(a, key), fieldState(b, key))
    const rawFiles = data.supportFiles
    const { files, valid: validSupportFiles } = parseSupportFiles(rawFiles)
    const visible = !!content && editable(content) && validSupportFiles
    const scan = record(current.scan)
    const base = { ...params, expectedRevisionHash: hash }
    const { isCreate, isUpdate, valid: knownKindValid } = parseKind(current, known)
    const loadCurrent = async (forApply = false) => {
      const latest = await inspect()
      const item = record(latest.record)
      if (
        (item.id && item.id !== proposalId) ||
        hash !== text(latest.revisionHash ?? item.revisionHash) ||
        (item.status && item.status !== 'pending') ||
        item.degradedState
      )
        throw Error('The proposal changed. Refresh and review the latest revision.')
      if (forApply) {
        const latestSkillName = text(item.skillName) || knownSkillName
        const latestNameMismatch =
          !!text(item.skillName) && !!knownSkillName && text(item.skillName) !== knownSkillName
        const latestKind = parseKind(item, known)
        const latestFiles = parseSupportFiles(latest.supportFiles)
        const latestContent = string(latest.content)
        if (
          !sameField(data, latest, 'record') ||
          !sameField(data, latest, 'revisionHash') ||
          !latestContent ||
          !editable(latestContent) ||
          latestContent !== content ||
          !latestFiles.valid ||
          !sameField(data, latest, 'supportFiles') ||
          !latestKind.valid ||
          latestKind.isCreate !== isCreate ||
          latestKind.isUpdate !== isUpdate ||
          latestNameMismatch ||
          latestSkillName !== skillName
        )
          throw Error('The proposal changed. Refresh and review the latest revision.')
      }
    }
    let previous: string | undefined
    let previousName: { present: boolean; value: unknown } | undefined
    if (isUpdate && skillName && !nameMismatch)
      await p.part('Current skill', async () => {
        const result = await p.optional('skills.workshop.read', { agentId, name: skillName })
        if (result && (!result.name || result.name === skillName) && typeof result.content === 'string') {
          previous = result.content
          previousName = fieldState(result, 'name')
        }
      })
    const baselineReady =
      knownKindValid && !nameMismatch && (isCreate || (!!skillName && previous !== undefined))
    const origin = text(at(current, 'origin', 'sessionKey'))
    const originHere = sessionOf(origin, p.profile)
    p.group('Proposal', [
      { ...row(
        title,
        parts(
          skillName,
          known.description,
          hash.slice(0, 12),
          degraded,
          date(current.updatedAt ?? known.updatedAt),
        ),
      ), status: chip(status) },
      !!current.goal && body('Goal', string(current.goal)),
      !!current.evidence && body('Evidence', string(current.evidence)),
      row(
        'Security scan',
        parts(
          scan.state ?? known.scanState ?? 'Pending',
          scan.critical ? text(scan.critical) + ' critical' : '',
          scan.warn ? text(scan.warn) + ' warnings' : '',
        ),
      ),
      !!scan.findings && body('Findings', pretty(scan.findings)),
      ...rows(at(current, 'evaluation', 'outcomes')).map((item) =>
        row(
          parts(item.evaluatorId, item.status),
          parts(
            at(item, 'result', 'decision'),
            at(item, 'result', 'summary'),
            at(item, 'result', 'decisionReason'),
            item.error,
          ),
        ),
      ),
      previous !== undefined && body('Changes from installed skill', compareSkill(previous, content)),
      body('Proposed SKILL.md', content || 'The gateway did not return this draft.'),
      rawFiles !== undefined &&
        !Array.isArray(rawFiles) &&
        body('Support files', 'The gateway returned invalid support file data.'),
      ...files.map((f) =>
        body(
          text(f.path),
          typeof f.content === 'string' ? f.content : 'The gateway did not return this support file.',
        ),
      ),
    ])
    if (pending)
      p.group('Review changes', [
        row(
          'Decision',
          !visible
            ? 'Review the full draft on the gateway. Some content is hidden.'
            : !knownKindValid || nameMismatch
              ? 'This proposal kind or target skill could not be verified. Review it on the gateway.'
              : !skillName
                ? 'The gateway did not identify the target skill. Review it on the gateway.'
                : !baselineReady
                  ? 'Could not load the installed skill to compare changes. Refresh before applying.'
                  : 'Only this revision can be applied.',
          visible &&
            baselineReady &&
            p.edit(
              'Apply proposal',
              'skills.proposals.apply',
              [],
              'Replace the installed skill with ' +
                title +
                ' · ' +
                hash +
                '. Check the instructions, support files and security findings before applying.',
              async () => {
                await loadCurrent(true)
                if (isUpdate) {
                  const installed = await p.call('skills.workshop.read', { agentId, name: skillName })
                  if (
                    previous === undefined ||
                    !previousName ||
                    !isDeepStrictEqual(fieldState(installed, 'name'), previousName) ||
                    (installed.name && installed.name !== skillName) ||
                    typeof installed.content !== 'string' ||
                    installed.content !== previous
                  )
                    throw Error('The installed skill changed. Refresh and compare both versions.')
                }
                await p.call('skills.proposals.apply', base, 'admin', 35000)
                return { notice: 'Proposal applied.', next: 'back' }
              },
              {
                danger: true,
                summarize: () => [
                  [
                    'Security scan',
                    parts(
                      scan.state ?? known.scanState ?? 'Pending',
                      scan.critical ? text(scan.critical) + ' critical' : '',
                    ),
                  ],
                ],
              },
            ),
          p.operation(
            'Evaluate proposal',
            'skills.proposals.evaluate',
            [],
            'Run the configured evaluators on ' + title + '.',
            base,
            { sensitive: true, done: 'Evaluation requested.' },
          ),
          ...(['reject', 'quarantine'] as const).map((action) =>
            p.operation(
              action === 'reject' ? 'Reject proposal' : 'Quarantine proposal',
              'skills.proposals.' + action,
              [longField('reason', 'Reason', '', true)],
              'Mark ' + title + ' as ' + (action === 'reject' ? 'rejected.' : 'quarantined.'),
              (v) => ({ ...base, ...(v.reason ? { reason: v.reason } : {}) }),
              { danger: true, done: () => ({ notice: 'Proposal updated.', next: 'back' }) },
            ),
          ),
        ),
        row(
          'Revisions',
          originHere
            ? 'Send feedback to the original conversation.'
            : 'Revision requests start a new Workshop conversation.',
          visible &&
            p.operation(
              'Edit draft',
              'skills.proposals.revise',
              [skillText(content)],
              'Save a revised proposal for ' + skillName + '.',
              (v) => ({ ...base, content: v.content }),
              { done: 'Draft revised.' },
            ),
          (originHere || p.can('sessions.create', 'write')) &&
            p.edit(
              'Request revision',
              'skills.proposals.requestRevision',
              [longField('instructions', 'Instructions', '', false, 'Describe the changes you want.', 32768)],
              'Ask ' +
                agentId +
                ' to revise ' +
                title +
                (originHere ? ' in ' + origin + '.' : ' in a new Workshop conversation.'),
              async (v) => {
                await loadCurrent()
                let sessionKey = origin
                if (!originHere) {
                  const created = await p.call(
                    'sessions.create',
                    { agentId, displayName: 'Skill Workshop · ' + skillName, idempotencyKey: randomUUID() },
                    'write',
                  )
                  sessionKey = label(created, 'key', 'sessionKey')
                }
                if (!sessionOf(sessionKey, agentId))
                  throw Error('The gateway did not provide a conversation for this agent.')
                await p.call(
                  'skills.proposals.requestRevision',
                  { ...base, instructions: v.instructions, sessionKey, idempotencyKey: randomUUID() },
                  'admin',
                  35000,
                )
                return 'Revision requested for ' + skillName + '.'
              },
              { sensitive: true },
            ),
        ),
      ])
    await p.part('Proposal history', async () => {
      const events = await p.optional('skills.proposals.events.list', params)
      p.group(
        'History',
        rows(events?.events).map((e) =>
          row(
            parts(e.sequence, e.type),
            parts(
              at(e, 'actor', 'type'),
              at(e, 'actor', 'id'),
              at(e, 'payload', 'reason'),
              date(e.ts ?? e.createdAt),
            ),
          ),
        ),
      )
    })
  })
}
export async function workshop(p: Page) {
  const agentId = p.profile
  const base = await optionalConfig(p)
  const learning = at(base?.value, 'skills', 'workshop', 'autonomous', 'mode') !== 'off'
  p.group('Skill Workshop', [
    row(
      'Proposals',
      'Skills this agent wrote or wants to change, ready for you to check.',
      p.operation(
        'New proposal',
        'skills.proposals.create',
        [textField('name', 'Skill name'), textField('description', 'Description'), skillText(), ...why],
        'Submit a new skill for review by ' + agentId + '.',
        (v) => ({ agentId, name: v.name, description: v.description, content: v.content, ...purpose(v) }),
        { done: 'Proposal submitted.' },
      ),
      p.operation(
        'Learn from conversations',
        'sessions.create',
        [],
        'Start a new conversation with ' +
          agentId +
          ' and ask it to review recent chats. This may use model credits.',
        {
          agentId,
          displayName: 'Skill Workshop · Learn from conversations',
          message: learningPrompt,
          idempotencyKey: randomUUID(),
        },
        {
          grant: 'write',
          sensitive: true,
          summarize: () => [['Message', learningPrompt]],
          done: () => 'Started a Skill Workshop conversation.',
        },
      ),
    ),
    !!base &&
      { ...row(
        'Automatic learning',
        parts(
          'Turns what worked in conversations into proposals.',
          at(base.value, 'cron', 'enabled') === false ? 'Scheduled jobs are disabled on the gateway.' : '',
        ),
        patch(
          p,
          base,
          learning ? 'Pause learning' : 'Enable learning',
          'Change whether the gateway automatically learns from conversations.',
          [],
          () => ({ skills: { workshop: { autonomous: { mode: learning ? 'off' : 'auto' } } } }),
          undefined,
          true,
        ),
      ), status: chip(learning ? 'on' : 'off') },
  ])
  const d = await p.optional('skills.proposals.list', { agentId })
  const items = rows(d?.proposals).filter((r) => r.id)
  for (const pending of [true, false]) {
    p.group(
      pending ? 'Waiting for review' : 'Earlier proposals',
      items
        .filter((item) => ((item.status || 'pending') === 'pending') === pending)
        .map((item) => {
          const title = label(item, 'title', 'skillName', 'id')
          return { ...row(
            title,
            parts(item.description, item.scanState && 'Scan: ' + sentence(item.scanState).toLowerCase(), item.degradedState),
            p.can('skills.proposals.inspect') && p.link('Review ' + title, proposal(item)),
          ), status: chip(item.status || 'pending') }
        }),
    )
  }
  p.group(
    'Installed skills',
    rows(d?.installedSkills).map((skill) =>
      row(
        text(skill.name),
        text(skill.description),
        p.can('skills.workshop.read') && p.link('Read ' + skill.name, propose(skill)),
      ),
    ),
  )
}
