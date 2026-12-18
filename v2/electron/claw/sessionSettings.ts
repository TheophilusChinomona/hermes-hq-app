import { at, checklist, parts, pick, rows, selected, text, type Data } from './fields'
import { row, type Page } from './page'
import { agentOf, keyOf, sessionTitle } from './sessions'
import { archived, busy, catalog, current, identityOf, revision } from './sessionCatalog'

const options = [
  ['thinkingLevel', 'Thinking', ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'adaptive']],
  ['fastMode', 'Fast mode', ['auto', false, true, 'ultrafast']],
  ['verboseLevel', 'Verbose output', ['off', 'on', 'full']],
  ['reasoningLevel', 'Show reasoning', ['off', 'on', 'stream']],
  ['responseUsage', 'Usage footer', ['off', 'tokens', 'full']],
] as const
const name = (v: unknown) =>
  v == null
    ? 'Default'
    : v === true
      ? 'On'
      : v === false
        ? 'Off'
        : v === 'xhigh'
          ? 'Extra high'
          : text(v).replace(/^./, (s) => s.toUpperCase())
export function sessionSettings(p: Page, s: Data) {
  const key = keyOf(s)
  p.group(
    'Session settings',
    options.map(([field, title, choices]) => {
      const grant = field === 'fastMode' || field === 'thinkingLevel' ? 'write' : 'admin'
      const list: unknown[] = [null, ...choices]
      if (s[field] != null && !list.includes(s[field])) list.push(s[field])
      const initial = String(list.indexOf(s[field] ?? null))
      return row(
        title,
        name(s[field]),
        !busy(p, s) &&
          !s.readOnly &&
          p.edit(
            'Change ' + title.toLowerCase(),
            'sessions.patch',
            [
              pick(
                'value',
                title,
                list.map((d, i) => [String(i), name(d)]),
                initial,
              ),
            ],
            'Change ' +
              title.toLowerCase() +
              ' for ' +
              sessionTitle(s) +
              '. Default uses the gateway setting.',
            async (v) => {
              const fresh = await current(p, key, s, true)
              if ((fresh[field] ?? null) !== (s[field] ?? null))
                throw Error('This setting changed. Review its latest value.')
              const result = await p.call(
                'sessions.patch',
                { ...revision(s), [field]: list[Number(v.value)] },
                grant,
              )
              if (keyOf(result) && keyOf(result) !== key)
                throw Error('The gateway returned another conversation.')
              p.wire.changedSession?.(key, 'metadata')
              return title + ' updated.'
            },
            { grant },
          ),
      )
    }),
  )
}
export function bulkAction(
  p: Page,
  items: Data[],
  agentId: string | undefined,
  offset: number,
  restore: boolean,
  main: string,
) {
  const choices = items.filter(
    (s) =>
      archived(s) === restore &&
      !busy(p, s) &&
      !s.readOnly &&
      keyOf(s) !== 'agent:' + agentOf(s) + ':' + main,
  )
  if (!choices.length || !p.can('sessions.patchMany', 'write')) return
  const field = checklist(
    'sessions',
    'Choose up to 100 sessions',
    choices.map((d) => ({ label: sessionTitle(d), detail: keyOf(d), group: '@' + agentOf(d) })),
  )
  const action = restore ? 'Restore sessions' : 'Archive sessions'
  return p.edit(
    action,
    'sessions.patchMany',
    [field],
    action + ' across devices. The main conversation and running sessions are excluded.',
    async (v) => {
      const targets = selected(field, v.sessions).map((i) => choices[i])
      const latest = (await catalog(p, agentId, offset)).items
      for (const target of targets) {
        const matches = latest.filter((s) => keyOf(s) === keyOf(target))
        if (
          matches.length !== 1 ||
          identityOf(matches[0]) !== identityOf(target) ||
          archived(matches[0]) !== restore ||
          matches[0].readOnly ||
          busy(p, matches[0])
        )
          throw Error('The selection changed. Review the latest sessions.')
      }
      const result = await p.call(
        'sessions.patchMany',
        {
          targets: targets.map((d) => ({
            key: keyOf(d),
            ...(text(d.sessionId) ? { expectedSessionId: d.sessionId } : {}),
          })),
          patch: { archived: !restore },
        },
        'write',
        35000,
      )
      const outcomes = rows(result.outcomes)
      const failures: string[] = []
      for (const d of targets) {
        const entries = outcomes.filter((item) => item.key === keyOf(d))
        if (entries.length === 1 && entries[0].ok === true) p.wire.changedSession?.(keyOf(d), 'metadata')
        else failures.push(parts(sessionTitle(d), at(entries[0], 'error', 'message')))
      }
      return parts(
        targets.length - failures.length + ' of ' + targets.length + ' confirmed',
        failures.length ? 'Check ' + failures.join(', ') : '',
      )
    },
    {
      grant: 'write',
      validate: (v) => {
        if (selected(field, v.sessions).length > 100) throw Error('Choose up to 100 sessions at a time.')
      },
    },
  )
}
