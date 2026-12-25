import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { record } from '../../src/shared/identity'
import {
  at,
  checklist,
  chip,
  count,
  label,
  parts,
  rows,
  selected,
  some,
  strings,
  text,
  textField,
  toggle,
  type Data,
  type Values,
} from './fields'
import { body, row, screen, type Page } from './page'

const planMethod = 'migrations.memory.plan'
const importMethod = 'migrations.memory.apply'
const previewMethod = 'memory.sessionBackfill.preview'
const runMethod = 'memory.sessionBackfill.apply'
const rollbackMethod = 'memory.sessionBackfill.rollback'
function status(d: Data) {
  return text(d.status).toLowerCase()
}
function eligible(d: Data, overwrite: boolean) {
  return !!text(d.id) && (status(d) === 'planned' || (overwrite && status(d) === 'conflict'))
}
function fileTitle(d: Data) {
  return label(record(d.details), 'relativePath', 'sourceLabel') || label(d, 'source', 'id')
}
function collection(d: Data) {
  return label(record(d.details), 'collectionLabel', 'sourceLabel', 'collectionId') || 'Files'
}
function uniqueItems(provider: Data) {
  const seen = new Set<string>()
  return (Array.isArray(provider.items) ? provider.items.map(record) : []).filter((item) => {
    const id = text(item.id)
    if (!id || seen.has(id)) return false
    seen.add(id)
    return true
  })
}
const fetchPlan = (p: Page, overwrite: boolean) =>
  p.call(planMethod, { agentId: p.profile, ...(overwrite ? { overwrite: true } : {}) }, 'admin', 30000)
