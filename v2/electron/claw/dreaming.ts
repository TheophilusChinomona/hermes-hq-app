import { record, string } from '../../src/shared/identity'
import { optionalConfig, patch, type Config } from './config'
import {
  at,
  chip,
  count,
  date,
  dated,
  integer,
  label,
  numberField,
  parts,
  pathPatch,
  pick,
  rows,
  strings,
  text,
  textField,
  toggle,
  type Data,
  type Values,
} from './fields'
import { cronWords } from '../../src/shared/schedule'
import { dreamScene } from './dreamScene'
import { memoryHealth, slot } from './memory'
import { body, row, screen, type Page } from './page'

const phases = [
  ['light', 'Light', ['lookbackDays', 'limit']],
  [
    'deep',
    'Deep',
    ['limit', 'minScore', 'minRecallCount', 'minUniqueQueries', 'recencyHalfLifeDays', 'maxAgeDays'],
  ],
  ['rem', 'REM', ['lookbackDays', 'limit', 'minPatternStrength']],
] as const
const labels: Record<string, string> = {
  lookbackDays: 'Lookback days',
  limit: 'Limit',
  minScore: 'Minimum score',
  minRecallCount: 'Minimum recalls',
  minUniqueQueries: 'Minimum unique queries',
  recencyHalfLifeDays: 'Recency half-life in days',
  maxAgeDays: 'Maximum age in days',
  minPatternStrength: 'Minimum pattern strength',
}
function tuning(v: Values) {
  const settings: Data = {}
  for (const [key, name, fields] of phases) {
    const phase: Data = { enabled: v[key] === 'true' }
    for (const field of fields) {
      const value = v[key + '_' + field]
      if (!value) phase[field] = null
      else if (field === 'minScore' || field === 'minPatternStrength') {
        if (!Number.isFinite(Number(value)) || Number(value) < 0 || Number(value) > 1)
          throw Error('Enter ' + name + ' ' + labels[field].toLowerCase() + ' between 0 and 1.')
        phase[field] = Number(value)
      } else phase[field] = integer(value, field === 'maxAgeDays' ? 1 : 0)
    }
    settings[key] = phase
  }
  return {
    frequency: v.frequency || null,
    timezone: v.timezone || null,
    model: v.model || null,
    verboseLogging: v.verbose === 'true',
    storage: { mode: v.mode, separateReports: v.reports === 'true' },
    phases: settings,
  }
}
async function preferences(p: Page, base: Config, d: Data) {
  const plugin = slot(base)
  if (plugin === 'none') {
    p.group('Dreaming', [row('Memory is off', 'Choose a memory engine in Memory settings first.')])
    return
  }
  const path = ['plugins', 'entries', plugin, 'config']
  const lookup = await p
    .optional('config.schema.lookup', { path: path.join('.') }, 'admin')
    .catch(() => undefined)
  if (
    lookup &&
    at(lookup, 'schema', 'additionalProperties') === false &&
    (at(lookup, 'schema', 'properties') || rows(lookup.children).length) &&
    !at(lookup, 'schema', 'properties', 'dreaming') &&
    !rows(lookup.children).some((c) => c.key === 'dreaming')
  ) {
    p.group('Dreaming', [row(plugin, 'This engine does not support Dreaming settings.')])
    return
  }
  const cfg = record(at(base.value, ...path, 'dreaming'))
  const enabled = (d.enabled ?? cfg.enabled) === true
  const frequency = cfg.frequency ?? phases.map(([k]) => at(d, 'phases', k, 'cron')).find(Boolean)
  const mode = text(at(cfg, 'storage', 'mode') ?? d.storageMode) || 'separate'
  const save = (data: Data) => pathPatch([...path, 'dreaming'], data)
  p.group('All agents', [
    row(
      enabled ? 'Dreaming is on' : 'Dreaming is off',
      parts(plugin, cronWords(text(frequency)) ?? frequency, cfg.timezone ?? d.timezone),
      patch(
        p,
        base,
        enabled ? 'Pause Dreaming' : 'Enable Dreaming',
        (enabled ? 'Pause' : 'Enable') + ' Dreaming for all agents on this gateway.',
        [],
        () => save({ enabled: !enabled }),
      ),
      patch(
        p,
        base,
        'Edit Dreaming settings',
        'Update the schedule, storage and phase settings for all agents. Clear optional fields to use gateway defaults.',
        [
          textField('frequency', 'Schedule', frequency, true, 'Cron expression'),
          textField('timezone', 'Time zone', cfg.timezone ?? d.timezone, true),
          textField('model', 'Model', cfg.model ?? at(cfg, 'execution', 'defaults', 'model'), true),
          toggle('verbose', 'Verbose logging', cfg.verboseLogging ?? d.verboseLogging),
          pick('mode', 'Storage', ['inline', 'separate', 'both'], mode),
          toggle('reports', 'Separate reports', at(cfg, 'storage', 'separateReports') ?? d.separateReports),
          ...phases.flatMap(([key, name, fields]) => [
            toggle(key, name + ' phase', at(cfg, 'phases', key, 'enabled') !== false),
            ...fields.map((field) =>
              numberField(
                key + '_' + field,
                name + ' · ' + labels[field],
                at(cfg, 'phases', key, field),
                true,
              ),
            ),
          ]),
        ],
        (v) => save(tuning(v)),
      ),
    ),
  ])
}
const wrongAgent = (value: unknown, agentId: string) => value !== undefined && value !== agentId
const agentChanged = 'This section changed. Refresh and try again.'
const amount = (d: Data, key: string, suffix: string) => text(d[key] ?? 0) + ' ' + suffix
function entries(title: string, list: Data[]) {
  return screen(title, (p) =>
    p.group(
      title,
      list.length
        ? list.map((d) =>
            body(
              parts(
                label(d, 'path', 'key'),
                d.startLine ? 'Line ' + text(d.startLine) : '',
                d.promotedAt ?? d.lastRecalledAt,
              ),
              [
                text(d.snippet),
                parts(
                  amount(d, 'recallCount', 'recalls'),
                  amount(d, 'dailyCount', 'daily'),
                  amount(d, 'groundedCount', 'grounded'),
                  amount(d, 'lightHits', 'light hits'),
                  amount(d, 'remHits', 'REM hits'),
                ),
              ].join('\n'),
            ),
          )
        : [row('No entries yet')],
    ),
  )
}
function stats(p: Page, d: Data) {
  const link = (key: string, name: string) =>
    p.link(
      name,
      entries(
        name,
        rows(d[key]).filter((item) => !wrongAgent(item.agentId, p.profile)),
      ),
    )
  p.group('Memory signals', [
    row(
      'Short-term memory',
      parts(amount(d, 'shortTermCount', 'staged'), d.storeError),
      link('shortTermEntries', 'Staged entries'),
    ),
    row(
      'Signals',
      parts(
        amount(d, 'totalSignalCount', 'total'),
        amount(d, 'recallSignalCount', 'recall'),
        amount(d, 'dailySignalCount', 'daily'),
        amount(d, 'groundedSignalCount', 'grounded'),
        amount(d, 'phaseSignalCount', 'phase'),
        amount(d, 'lightPhaseHitCount', 'light hits'),
        amount(d, 'remPhaseHitCount', 'REM hits'),
        d.phaseSignalError,
      ),
      link('signalEntries', 'Signal entries'),
    ),
    row(
      'Promotions',
      parts(amount(d, 'promotedTotal', 'total'), amount(d, 'promotedToday', 'today'), d.lastPromotedAt),
      link('promotedEntries', 'Promoted entries'),
    ),
  ])
  p.group(
    'Phases',
    phases.map(([key, name, fields]) => {
      const phase = record(at(d, 'phases', key))
      if (!Object.keys(phase).length) return
      return { ...row(
        name,
        parts(
          cronWords(text(phase.cron)) ?? phase.cron,
          phase.managedCronPresent ? 'Managed schedule' : '',
          dated('Next', phase.nextRunAtMs),
          ...fields.filter((k) => phase[k] !== undefined).map((k) => labels[k] + ' ' + text(phase[k])),
        ),
      ), status: chip((phase.enabled ?? d.enabled) ? 'on' : 'off') }
    }),
  )
}
async function diary(p: Page) {
  const data = await p.call('doctor.memory.dreamDiary', { agentId: p.profile })
  if (wrongAgent(data.agentId, p.profile)) throw Error(agentChanged)
  let content = string(data.content)
  const marker = '<!-- openclaw:dreaming:diary:start -->'
  if (content.includes(marker))
    content = content.split(marker)[1].split('<!-- openclaw:dreaming:diary:end -->')[0]
  const blocks = content
    .replace(/<!--[\s\S]*?-->/g, '')
    .split(/^\s*---\s*$/m)
    .map((s) => s.trim())
    .filter(Boolean)
  p.group('Diary', [
    row(
      text(data.path) || 'DREAMS.md',
      parts(count(blocks.length, 'entry', 'entries'), date(data.updatedAtMs)),
      !!content &&
        p.link(
          'Read full diary',
          screen('Full diary', (page) =>
            page.group('DREAMS.md', [body('Original Markdown', string(data.content))]),
          ),
        ),
    ),
    ...blocks
      .map((block, i) => {
        const [first, ...lines] = block.split('\n')
        const title = /^\*(.+)\*$/.exec(first)?.[1] ?? /^#{2,3}\s+(.+)$/.exec(first)?.[1]
        return body(title || 'Entry ' + (i + 1), title && lines.length ? lines.join('\n').trim() : block)
      })
      .reverse(),
  ])
}
function maintenance(p: Page) {
  const agentId = p.profile
  const action = (name: string, method: string, reason: string, done: (r: Data) => string, danger = false) =>
    p.operation(
      name,
      'doctor.memory.' + method,
      [],
      reason + ' · ' + agentId,
      { agentId },
      { grant: 'write', danger, timeout: 45000, done },
    )
  const actions = [
    action('Backfill diary', 'backfillDreamDiary', 'Backfill the dream diary from daily logs', (r) =>
      parts(
        amount(r, 'scannedFiles', 'files scanned'),
        amount(r, 'written', 'written'),
        amount(r, 'replaced', 'replaced'),
      ),
    ),
    action(
      'Remove duplicates',
      'dedupeDreamDiary',
      'Remove duplicate diary entries',
      (r) => parts(amount(r, 'removedEntries', 'removed'), amount(r, 'keptEntries', 'kept')),
      true,
    ),
    action(
      'Repair artifacts',
      'repairDreamingArtifacts',
      'Repair Dreaming artifacts and archive damaged files',
      (r) =>
        parts(
          r.changed ? 'Repaired artifacts' : 'No repairs needed',
          r.archivedDreamsDiary ? 'Archived diary' : '',
          r.archivedSessionCorpus ? 'Archived session corpus' : '',
          r.archivedSessionIngestion ? 'Archived ingestion cache' : '',
          r.archiveDir,
          ...strings(r.warnings),
        ),
      true,
    ),
    action(
      'Reset backfilled entries',
      'resetDreamDiary',
      'Remove backfilled dream diary entries. This cannot be undone',
      (r) => amount(r, 'removedEntries', 'backfilled entries removed'),
      true,
    ),
    action(
      'Clear staged candidates',
      'resetGroundedShortTerm',
      'Remove daily-log candidates from short-term memory. This cannot be undone',
      (r) => amount(r, 'removedShortTermEntries', 'staged entries removed'),
      true,
    ),
  ]
  if (actions.some(Boolean)) p.group('Maintenance', [row('Diary and memory', agentId, ...actions)])
}
export async function dreaming(p: Page) {
  const status = await memoryHealth(p)
  const rawDreaming = record(status.dreaming)
  const d = wrongAgent(rawDreaming.agentId, p.profile) ? {} : rawDreaming
  const hasDreaming = !!status.dreaming && !wrongAgent(rawDreaming.agentId, p.profile)
  const base = await optionalConfig(p)
  const engine = base ? slot(base) : ''
  if (base || Object.keys(status).length) {
    const saved = at(base?.value, 'plugins', 'entries', engine, 'config', 'dreaming', 'enabled')
    p.scene = dreamScene(hasDreaming ? d : undefined, (d.enabled ?? saved) === true, engine)
  }
  if (base) await p.part('Dreaming preferences', () => preferences(p, base, d))
  else if (hasDreaming)
    p.group('All agents', [
      row(d.enabled ? 'Dreaming is on' : 'Dreaming is off', parts(d.timezone, d.storageMode)),
    ])
  if (hasDreaming) stats(p, d)
  maintenance(p)
  if (p.can('doctor.memory.dreamDiary')) await p.part('Dream diary', () => diary(p))
}
