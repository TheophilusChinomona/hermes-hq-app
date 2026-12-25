import { record } from '../../src/shared/identity'
import { chip, count, date, dayName, label, longField, parts, rows, sentence, some, strings, text, type Data } from './fields'
import { body, row, screen, worded, type Page } from './page'
import { decoded, picture } from './transfers'
import { installedPlugin } from './plugins'

function minutes(n: unknown) {
  return Math.round((Number(n) || 0) / 60000) + ' min'
}
function card(p: Page, d: Data) {
  const frameId = Number(d.keyframeId)
  const title = text(d.title)
  const distractions = [
    ...strings(d.distractions),
    ...rows(d.distractions)
      .map((item) => label(item, 'title', 'app'))
      .filter(Boolean),
  ]
  return body(
    title,
    [
      parts(date(d.startMs), date(d.endMs), d.category, d.appPrimary, d.appSecondary),
      text(d.summary),
      text(d.detail),
      distractions.length ? 'Distractions · ' + distractions.join(', ') : '',
    ]
      .filter(Boolean)
      .join('\n'),
    !!p.host.picture &&
      Number.isSafeInteger(frameId) &&
      frameId > 0 &&
      p.edit(
        'View screenshot',
        'logbook.frame',
        [],
        'Open the captured screen for ' +
          title +
          ' in a separate window. It can contain private information.',
        async () => picture(p, title, decoded((await p.call('logbook.frame', { frameId }, 'write')).base64)),
        { grant: 'write', sensitive: true },
      ),
  )
}
// The gateway names a day 2026-12-24. Noon keeps it that day in every time zone.
const dayTitle = (day: string) => {
  const at = /^\d{4}-\d\d-\d\d$/.test(day) ? Date.parse(day + 'T12:00:00') : NaN
  return Number.isFinite(at) ? dayName(at) : day || 'Today'
}
function dayScreen(day: string) {
  const params = day ? { day } : {}
  const name = dayTitle(day)
  return screen(day ? name : 'Logbook timeline', async (p) => {
    const standup = (label: string, reason: string, refresh: boolean, notice: string) =>
      p.operation(
        label,
        'logbook.standup',
        [],
        reason + ' · ' + (day || 'today'),
        { ...params, refresh },
        {
          grant: 'write',
          timeout: 45000,
          done: (res) => ({
            notice,
            next: screen('Standup', (page) =>
              page.group('Standup', [body(name, text(res.text) || 'No standup yet.')]),
            ),
          }),
        },
      )
    p.group('Daily standup', [
      body(
        name,
        '',
        // The gateway writes a missing standup with its model, so opening a day never asks for one.
        standup(
          'Read standup',
          'Open the saved standup. If there isn’t one, the gateway writes it with its model',
          false,
          '',
        ),
        standup(
          'Generate standup',
          'Generate an updated standup from captured activity',
          true,
          'Standup generated.',
        ),
        p.operation(
          'Ask Logbook',
          'logbook.ask',
          [longField('question', 'Question')],
          'Ask the gateway about captured activity · ' + (day || 'today'),
          (v) => ({ ...params, question: v.question.trim() }),
          {
            grant: 'write',
            timeout: 35000,
            done: (res) => ({
              notice: '',
              next: screen('Logbook answer', (page) =>
                page.group('Answer', [body(name, text(res.answer) || 'No answer returned.')]),
              ),
            }),
          },
        ),
      ),
    ])
    if (!p.can('logbook.timeline')) return
    await p.part('Timeline', async () => {
      const d = await p.call('logbook.timeline', params)
      const s = record(d.stats),
        cards = rows(d.cards)
      const tracked = Number(s.trackedMs) || 0
      if (d.stats)
        p.group('Time', [
          tracked > 0 && {
            ...worded('Day at a glance', [
              [
                '%@% focus',
                String(Math.round((Math.max(0, tracked - (Number(s.distractionMs) || 0)) / tracked) * 100)),
              ],
            ]),
            ours: true,
          },
          row('Tracked', minutes(s.trackedMs)),
          row('Distractions', minutes(s.distractionMs)),
          ...[...rows(s.categories), ...rows(s.apps)].map((item) =>
            row(sentence(label(item, 'category', 'domain', 'app')), minutes(item.ms)),
          ),
        ])
      p.group('Timeline', cards.length ? cards.map((d) => card(p, d)) : [row('No timeline entries yet')])
    })
  })
}
export async function logbook(p: Page) {
  let today = ''
  if (p.can('logbook.status'))
    await p.part('Logbook status', async () => {
      const status = await p.call('logbook.status')
      const paused = status.capturePaused === true
      const node = label(status, 'nodeName', 'nodeId')
      today = text(status.today)
      const capture = paused ? 'Resume screen capture' : 'Pause screen capture'
      const pending = some(status.pendingFrames, 'frame') && count(status.pendingFrames, 'frame') + ' waiting'
      p.group('Screen capture', [
        { ...row(
          'Screen capture',
          parts(
            node || 'A paired Mac with screen capture access is required.',
            status.captureIntervalSeconds ? 'Every ' + text(status.captureIntervalSeconds) + ' seconds' : '',
            status.lastCaptureError,
          ),
          !!status.captureEnabled &&
            p.edit(
              capture,
              'logbook.capture.set',
              [],
              capture +
                ' on ' +
                (node || 'the paired Mac') +
                '. Captured screens can contain private information.',
              async () => {
                const current = await p.call('logbook.status')
                if (
                  !current.captureEnabled ||
                  current.nodeId !== status.nodeId ||
                  current.capturePaused !== status.capturePaused
                )
                  throw Error('Capture settings changed. Refresh and review again.')
                const res = await p.call('logbook.capture.set', { paused: !paused }, 'write')
                if (res.capturePaused === paused) throw Error('The gateway did not change screen capture.')
                return paused ? 'Screen capture resumed.' : 'Screen capture paused.'
              },
              { grant: 'write', sensitive: paused },
            ),
        ), status: status.captureEnabled && paused ? { label: 'Paused', tone: 'wait' as const } : chip(status.captureEnabled ? 'on' : 'off') },
        row(
          'Analysis',
          parts(status.visionModel, pending || 'Nothing waiting', status.analysisRunning ? 'Running' : ''),
          !status.analysisRunning &&
            p.operation(
              'Analyze now',
              'logbook.analyze.now',
              [],
              'Analyze captured frames using the gateway’s vision model.',
              {},
              {
                grant: 'write',
                done: (d) =>
                  d.started === false ? text(d.reason) || 'Analysis did not start.' : 'Analysis started.',
              },
            ),
        ),
      ])
    })
  if (p.can('plugins.list'))
    p.group('Setup', [
      row(
        'Logbook plugin',
        'Enable or manage capture support.',
        p.link('Logbook plugin', installedPlugin('logbook', 'Logbook')),
      ),
    ])
  const days = new Map<string, string>()
  if (today) days.set(today, '')
  if (p.can('logbook.days'))
    await p.part('Available days', async () => {
      const result = await p.call('logbook.days')
      for (const raw of Array.isArray(result.days) ? result.days : []) {
        const d = record(raw)
        const day = typeof raw === 'string' ? raw : text(d.day)
        if (day)
          days.set(
            day,
            parts(
              d.cards !== undefined || d.cardCount !== undefined
                ? count(d.cards ?? d.cardCount, 'entry', 'entries')
                : '',
              date(d.firstMs),
              date(d.lastMs),
            ),
          )
      }
    })
  if (p.can('logbook.timeline') || p.can('logbook.standup', 'write')) {
    if (!days.size) days.set('', '')
    p.group(
      'Timeline',
      Array.from(days, ([day, detail]) => row(dayTitle(day), detail, p.link('Read day', dayScreen(day)))),
    )
  }
}
