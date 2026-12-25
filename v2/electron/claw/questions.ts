import { isDeepStrictEqual } from 'node:util'
import type { ClawField } from '../../src/shared/clawTools'
import { record, string } from '../../src/shared/identity'
import {
  checklist,
  date,
  label,
  lines,
  longField,
  parts,
  pick,
  rows,
  secretField,
  selected,
  strings,
  text,
  textField,
  validKey,
  type Data,
  type Values,
  dated,
} from './fields'
import { row, screen, type Page } from './page'
import { openLink } from './wizard'
import { answering, followQuestions, justAnswered } from './answered'

const grant = 'questions'
const resolve = 'question.resolve'
const unwrap = (d: Data) => (typeof d.question === 'object' ? record(d.question) : d)
const privateInput = (d: Data) => d.isSecret === true || !!d.secretStore
const pending = (d: Data) =>
  (!d.status || d.status === 'pending') &&
  (d.expiresAtMs == null ||
    (typeof d.expiresAtMs === 'number' && Number.isFinite(d.expiresAtMs) && d.expiresAtMs > Date.now()))
async function inbox(p: Page) {
  const response = await p.call('question.list', {}, grant)
  return rows(response.questions ?? response.items)
    .map(unwrap)
    .filter((d) => text(d.id) && rows(d.questions).length && pending(d))
}
async function current(p: Page, id: string) {
  const d = p.can('question.get', grant)
    ? unwrap(await p.call('question.get', { id }, grant))
    : (await inbox(p)).find((q) => q.id === id)
  if (!d || d.id !== id || !pending(d) || !rows(d.questions).length)
    throw Error('This question is no longer waiting for an answer.')
  return d
}
function questionFields(d: Data) {
  const fields: ClawField[] = []
  const ids = new Set<string>()
  let hosts: string[] | undefined
  const prompts = rows(d.questions).map((q, i) => {
    const id = text(q.questionId)
    if (!validKey(id) || !text(q.question) || ids.has(id))
      throw Error('The gateway sent an incomplete question.')
    ids.add(id)
    const title = parts(q.header, q.question)
    const secret = privateInput(q)
    const store = record(q.secretStore)
    const choices = rows(q.options).filter((o) => text(o.label))
    const value = (o: Data) => string(o.value) || text(o.label)
    const defaults = secret ? [] : strings(q.defaultAnswers)
    const indexes = choices.flatMap((c, i) => (defaults.includes(value(c)) ? [i] : []))
    const key = 'pick' + i,
      entry = 'answer' + i
    const multi = !!q.multiSelect
    const choice = multi
      ? checklist(
          key,
          title,
          choices.map((o) => ({ label: text(o.label), detail: text(o.description) })),
          indexes,
          true,
        )
      : pick(
          key,
          title,
          [
            ['-', 'Choose an answer'],
            ...choices.map((o, i): [string, string] => [String(i), parts(o.label, o.description)]),
          ],
          indexes.length ? String(indexes[0]) : '-',
        )
    if (choices.length) fields.push(choice)
    const preserve = secret || text(q.presentation ?? d.presentation).toLowerCase() === 'form'
    const multiline = q.answerFormat === 'lines'
    if (!choices.length || q.isOther) {
      const name = choices.length ? 'Other · ' + title : title
      const initial = indexes.length ? '' : defaults.join(multiline ? '\n' : ' ')
      const field =
        secret && !multiline
          ? secretField(entry, name, true)
          : longField(entry, name, initial, true, multiline ? 'One answer per line.' : undefined)
      fields.push({ ...field, private: secret, verbatim: preserve })
    }
    if (store.name && (!store.kind || store.kind === 'secret'))
      hosts = [...new Set([...(hosts ?? []), ...strings(store.allowedHosts)])]
    return (v: Values) => {
      const typed = v[entry] ?? ''
      const extra = (multiline ? typed.split(/\r?\n/) : [typed])
        .map((s) => (preserve ? s : s.trim()))
        .filter(Boolean)
      const result = choices.length
        ? multi
          ? selected(choice, v[key]).map((idx) => value(choices[idx]))
          : v[key] === '-'
            ? []
            : [value(choices[Number(v[key])])]
        : []
      if (result.length && !multi && extra.length)
        throw Error('Choose a listed answer or enter your own for ' + title + '.')
      result.push(...extra)
      if (!result.length && !q.allowEmpty) throw Error('Answer ' + title + ' before submitting.')
      return [id, result] as const
    }
  })
  if (hosts)
    fields.push(
      textField(
        'hosts',
        'Allowed hosts',
        hosts.join(', '),
        true,
        'Exact hostnames only, separated by commas.',
      ),
    )
  const build = (v: Values) => {
    const allowed = lines(v.hosts || '')
    if (
      allowed.some(
        (host) =>
          host.length > 253 ||
          !host.split('.').every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part)),
      )
    )
      throw Error('Enter exact hostnames without paths, ports or wildcards.')
    return {
      answers: { answers: Object.fromEntries(prompts.map((fn) => fn(v))) },
      ...(allowed.length ? { secretStoreAllowedHosts: allowed } : {}),
    }
  }
  // The first public answer by its label, for the Just answered list.
  const summary = (v: Values) => {
    for (const [i, q] of rows(d.questions).entries()) {
      const values = privateInput(q) ? [] : prompts[i](v)[1]
      if (values.length)
        return values
          .map((given) => text(rows(q.options).find((o) => (string(o.value) || text(o.label)) === given)?.label) || given)
          .join(', ')
    }
    return ''
  }
  return { fields, build, summary }
}
const sameQuestion = (a: Data, b: Data) =>
  isDeepStrictEqual(a.questions, b.questions) &&
  a.sessionKey === b.sessionKey &&
  a.agentId === b.agentId &&
  a.presentation === b.presentation
