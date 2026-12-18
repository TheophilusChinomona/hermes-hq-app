import { record, string } from '../../src/shared/identity'
import { date, label, parts, pick, rows, strings, text, textField, type Data, type Values } from './fields'
import { body, row, screen, type Page } from './page'
import { configuration } from './configEditor'
import { decoded, save } from './transfers'
import { logbook } from './logbook'

function summary(p: Page, d: Data) {
  if (!d.summary) return
  const note = record(d.summary)
  p.group('Meeting notes', [
    body(parts('Summary', note.source, note.model), label(note, 'markdown', 'overview')),
    ...strings(note.decisions).map((s) => row('Decision', s)),
    ...strings(note.actionItems).map((s) => row('Action item', s)),
    row('Check the transcript before relying on decisions or action items.'),
  ])
}
function transcript(meeting: Data, query = '', cursor = '') {
  const selector = text(meeting.selector)
  const title = label(meeting, 'title', 'selector')
  return screen(title, async (p) => {
    const d = await p.call('transcripts.get', {
      selector,
      includeUtterances: true,
      limit: 100,
      ...(query ? { query } : {}),
      ...(cursor ? { cursor } : {}),
    })
    if (d.selector && d.selector !== selector) throw Error('The gateway returned a different meeting.')
    const next = text(d.nextCursor)
    const list = rows(d.utterances)
    p.group('Transcript', [
      row(
        title,
        parts(
          date(meeting.startedAt),
          meeting.providerName ?? meeting.providerId,
          ...strings(meeting.participants),
        ),
        p.link('Find speech', (v) => transcript(meeting, v.query), [
          textField('query', 'Search transcript', query, true, 'Leave blank to read the entire transcript.'),
        ]),
        p.operation(
          'Summarize meeting',
          'transcripts.summarize',
          [],
          'Send the transcript to the gateway’s configured model to generate meeting notes · ' + title,
          { selector },
          {
            grant: 'write',
            timeout: 120000,
            done: (res) =>
              res.summary
                ? {
                    notice: 'Summary generated.',
                    next: screen('Meeting summary', (page) => summary(page, res)),
                  }
                : 'Summary requested. Refresh for the latest notes.',
          },
        ),
        !!p.host.save &&
          p.edit(
            'Export transcript',
            'transcripts.export',
            [
              pick('format', 'File format', [
                ['markdown', 'Markdown'],
                ['jsonl', 'JSON Lines'],
              ]),
            ],
            'Save a copy of this meeting on your Mac · ' + title,
            async (v) => {
              const result = await p.call(
                'transcripts.export',
                { selector, format: v.format },
                'write',
                30000,
              )
              return save(
                p,
                text(result.filename) || title,
                decoded(result.data),
                v.format === 'markdown' ? 'md' : 'jsonl',
              )
            },
            { grant: 'write' },
          ),
      ),
    ])
    summary(p, d)
    p.group(
      query ? 'Matches for “' + query + '”' : 'Speech',
      list.length
        ? list.map((u) =>
            body(
              parts(
                label(u, 'speakerLabel', 'speakerId') || 'Unknown speaker',
                date(u.startedAt) || u.startedAt,
                u.sequence,
              ),
              string(u.text),
            ),
          )
        : [row(query ? 'No matches' : 'No speech captured')],
    )
    if (next && next !== cursor)
      p.group('Continue', [row('Next lines', '', p.link('Next lines', transcript(meeting, query, next)))])
  })
}
export function meetingFilters(v: Values) {
  const params: Data = {}
  if (v.query) params.query = v.query.slice(0, 256)
  for (const k of ['providerId', 'accountId', 'agentId']) if (v[k]) params[k] = v[k]
  for (const k of ['startedAfter', 'startedBefore']) {
    if (!v[k]) continue
    const raw = v[k]
    const bare = /^\d{4}-\d\d-\d\d$/.test(raw)
    if (
      !Number.isFinite(Date.parse(raw)) ||
      (bare ? new Date(raw).toISOString().slice(0, 10) !== raw : !/^\d{4}-\d\d-\d\dT/.test(raw))
    )
      throw Error('Enter a date as YYYY-MM-DD or an ISO timestamp.')
    params[k] = bare ? raw + 'T00:00:00.000Z' : raw
  }
  if (
    params.startedAfter &&
    params.startedBefore &&
    Date.parse(text(params.startedAfter)) >= Date.parse(text(params.startedBefore))
  )
    throw Error('Choose an end date after the start date.')
  return params
}
async function list(p: Page, params: Data = {}, cursor = '') {
  const d = await p.call('transcripts.list', { limit: 40, ...params, ...(cursor ? { cursor } : {}) })
  const entries = rows(d.sessions).filter((d) => text(d.selector))
  const days = new Map<string, Data[]>()
  for (const entry of entries) {
    const start = Date.parse(text(entry.startedAt))
    const day = Number.isFinite(start)
      ? new Date(start).toLocaleDateString(undefined, { dateStyle: 'long' })
      : 'Undated'
    if (!days.has(day)) days.set(day, [])
    days.get(day)!.push(entry)
  }
  if (!entries.length) p.group('Transcripts', [row('No meetings found')])
  for (const [day, meetings] of days)
    p.group(
      day,
      meetings.map((d) =>
        row(
          label(d, 'title', 'selector'),
          parts(
            label(d, 'providerName', 'providerId'),
            date(d.startedAt),
            d.active ? 'Live capture' : date(d.stoppedAt ?? d.endedAt),
            ...strings(d.participants),
            d.utteranceCount ? text(d.utteranceCount) + ' utterances' : '',
            d.hasSummary ? 'Summary available' : '',
            d.overview,
          ),
          p.can('transcripts.get') && p.link('Read transcript', transcript(d)),
        ),
      ),
    )
  const next = text(d.nextCursor)
  if (next && next !== cursor)
    p.group('Continue', [
      row(
        'Next meetings',
        '',
        p.link(
          'Next meetings',
          screen('Meetings', (page) => list(page, params, next)),
        ),
      ),
    ])
}
export async function meetings(p: Page) {
  p.group('Meeting tools', [
    p.can('transcripts.list') &&
      row(
        'Search meetings',
        'Search transcripts and filter by source, agent and date.',
        p.link(
          'Search meetings',
          (v) => {
            const params = meetingFilters(v)
            return screen('Meeting results', (page) => list(page, params))
          },
          [
            textField('query', 'Search for', '', true),
            textField('providerId', 'Provider ID', '', true),
            textField('accountId', 'Account ID', '', true),
            textField('agentId', 'Agent ID', '', true),
            textField('startedAfter', 'Started after', '', true, 'YYYY-MM-DD or ISO timestamp'),
            textField('startedBefore', 'Started before', '', true, 'YYYY-MM-DD or ISO timestamp'),
          ],
        ),
      ),
    p.can('config.get', 'admin') &&
      row(
        'Meeting capture',
        'Configure capture on the gateway.',
        p.link('Meeting capture', screen('Configuration editor', configuration)),
      ),
    row(
      'Logbook',
      'Screen capture status, timeline and standup.',
      p.link('Logbook', screen('Logbook', logbook)),
    ),
  ])
  if (p.can('transcripts.status'))
    await p.part('Capture', async () => {
      const data = await p.call('transcripts.status')
      p.group('Meeting capture', [
        row(rows(data.active).length + ' live captures'),
        ...rows(data.providers).map((d) => row(label(d, 'name', 'providerId'), text(d.availability))),
      ])
    })
  if (p.can('transcripts.list')) await p.part('Meetings', () => list(p))
}
