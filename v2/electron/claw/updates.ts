import { isDeepStrictEqual } from 'node:util'
import { record, string } from '../../src/shared/identity'
import { at, chip, count, date, label, parts, pick, pretty, rows, safe, sentence, text, toggle, type Data } from './fields'
import { body, row, screen, type Page } from './page'
import { optionalConfig, patch } from './config'
import { about } from './status'
import { openLink } from './wizard'

const idOf = (run: Data) => label(run, 'runId', 'id')
const failed = (run: Data) => ['failed', 'error', 'failure'].includes(label(run, 'status', 'phase'))
const list = async (p: Page) =>
  rows((await p.call('update.runs.list', { limit: 15 }, 'admin')).runs).filter((r) => !!idOf(r))
const latestFailed = async (p: Page, attempt: string) => {
  const [latest] = await list(p)
  if (!latest || idOf(latest) !== attempt || !failed(latest))
    throw Error('The latest run changed. Refresh the update history first.')
}
function report(p: Page, attemptId: string) {
  const method = 'update.report'
  return p.edit(
    'Preview failure report',
    method,
    [],
    'Prepare a preview for run ' + attemptId + '. Nothing will be submitted yet.',
    async () => {
      await latestFailed(p, attemptId)
      const res = await p.call(method, { action: 'preview', attemptId }, 'admin')
      const title = text(res.title) || 'Update failure report'
      const content = string(res.body)
      const previewDigest = text(res.previewDigest)
      if (previewDigest.length !== 64 || !content.trim()) throw Error('Could not verify the report preview.')
      return {
        notice: 'Check the full report before sharing it.',
        next: screen('Review failure report', (page) => {
          // Never allow a masked or truncated preview to authorize sharing hidden content.
          const complete = safe(content, 160000) === content && safe(title, 500) === title
          page.group('Report preview', [
            body(
              title,
              content,
              complete &&
                page.edit(
                  'Submit report',
                  method,
                  [],
                  'Send this failure report from the gateway. The report may be public.',
                  async () => {
                    await latestFailed(page, attemptId)
                    const result = await page.call(
                      method,
                      { action: 'submit', attemptId, previewDigest },
                      'admin',
                      45000,
                    )
                    const link = label(result, 'url', 'fallbackUrl')
                    const notice = parts(result.status, result.message) || 'Report request received.'
                    return {
                      notice,
                      next: link
                        ? screen('Report result', (next) => {
                            next.group('Update report', [
                              row(
                                'Report link',
                                notice,
                                openLink(next, link, method, 'admin', 'Open report'),
                              ),
                            ])
                          })
                        : 'back',
                      replace: true,
                    }
                  },
                  { danger: true, summarize: () => [[title, content]] },
                ),
            ),
            !complete &&
              row(
                'Submission unavailable',
                'This preview contains protected or oversized text. Review the report on the gateway.',
              ),
          ])
        }),
      }
    },
  )
}
function runView(runId: string, latest: boolean) {
  return screen('Update run', async (p) => {
    const data = await p.call('update.runs.get', { runId }, 'admin')
    const run = record(data.run ?? data)
    if (idOf(run) && idOf(run) !== runId) throw Error('The gateway returned a different update.')
    const status = label(run, 'status', 'phase')
    if (['pending', 'updating', 'running', 'started', 'queued'].includes(status)) p.refreshAfter = 4000
    p.group('Update run', [
      { ...row(
        text(at(run, 'target', 'version')) || 'Update',
        parts(
          runId,
          run.phase !== status && sentence(run.phase),
          sentence(run.mode),
          date(run.startedAtMs ?? run.createdAtMs),
          run.reason ?? run.error,
        ),
        latest && failed(run) && report(p, runId),
      ), status: chip(status) },
      !!run.verification && body('Verification', pretty(run.verification)),
    ])
    p.group(
      'Steps',
      rows(run.steps).map((step) => ({ ...row(sentence(label(step, 'step', 'name')), text(step.detail)), status: chip(step.status) })),
    )
  })
}
function targetOf(status: Data) {
  const available = record(status.updateAvailable)
  const upstreamSha = text(available.upstreamSha),
    upstreamRef = text(available.upstreamRef)
  const kind = text(at(status, 'schedule', 'install', 'kind'))
  const target = kind === 'git' && upstreamRef && upstreamSha ? { kind, upstreamRef, upstreamSha } : undefined
  return {
    kind,
    target,
    version: text(available.latestVersion),
    channel: text(status.effectiveChannel),
    current: text(available.currentVersion),
  }
}
async function overview(p: Page) {
  if (!p.can('update.status', 'admin')) return
  const status = await p.call('update.status', {}, 'admin')
  const base = await optionalConfig(p)
  const { kind, target, version, current } = targetOf(status)
  const available = record(status.updateAvailable)
  const schedule = record(status.schedule)
  const campaign = record(schedule.campaign)
  const active = record(base?.value.update)
  const channel = text(active.channel ?? status.effectiveChannel ?? schedule.channel) || 'stable'
  const auto = (at(active, 'auto', 'enabled') ?? schedule.autoEnabled) === true
  const runtime = current || text((await p.optional('status'))?.runtimeVersion)
  const release = parts(version, target?.upstreamRef, target?.upstreamSha)
  const defer = ['waiting-for-idle', 'countdown'].includes(text(campaign.state))
  if (defer) p.refreshAfter = 10000
  p.group('Gateway software', [
    row(
      runtime ? 'Running ' + runtime : 'Gateway updates',
      parts(
        sentence(channel) + ' releases',
        auto ? 'Automatic updates on' : 'Automatic updates off',
        kind && 'Installed with ' + kind,
        sentence(at(schedule, 'install', 'git', 'status')),
      ),
      p.operation(
        'Check for updates',
        'update.status',
        [],
        'Ask the gateway to refresh its update information.',
        { refreshCheckout: true },
        { timeout: 60000, done: 'Update check finished.' },
      ),
      patch(
        p,
        base,
        'Edit update policy',
        'Change the release channel and automatic update policy.',
        [
          pick(
            'channel',
            'Release channel',
            [
              ['stable', 'Stable'],
              ['extended-stable', 'Extended stable'],
              ['beta', 'Beta'],
              ['dev', 'Development'],
            ],
            channel,
          ),
          toggle('auto', 'Automatically apply updates', auto),
          toggle('start', 'Check at startup', active.checkOnStart !== false),
        ],
        (v) => ({
          update: {
            channel: v.channel,
            auto: { enabled: v.auto === 'true' },
            checkOnStart: v.start === 'true',
          },
        }),
      ),
    ),
    !!status.updateAvailable &&
      row(
        'Update available',
        parts(release, available.commitsBehind ? count(available.commitsBehind, 'commit') + ' behind' : ''),
        p.edit(
          'Run update',
          'update.run',
          [],
          'Update the gateway to ' +
            (release || 'the latest release on ' + channel) +
            '. Active sessions may disconnect. Check update history after a restart.',
          async () => {
            const current = await p.call('update.status', {}, 'admin')
            if (!current.updateAvailable || !isDeepStrictEqual(targetOf(current), targetOf(status)))
              throw Error('The update target changed. Refresh and review it again.')
            const res = await p.call('update.run', target ? { target } : {}, 'admin', 90000)
            if (res.ok !== true || ['error', 'failed'].includes(text(at(res, 'result', 'status'))))
              throw Error('The gateway did not confirm the update. Check its run history.')
            return (
              parts('Update requested', res.runId, res.message || at(res, 'result', 'reason')) +
              '. Check the run history after reconnecting.'
            )
          },
          { danger: true },
        ),
      ),
    !!campaign.state &&
      row(
        'Scheduled update',
        parts(sentence(campaign.state), date(campaign.applyAtMs)),
        defer &&
          p.edit('Hold update', 'update.hold', [], 'Defer this scheduled gateway update.', async () => {
            const newCampaign = at(await p.call('update.status', {}, 'admin'), 'schedule', 'campaign')
            if (!isDeepStrictEqual(campaign, newCampaign))
              throw Error('The schedule changed. Refresh before deferring an update.')
            if ((await p.call('update.hold', {}, 'admin')).ok !== true)
              throw Error('The gateway did not confirm the hold.')
            return 'Update held.'
          }),
      ),
  ])
  p.group(
    'Changes',
    rows(available.commits).map((c) => row(text(c.subject), text(c.sha))),
  )
}
export async function updates(p: Page) {
  await about(p)
  await p.part('Available updates', () => overview(p))
  if (p.can('update.runs.list', 'admin'))
    await p.part('Update history', async () => {
      const runs = await list(p)
      p.group(
        'Recent runs',
        runs.map((r, i) => {
          const id = idOf(r)
          return { ...row(
            text(at(r, 'target', 'version') ?? r.targetVersion) || 'Update',
            parts(r.reason ?? r.error, date(r.startedAtMs ?? r.createdAtMs)),
            p.can('update.runs.get', 'admin') && p.link('Inspect run', runView(id, i === 0)),
            i === 0 && failed(r) && report(p, id),
          ), status: chip(label(r, 'status', 'phase')) }
        }),
      )
    })
}