function outcome(data: Data) {
  const summary = record(data.summary)
  return screen('Import report', (page) => {
    page.group('Import report', [
      row(
        count(summary.migrated, 'file') + ' imported',
        parts(
          some(summary.conflicts, 'conflict'),
          Number(summary.skipped) > 0 ? text(summary.skipped) + ' skipped' : '',
          some(summary.errors, 'error'),
        ),
      ),
      !!data.reportDir && row('Report directory', text(data.reportDir)),
      !!data.backupPath && row('Backup', text(data.backupPath)),
      ...strings(data.warnings).map((w) => row('Warning', w)),
    ])
    page.group(
      'Files',
      rows(data.items).map((d) =>
        ({ ...row(
          fileTitle(d),
          parts(
            d.message ?? d.reason,
            at(d, 'details', 'backupPath'),
            at(d, 'details', 'recoveryPath'),
            at(d, 'details', 'recoveryRecordPath'),
          ),
        ), status: chip(d.status) }),
      ),
    )
  })
}
function importAction(p: Page, provider: Data, items: Data[], overwrite: boolean, range = '') {
  const providerId = text(provider.providerId)
  const planFingerprint = text(provider.planFingerprint)
  if (!planFingerprint || !items.length) return
  const field = checklist(
    'files',
    'Files to import',
    items.map((item) => ({
      group: collection(item),
      label: fileTitle(item),
      detail: parts(
        status(item) === 'conflict' ? 'Replaces existing content' : 'New',
        item.target,
        item.reason ?? item.message,
      ),
    })),
    items.map((_, i) => i),
  )
  const retries = new Map<string, string>()
  return p.edit(
    'Import files' + range,
    importMethod,
    [field],
    'Import the selected files from ' +
      label(provider, 'label', 'providerId') +
      ' into ' +
      p.profile +
      '. ' +
      (overwrite ? 'Selected conflicts replace existing files.' : 'Existing files will be kept.'),
    async (v) => {
      const chosen = selected(field, v.files).map((i) => items[i])
      const latest = await fetchPlan(p, overwrite)
      const source = rows(latest.providers).find((r) => r.providerId === providerId)
      const eligibleNow = new Map(
        uniqueItems(source || {})
          .filter((d) => eligible(d, overwrite))
          .map((d) => [d.id, d]),
      )
      if (
        !source ||
        source.planFingerprint !== planFingerprint ||
        chosen.some((item) => !isDeepStrictEqual(item, eligibleNow.get(item.id)))
      )
        throw Error('The import plan changed. Refresh and check the affected files again.')
      const itemIds = chosen.map((r) => text(r.id))
      const key = JSON.stringify(itemIds)
      if (!retries.has(key)) retries.set(key, randomUUID())
      const result = await p.call(
        importMethod,
        {
          agentId: p.profile,
          providerId,
          planFingerprint,
          itemIds,
          idempotencyKey: retries.get(key),
          ...(overwrite ? { overwrite: true } : {}),
        },
        'admin',
        120000,
      )
      const attention =
        Number(at(result, 'summary', 'conflicts') || 0) + Number(at(result, 'summary', 'errors') || 0)
      return {
        notice: attention
          ? 'Some files need attention. Check the recovery paths below.'
          : 'Review the import results.',
        next: outcome(result),
        replace: true,
      }
    },
    { sensitive: true, danger: overwrite },
  )
}
function planView(overwrite: boolean) {
  return screen('Import plan', async (p) => {
    const data = await fetchPlan(p, overwrite)
    const providers = rows(data.providers).filter((item) => item.providerId)
    p.group('Destination', [
      row(
        text(data.workspace) || p.profile,
        overwrite ? 'Selected conflicts will be replaced.' : 'Existing files will be kept.',
      ),
      !providers.length && row('No import sources found'),
    ])
    for (const provider of providers) {
      const items = uniqueItems(provider)
      const files = items.filter((item) => eligible(item, overwrite))
      const actions = []
      for (let i = 0; i < files.length; i += 500) {
        const end = Math.min(i + 500, files.length)
        actions.push(
          importAction(
            p,
            provider,
            files.slice(i, end),
            overwrite,
            files.length > 500 ? ' ' + (i + 1) + '–' + end : '',
          ),
        )
      }
      p.group(label(provider, 'label', 'providerId'), [
        row(
          files.length + ' of ' + items.length + ' available',
          parts(
            provider.description,
            provider.source,
            provider.target,
            provider.confidence,
            provider.error,
            files.length && !provider.planFingerprint
              ? 'Missing import revision. Refresh before importing.'
              : '',
          ),
          ...actions,
        ),
        ...strings(provider.warnings).map((w) => row('Warning', w)),
        ...items
          .filter((d) => !eligible(d, overwrite))
          .map((d) => row(fileTitle(d), parts(collection(d), status(d), d.message ?? d.reason))),
      ])
    }
  })
}
const amount = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0
export function period(v: Values) {
  for (const day of [v.from, v.to]) {
    if (!day) continue
    if (
      !/^\d{4}-\d\d-\d\d$/.test(day) ||
      !Number.isFinite(Date.parse(day)) ||
      new Date(day).toISOString().slice(0, 10) !== day
    )
      throw Error('Enter dates as YYYY-MM-DD.')
  }
  if (v.from && v.to && v.from > v.to) throw Error('Start on or before the end date.')
  return { limitDays: 14, ...(v.from ? { from: v.from } : {}), ...(v.to ? { to: v.to } : {}) }
}
async function run(p: Page, params: Data) {
  const dates = new Set<string>()
  let total = 0,
    staged = 0,
    days = 0
  let summary = ''
  for (let batch = 1; batch <= 100; batch++) {
    if (p.stopRequested) return parts('Stopped before batch ' + batch + '.', summary)
    if (!p.writable() || !p.wire.valid() || p.signal.aborted)
      throw Error('Refresh before continuing this import.')
    const chunk = await p.call(runMethod, params, 'admin', 60000)
    const candidates = amount(chunk.candidates)
    total += candidates
    staged += amount(chunk.staged)
    const entries = rows(chunk.perDay)
    if (entries.length)
      for (const row of entries) {
        if (row.day) dates.add(text(row.day))
      }
    else days += amount(chunk.days)
    summary = parts(
      'Batch ' + batch,
      Math.max(days, dates.size) + ' days',
      total + ' candidates',
      staged + ' staged',
    )
    p.wire.progress?.(summary)
    if (candidates > 0 && at(chunk, 'cursor', 'advanced') !== true)
      return summary + '. Stopped because the gateway did not advance. Check the import before retrying.'
    if (at(chunk, 'cursor', 'exhausted') === true) return 'Backfill complete · ' + summary
    if (!candidates) return summary + '. No candidates returned. Check the gateway before continuing.'
  }
  return summary + '. Reached 100 batches. Preview again to continue.'
}
function preview(range: Data) {
  return screen('Conversation preview', async (p) => {
    const params = { ...range, agentId: p.profile }
    const data = await p.call(previewMethod, params, 'admin', 45000)
    const candidateCount = amount(data.candidates)
    const entries = rows(data.perDay)
    const span = parts(
      range.from ? 'From ' + range.from : 'From the beginning',
      range.to ? 'Through ' + range.to : 'Through today',
    )
    p.group('Conversations', [
      row(
        candidateCount + ' candidates',
        parts(span, text(data.days ?? entries.length) + ' days', data.truncated ? 'First batch only' : ''),
        candidateCount > 0 &&
          p.edit(
            'Backfill memory',
            runMethod,
            [],
            'Stage conversation memories for ' +
              p.profile +
              ' in 14-day batches. ' +
              span +
              '. This continues beyond the first preview while the gateway has more days.',
            async () => {
              const current = await p.call(previewMethod, params, 'admin', 45000)
              if (current.candidates !== data.candidates || !isDeepStrictEqual(current.perDay, data.perDay))
                throw Error('The preview changed. Refresh before starting the backfill.')
              return { notice: await run(p, params), next: 'back' }
            },
            { sensitive: true, stoppable: true },
          ),
      ),
    ])
    p.group(
      'By day',
      entries.map((d) =>
        body(parts(d.day, amount(d.candidateCount) + ' candidates'), strings(d.sample).join('\n')),
      ),
    )
  })
}
export async function memoryImport(p: Page) {
  const plan = p.can(planMethod, 'admin')
  const backfill = p.can(previewMethod, 'admin')
  if (plan)
    p.group('Import memory', [
      row(
        'Import from other tools',
        'Preview what the gateway finds, then choose the collections or files to bring in.',
        p.link('Preview import', (v) => planView(v.overwrite === 'true'), [
          toggle(
            'overwrite',
            'Include files with conflicts',
            false,
            'Selected conflicts replace the existing files when you confirm the import.',
          ),
        ]),
      ),
    ])
  if (backfill || p.can(rollbackMethod, 'admin'))
    p.group('From past conversations', [
      row(
        'Conversation backfill',
        'Preview candidate memories before staging them. Dates are optional.',
        backfill &&
          p.link('Preview conversations', (v) => preview(period(v)), [
            textField('from', 'Start date', '', true, 'YYYY-MM-DD'),
            textField('to', 'End date', '', true, 'YYYY-MM-DD'),
          ]),
        p.operation(
          'Undo backfill',
          rollbackMethod,
          [],
          'Remove backfilled diary and staged entries for ' +
            p.profile +
            ' across all dates. This cannot be undone.',
          { agentId: p.profile },
          {
            danger: true,
            timeout: 45000,
            done: (res) =>
              parts(
                'Backfill removed',
                amount(res.removedDiaryEntries) + ' diary entries',
                amount(res.removedStagedEntries) + ' staged entries',
              ),
          },
        ),
      ),
    ])
}
