import { createHash } from 'node:crypto'
import { validDeckId } from '../src/shared/checkins'
import { cardReceipt } from '../src/shared/cardActions'
import { record, string } from '../src/shared/identity'
import type { Ops } from '../src/shared/types'
import { checkPath } from './checkins'
import type { Hermes } from './gateway'
import type { GatewayHttp } from './gatewayHttp'
import type { Recovery } from './recovery'
import type { Suggestions } from './suggestions'

const flat = (value: unknown) => string(value).replace(/\s+/g, ' ').trim()

/** The message that starts an offered task, as the iPhone writes it. */
export function startMessage(id: string, row: Record<string, unknown>) {
  const title = flat(row.title)
  const plan = flat(row.action_prompt) || title + '. Context: ' + flat(row.pitch)
  return (
    '[Hermes HQ proactive ' +
    id +
    ': start]\n' +
    title +
    '\n[Plan: ' +
    Array.from(plan).slice(0, 1200).join('') +
    ']'
  )
}

// Start an offered task from Favorites, where its card in the chat may not be loaded. The task is
// read again from the gateway: the window sends only its id and the title the person saw.
export function startSuggestion(
  hermes: Pick<Hermes, 'hasChat' | 'open' | 'send'>,
  http: GatewayHttp,
  recovery: Pick<Recovery, 'list' | 'track'>,
  warn: () => void,
  suggestions: Pick<Suggestions, 'start'>,
  writable: () => boolean,
) {
  const busy = new Set<string>()
  return async (q: Ops['startSuggestion'][0]): Promise<Ops['startSuggestion'][1]> => {
    const { profile, sid, generation, id, title } = q
    if (
      !validDeckId(id) ||
      !string(title) ||
      !string(sid) ||
      string(profile).startsWith('room:') ||
      !hermes.hasChat(profile, sid)
    )
      throw Error('Reopen this Bot’s chat before starting the task.')
    if (!writable()) throw Error('Reopen the original account before starting the task.')
    const key = JSON.stringify([profile, id])
    if (busy.has(key)) throw Error('This task is already being started.')
    busy.add(key)
    try {
      const chat = await hermes.open({ profile, sid })
      if (
        chat.sid !== sid ||
        chat.readonly ||
        chat.archived ||
        chat.generation !== generation ||
        chat.prompts.length ||
        chat.held
      )
        throw Error('The conversation changed. Refresh before starting the task.')
      const source = 'suggestion:' + id
      if (
        recovery
          .list()
          .some((item) => item.profile === profile && item.sid === sid && item.cardSource === source)
      )
        throw Error('A previous start has unconfirmed delivery. Check Unconfirmed messages first.')
      const overview = await http({ profile, path: checkPath + '/overview', method: 'GET' })
      const rows = Array.isArray(overview.deck_tasks) ? overview.deck_tasks.map(record) : []
      const row = rows.find((item) => item.card_id === id && item.status === 'pending')
      if (!row || string(row.title).trim().slice(0, 2048) !== title)
        throw Error('This task changed or was already handled. Refresh the card.')
      const text = startMessage(id, row)
      const label = cardReceipt(text)
      const outgoing = {
        id:
          'card-' +
          createHash('sha256')
            .update(JSON.stringify([profile, sid, id, text]))
            .digest('hex')
            .slice(0, 32),
        profile,
        sid,
        text,
        files: [],
        queued: chat.running,
      }
      const receipt = await suggestions.start(profile, id, () => {
        if (!writable() || !hermes.hasChat(profile, sid))
          throw Error('Reopen the original account before starting the task.')
        return recovery.track(
          { ...outgoing, text: label, cardSource: source },
          (assigned) => hermes.send(outgoing, assigned),
          warn,
        )
      })
      return { ...receipt, label, mark: text.split('\n', 1)[0] }
    } finally {
      busy.delete(key)
    }
  }
}
