import { createHash, randomUUID } from 'node:crypto'
import { record } from '../../src/shared/identity'
import { authorizationPage } from '../authorizationPage'
import { at, label, longField, parts, pick, rows, safe, text, textField, type Data } from './fields'
import { body, row, screen, type Page, type Screen } from './page'
import { checkSessionReply, current } from './sessionCatalog'
import { keyOf, sessionTitle } from './sessions'

const reasons: Record<string, string> = {
  unknown_session: 'This session is not registered on the gateway.',
  not_git: 'The workspace is outside a Git repository.',
  unknown_commit: 'The commit could not be found.',
  workspace_stopped: 'Resume this workspace to see changes.',
}
const totals = (d: Data) => '+' + (Number(d.additions) || 0) + '  −' + (Number(d.deletions) || 0)
async function diff(p: Page, sessionKey: string, scope: string, commit?: string) {
  const data = await p.call('sessions.diff', { sessionKey, scope, ...(commit ? { commit } : {}) })
  checkSessionReply(data, sessionKey)
  return data
}
function showPatch(p: Page, d: Data) {
  const files = rows(d.files)
  const info = label(d, 'branch') || 'Changes'
  const reason = text(d.unavailableReason)
  p.group('Git', [
    row(
      info,
      parts(
        d.baseRef ? 'Base ' + d.baseRef : '',
        d.aheadCount ? d.aheadCount + ' ahead' : '',
        totals(d),
        d.truncated ? 'The gateway shortened this diff.' : '',
      ),
    ),
    !!reason && row(Object.hasOwn(reasons, reason) ? reasons[reason] : 'Diff unavailable', reason),
  ])
  p.group(
    'Changes',
    files.length
      ? files.map((f) => {
          const heading = label(f, 'path', 'name')
          const patch = text(f.patch)
          return (
            !!heading &&
            row(
              heading,
              parts(f.status, totals(f)),
              !!patch &&
                p.link(
                  'See patch',
                  screen(heading, (next) => {
                    next.group('Patch', [
                      { ...body(heading, String(f.patch)), diff: true },
                      patch.length > 160000 && row('Showing the first 160,000 characters.'),
                    ])
                  }),
                ),
            )
          )
        })
      : [!reason && row('No changes in this scope')],
  )
}
export function sessionDiff(s: Data, scope = 'uncommitted', commit?: string): Screen {
  const key = keyOf(s)
  return screen('Session diff', async (p) => {
    const result = await diff(p, key, scope, commit)
    p.group('Compare', [
      row(
        commit ? 'Commit ' + commit.slice(0, 8) : scope === 'all' ? 'All changes' : 'Uncommitted changes',
        sessionTitle(s),
        scope !== 'all' && p.link('All changes', sessionDiff(s, 'all')),
        scope !== 'uncommitted' && p.link('Uncommitted', sessionDiff(s)),
        p.can('sessions.github.options') && p.link('GitHub pull request', publish(s)),
      ),
    ])
    showPatch(p, result)
    p.group(
      'Commits',
      rows(result.commits).map((d) => {
        const sha = label(d, 'sha', 'hash', 'id')
        return (
          !!sha &&
          row(
            label(d, 'subject', 'message') || sha,
            sha.slice(0, 8),
            sha !== commit && p.link('Inspect commit', sessionDiff(s, 'commit', sha)),
          )
        )
      }),
    )
  })
}
const digest = (d: unknown) => createHash('sha256').update(JSON.stringify(d)).digest('hex')
const pending = (r: Data) => ['requested', 'publishing', 'needs_confirmation'].includes(text(r.status))
const final = (r: Data) => ['failed', 'published'].includes(text(r.status))
function accounts(p: Page, options: Data) {
  const shared = record(options.shared)
  const personal = record(options.personal)
  const user = record(personal.account)
  const choices: { name: string; id: string; selection: Data }[] = []
  if (text(shared.login) && text(shared.source) && Number.isSafeInteger(shared.accountId))
    choices.push({
      id: 'shared',
      name: 'Shared @' + shared.login,
      selection: {
        source: 'shared',
        expected: { source: shared.source, accountId: shared.accountId, login: shared.login },
      },
    })
  if (
    p.can('sessions.github.confirm', 'write') &&
    personal.state === 'connected' &&
    text(personal.generation) &&
    text(user.login) &&
    Number.isSafeInteger(user.accountId)
  )
    choices.push({
      id: 'personal',
      name: 'Personal @' + user.login,
      selection: {
        source: 'personal',
        generation: personal.generation,
        account: { accountId: user.accountId, login: user.login },
      },
    })
  return choices
}
function repository(options: Data) {
  const repo = options.repository ?? options.repo
  return text(at(repo, 'fullName')) || text(repo)
}
const previous = (options: Data) => {
  const results = [
    record(at(options, 'pendingPersonal', 'result')),
    record(at(options, 'latestShared', 'result')),
  ]
  return results.find(pending) ?? results.find(final)
}
async function optionsFor(p: Page, sessionKey: string) {
  const result = await p.call('sessions.github.options', { sessionKey })
  checkSessionReply(result, sessionKey)
  return result
}
async function check(p: Page, sessionKey: string, requestId: string) {
  const status = await p.call('sessions.github.status', { sessionKey, requestId })
  checkSessionReply(status, sessionKey)
  const result = record(status.result)
  if (result.requestId !== requestId) throw Error('Could not verify this GitHub publication request.')
  return { result, confirmation: record(status.confirmation) }
}
function published(p: Page, result: Data) {
  const raw = text(result.url ?? at(result, 'effect', 'url'))
  let target = ''
  if (raw && safe(raw) === raw)
    try {
      const url = new URL(authorizationPage(raw).url)
      if (!url.search && !url.hash) target = url.href
    } catch {}
  return row(
    'Pull request published',
    parts(result.repository, target),
    !!target &&
      p.edit(
        'Open pull request',
        'sessions.github.options',
        [],
        'Open ' + target + ' in the browser.',
        async () => {
          await p.host.open(target)
          return 'Pull request opened.'
        },
        { grant: 'write' },
      ),
  )
}
function statusView(s: Data, initial: Data): Screen {
  const sessionKey = keyOf(s)
  const requestId = text(initial.requestId)
  return screen('GitHub request', async (p) => {
    const { result, confirmation: c } =
      !final(initial) && requestId && p.can('sessions.github.status')
        ? await check(p, sessionKey, requestId)
        : { result: initial, confirmation: {} as Data }
    if (result.status === 'published') {
      p.group('GitHub', [published(p, result)])
      return
    }
    if (result.status === 'failed') {
      p.group('GitHub', [row('Publication failed', parts(result.message, result.nextAction))])
      return
    }
    if (!pending(result) || !requestId) {
      p.group('GitHub', [row('Publication unconfirmed', 'Check GitHub before trying again.')])
      return
    }
    const details = parts(
      at(c, 'account', 'login') ? '@' + text(at(c, 'account', 'login')) : '',
      c.pushRepository || c.repository,
      c.branch,
      'into',
      c.repository,
      c.baseBranch,
    )
    const confirmAccount = record(c.account)
    const confirm =
      result.status === 'needs_confirmation' &&
      !!text(c.generation) &&
      Number.isSafeInteger(confirmAccount.accountId) &&
      !!text(confirmAccount.login) &&
      !!text(c.requestDigest) &&
      !!text(c.repository) &&
      !!text(c.branch) &&
      !!text(c.baseBranch)
    if (['requested', 'publishing'].includes(text(result.status)) && p.can('sessions.github.status'))
      p.refreshAfter = 5000
    p.group('GitHub', [
      row(confirm ? 'Waiting for confirmation' : 'Publication pending', parts(result.message, requestId)),
      !!confirm &&
        row(
          'Review destination',
          details,
          p.edit(
            'Confirm publication',
            'sessions.github.confirm',
            [],
            'Publish this pull request with the personal account. ' + details + '.',
            async () => {
              await current(p, sessionKey, s, true)
              const latest = await check(p, sessionKey, requestId)
              if (latest.result.status !== 'needs_confirmation' || digest(latest.confirmation) !== digest(c))
                throw Error('The publication request changed. Review the latest destination.')
              const response = await p.call(
                'sessions.github.confirm',
                {
                  sessionKey,
                  requestId,
                  generation: c.generation,
                  account: c.account,
                  requestDigest: c.requestDigest,
                },
                'write',
                45000,
              )
              const updated = record(response.result ?? response)
              if (updated.requestId && updated.requestId !== requestId)
                throw Error('The gateway returned another publication request.')
              return { notice: 'Confirmation sent.', next: statusView(s, updated), replace: true }
            },
            { grant: 'write', sensitive: true },
          ),
        ),
    ])
  })
}
export function publish(s: Data): Screen {
  const sessionKey = keyOf(s)
  let attempt: { hash: string; id: string } | undefined
  return screen('GitHub pull request', async (p) => {
    const options = await optionsFor(p, sessionKey)
    const choices = accounts(p, options)
    const repo = repository(options)
    const latest = previous(options)
    const data = p.can('sessions.diff') ? await diff(p, sessionKey, 'all') : undefined
    if (latest)
      p.group('Previous request', [
        latest.status === 'published'
          ? published(p, latest)
          : row(
              pending(latest) ? 'Publication pending' : 'Publication failed',
              parts(latest.message, latest.nextAction),
              pending(latest) && p.link('Check status', statusView(s, latest)),
            ),
      ])
    const title = repo || sessionTitle(s)
    const ready = !latest || !pending(latest)
    p.group('GitHub', [
      row(
        title,
        parts(
          data?.branch,
          data?.baseRef ? 'Base ' + data.baseRef : '',
          choices.length ? 'Review the full diff before publishing.' : 'Connect a GitHub account to publish.',
        ),
        ready &&
          !!choices.length &&
          p.edit(
            'Publish pull request',
            'sessions.github.publish',
            [
              pick(
                'account',
                'Publish as',
                choices.map((a) => [a.id, a.name]),
              ),
              { ...textField('title', 'Title', '', true), limit: 256 },
              longField('body', 'Description', '', true, undefined, 8192),
            ],
            'Push changes and open a pull request for ' +
              title +
              '. ' +
              parts(data?.branch, data?.baseRef ? 'into ' + data.baseRef : '', data ? totals(data) : '') +
              '. This sends code to GitHub.',
            async (v) => {
              await current(p, sessionKey, s, true)
              const fresh = await optionsFor(p, sessionKey)
              const selected = choices.find((a) => a.id === v.account)!
              const now = accounts(p, fresh).find((a) => a.id === v.account)
              if (previous(fresh) && pending(previous(fresh)!))
                throw Error('A publication is in progress. Refresh to check its status.')
              if (!now || digest(selected.selection) !== digest(now.selection) || repository(fresh) !== repo)
                throw Error('The publishing account or repository changed. Refresh to review it.')
              if (data && digest(await diff(p, sessionKey, 'all')) !== digest(data))
                throw Error('The diff changed. Review the new changes first.')
              const params = {
                sessionKey,
                selection: selected.selection,
                ...(v.title ? { title: v.title } : {}),
                ...(v.body.trim() ? { body: v.body.trim() } : {}),
              }
              const hash = digest(params)
              if (attempt?.hash !== hash) attempt = { hash, id: randomUUID() }
              const reply = await p.call(
                'sessions.github.publish',
                { ...params, idempotencyKey: attempt.id },
                'write',
                45000,
              )
              const result = record(reply.result ?? reply)
              if (final(result) || pending(result)) attempt = undefined
              return { notice: 'Publication requested.', next: statusView(s, result) }
            },
            { grant: 'write', sensitive: true },
          ),
      ),
    ])
    if (data) showPatch(p, data)
  })
}
