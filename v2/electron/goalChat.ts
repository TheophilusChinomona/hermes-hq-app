import { createHash } from 'node:crypto'
import type { CanonicalSnapshot } from '../vendor/hermes/gateway-contract.generated'
import { goalSessionTitle } from '../src/shared/goalChat'
import { taskGoal } from '../src/shared/taskActions'
import type { GoalChatRequest, ListedGoal, TaskList } from '../src/shared/tasks'

type Services = {
  owner: (profile: string) => string | undefined
  list: (request: { profile: string }) => Promise<TaskList>
  create: (
    profile: string,
    request: { title: string; hidden: true; follow_profile_config: true; request_id: string },
    verify: () => void,
  ) => Promise<CanonicalSnapshot>
  link: (link: {
    id: string
    rev: number
    bot: string
    session_id: string
  }) => Promise<Record<string, unknown>>
}

const changed = 'This goal or its Bot changed. Refresh Tasks and review it again.'

// A goal keeps one hidden chat with its lead, as a task does with its Bot. The window names the goal. The session
// and its title are made here.
export function goalChats(services: Services) {
  const pending = new Set<string>()
  return async (request: GoalChatRequest): Promise<ListedGoal> => {
    const { profile, id, rev, bot } = request
    if (
      typeof profile !== 'string' ||
      typeof bot !== 'string' ||
      typeof id !== 'string' ||
      !id ||
      id.length > 128 ||
      !Number.isSafeInteger(rev) ||
      rev < 0
    )
      throw Error(changed)
    const owner = services.owner(bot)
    const local = services.owner(profile)
    if (!owner || !local) throw Error('Open Tasks on its gateway with the lead Bot available.')
    const verify = () => {
      if (services.owner(bot) !== owner || services.owner(profile) !== local) throw Error(changed)
    }
    if (pending.has(id)) throw Error('This goal chat is already opening.')
    pending.add(id)
    try {
      const list = await services.list({ profile })
      verify()
      const matches = list.goals?.filter((g) => g.id === id) ?? []
      const goal = matches[0]
      if (
        list.enabled === false ||
        list.offline ||
        list.settings?.goals === false ||
        !list.teams ||
        matches.length !== 1 ||
        goal.rev !== rev ||
        goal.lead !== bot
      )
        throw Error(changed)
      if (goal.chat?.profile === bot) return goal
      const title = goalSessionTitle(goal)
      // One chat for a goal and its lead. Trying again after a failed save comes back to it.
      const request_id = createHash('sha256')
        .update(JSON.stringify(['hq-goal', id, goal.created_at, bot]))
        .digest('hex')
        .slice(0, 32)
      const fresh = await services.create(
        bot,
        { title, hidden: true, follow_profile_config: true, request_id },
        verify,
      )
      verify()
      const sid = fresh.stored_session_id || fresh.session_id
      if (
        !sid ||
        sid.length > 200 ||
        /[\s\u0000-\u001f]/.test(sid) ||
        (fresh.info?.profile_name && fresh.info.profile_name !== bot) ||
        (fresh.info?.title && fresh.info.title !== title) ||
        fresh.info?.archived
      )
        throw Error('Could not confirm the goal chat. No request was sent.')
      const answer = await services.link({ id, rev, bot, session_id: sid })
      verify()
      const saved = taskGoal(answer)
      if (
        saved.id !== id ||
        saved.lead !== bot ||
        saved.chat?.profile !== bot ||
        saved.chat.session_id !== sid
      )
        throw Error(changed)
      // The lead's update has its own shape in a list. It did not change here.
      return { ...saved, stands: goal.stands, next: goal.next }
    } finally {
      pending.delete(id)
    }
  }
}
