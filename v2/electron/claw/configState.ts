import { record, string } from '../../src/shared/identity'
import type { Config } from './config'
import { applyConfig } from './applyConfig'
import { ours, parts, safe, strings, text, type Data } from './fields'
import { row, worded, type Page } from './page'

type Issue = { path: string; message: string; allowed: string[] }
const issues = (value: unknown): Issue[] =>
  (Array.isArray(value) ? value.slice(0, 200) : []).flatMap((item) => {
    const d = record(item)
    const message = safe(text(d.message) || string(item).trim())
    return message
      ? [{ path: safe(d.path), message, allowed: strings(d.allowedValues).map((v) => safe(v, 200)) }]
      : []
  })
export function configState(data: Data) {
  const revision = text(data.configRevisionHash)
  const applied = text(data.appliedConfigHash)
  return {
    path: safe(data.path),
    revision,
    applied,
    pending: !!revision && !!applied && revision !== applied,
    writeError: safe(data.writeError),
    issues: issues(data.issues),
    warnings: issues(data.warnings),
    legacy: issues(data.legacyIssues),
    // Protected values are already replaced in it. The gateway puts them back when it is sent.
    raw: typeof data.raw === 'string' ? data.raw : undefined,
  }
}
const short = (hash: string) => (hash.length > 10 ? hash.slice(0, 4) + '…' + hash.slice(-4) : hash)
const revision = (title: string, hash: string) => ours(row(title, hash ? short(hash) : 'Unknown'))
// A gateway that does not send the file’s text still sends what is in it.
const file = ({ state, value }: Config) =>
  state.raw || (Object.keys(value).length ? JSON.stringify(value, null, 2) : '')
export function showConfigState(p: Page, base: Config, reload: () => Promise<Config>) {
  const { state } = base
  if (state.writeError) p.group('Needs attention', [worded(state.writeError, [['Config write error']])])
  p.group(
    'Configuration status',
    [
      !base.valid && ours(row('Your configuration is invalid. Some settings may not work as expected.')),
      state.pending && {
        ...ours(
          row(
            'Pending unapplied changes',
            'Config on disk differs from the running gateway.',
            !!file(base) &&
              !!base.hash &&
              p.edit(
                'Apply changes',
                'config.apply',
                [],
                'Load the configuration file that is on disk into the running gateway. This may restart OpenClaw.',
                async () => {
                  const latest = await reload()
                  const raw = file(latest)
                  if (latest.hash !== base.hash || !raw)
                    throw Error('Configuration changed. Refresh and review the current version.')
                  if (!latest.state.pending) return 'These changes are already in use.'
                  // The file stays the same, so the running configuration has to catch up with it.
                  return applyConfig(
                    p,
                    { raw, baseHash: latest.hash },
                    ({ state }) => !!state.applied && state.revision === state.applied,
                    'Configuration applied.',
                  )
                },
                { sensitive: true },
              ),
          ),
        ),
        tone: 'wait' as const,
      },
    ],
    true,
  )
  p.group(
    'Validation issues',
    state.issues.map((issue) => ({
      ...worded(issue.message, [
        issue.path,
        issue.allowed.length > 0 && ['Allowed: %@', issue.allowed.join(', ')],
      ]),
      tone: 'bad' as const,
    })),
    true,
  )
  p.group(
    'Warnings & legacy',
    [
      ...state.warnings.map((warning) => row(warning.message, warning.path)),
      ...state.legacy.map((issue) => worded(parts(issue.path, issue.message), [['Outdated setting']])),
    ],
    true,
  )
}
export const configFacts = ({ state }: Config) => [
  !!state.path && ours(row('File', state.path)),
  (!!state.revision || !!state.applied) && revision('On disk', state.revision),
  (!!state.revision || !!state.applied) && revision('Running', state.applied),
]