function detail(id: string) {
  return screen('Waiting for your answer', async (p) => {
    const d = await current(p, id)
    const questions = rows(d.questions)
    followQuestions(p, [d])
    const { fields, build, summary } = questionFields(d)
    const optional = questions.every((q) => q.allowEmpty)
    const secret = questions.some(privateInput)
    const target = parts(d.agentId && '@' + text(d.agentId), d.sessionKey, dated('Expires', d.expiresAtMs))
    const submit = async (params: Data, word: string, note = '') => {
      const latest = await current(p, id)
      if (!sameQuestion(d, latest))
        throw Error('This question changed. Refresh and review it again.')
      await answering(p, d, word, note, () => p.call(resolve, { id, ...params }, grant, 25000))
      return { notice: params.cancel ? (optional ? 'Question dismissed. Work continues.' : 'Question skipped.') : 'Answer submitted.', next: 'back' as const }
    }
    p.group(
      'Questions',
      questions.map((q) => {
        const store = record(q.secretStore),
          existing = record(q.secretStoreExisting)
        return row(
          parts(q.header, q.question),
          parts(
            privateInput(q) ? 'Private answer' : '',
            q.allowEmpty ? 'Optional' : 'Required',
            store.name,
            store.reason,
            ...strings(store.allowedHosts),
            existing.updatedBy,
            date(existing.updatedAtMs),
          ),
          !!q.url && openLink(p, text(q.url), resolve, grant, 'Open related page'),
        )
      }),
    )
    p.group('Respond', [
      row(
        target || 'Pending request',
        secret ? 'Private answers are sent only to this gateway when you confirm.' : '',
        p.edit(
          'Submit answers',
          resolve,
          fields,
          'Answer this request · ' + target,
          (v) => submit(build(v), 'Answered', summary(v)),
          {
            grant,
            sensitive: secret,
            validate: (v) => {
              build(v)
            },
          },
        ),
        p.edit(
          optional ? 'Dismiss question' : 'Skip question',
          resolve,
          [],
          'Cancel this request without submitting answers · ' + target,
          () =>
            optional
              ? submit({ cancel: true }, 'Dismissed', 'You can still answer this question later.')
              : submit({ cancel: true }, 'Skipped'),
          { grant },
        ),
      ),
    ])
  })
}
// One question with a few listed answers can be answered where it is shown. The
// review names the question, and a question that changed is refused.
function quickAnswers(p: Page, d: Data) {
  const [q, ...others] = rows(d.questions)
  const choices = rows(q.options).filter((o) => text(o.label))
  const id = text(q.questionId)
  if (
    others.length ||
    privateInput(q) ||
    q.multiSelect ||
    q.url ||
    !choices.length ||
    choices.length > 4 ||
    !validKey(id) ||
    !text(q.question)
  )
    return []
  return choices.map((o) => {
    const answer = string(o.value) || text(o.label)
    return p.edit(
      text(o.label),
      resolve,
      [],
      'Answer “' + text(q.question) + '” with ' + text(o.label) + '.',
      async () => {
        const latest = await current(p, text(d.id))
        if (!sameQuestion(d, latest)) throw Error('This question changed. Refresh and review it again.')
        await answering(p, d, 'Answered', text(o.label), () =>
          p.call(resolve, { id: d.id, answers: { answers: { [id]: [answer] } } }, grant, 25000),
        )
        return 'Answer submitted.'
      },
      { grant, hint: text(o.description) },
    )
  })
}
export async function questions(p: Page) {
  if (!p.can('question.list', grant)) return
  p.refreshAfter = 5000
  p.watch('question.requested', 'question.resolved', 'question.removed')
  const list = await inbox(p)
  followQuestions(p, list)
  p.group(
    'Waiting for you',
    list.length
      ? list.map((d) => {
          const qs = rows(d.questions)
          return {
            ...row(
              label(qs[0], 'question', 'header'),
              parts(
                d.agentId && '@' + text(d.agentId),
                qs.length > 1 ? qs.length + ' questions' : '',
                qs.some(privateInput) ? 'Private answer' : '',
                date(d.createdAtMs),
              ),
              ...quickAnswers(p, d),
              p.link('Open question', detail(text(d.id))),
            ),
            tone: 'wait' as const,
            ...(d.agentId ? { bot: text(d.agentId) } : {}),
            ask: true,
          }
        })
      : [row('No questions waiting')],
  )
  justAnswered(p, list, (id) => p.link('Answer', detail(id)))
}
