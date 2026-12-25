import { usePresence } from '../../botPresence'
import { jobKey, type QuickAction } from '../../shared/quickActions'
import { get, modal, navigate, openAgent, selectBot, set, settings } from '../../store'
import { openRequests } from './requests'
import { taskTarget } from './taskModel'

const visible = () => get().bots.filter((b) => !b.hidden && !b.members)

/** The page behind a live card. False leaves it to the card's own launch. */
export async function openCard(a: QuickAction): Promise<boolean> {
  const profile = a.bot || 'default'
  switch (a.kind) {
    case 'tasks': {
      const { workspace } = get()
      // Tasks explains itself when it cannot be read, so open it either way.
      const list = await window.hq.call('tasks', { profile: 'default' }).catch(() => undefined)
      if (get().workspace !== workspace) return true
      const target = list ? taskTarget(a, list) : { view: undefined }
      if (!target) throw Error('This task list is unavailable. Choose another list in Edit.')
      navigate('tasks', 'default', undefined, target.view)
      return true
    }
    case 'needs-you':
      navigate('tasks', 'default', undefined, 'today')
      return true
    case 'goal':
      navigate('tasks', 'default', undefined, 'goals')
      return true
    case 'job-card':
      navigate('jobs', jobKey(a)?.profile || profile)
      return true
    case 'kanban':
      if (a.boardSlug) set({ quickBoardTarget: { profile, board: a.boardSlug, column: a.columnStatus } })
      navigate('board', profile)
      return true
    case 'gateway-status':
      openAgent('system', 'maintenance', profile)
      return true
    case 'usage':
      settings('Usage', profile)
      return true
    case 'proactivity':
      settings('Check-ins', profile)
      return true
    case 'approvals': {
      const first = openRequests(
        get().threads,
        visible().map((b) => b.id),
        a.bot,
      )[0]?.thread
      if (first) await selectBot(first.profile, first.sid)
      else navigate('chat')
      return true
    }
    case 'active-runs':
      navigate('activity', profile)
      return true
    case 'inline-ask':
      await selectBot(profile)
      return true
    case 'live-peek': {
      const { computer, browsers } = usePresence.getState()
      const bots = visible()
      const bot =
        bots.find((b) => b.id === a.bot) ||
        bots.find((b) => computer[b.id] || browsers.some((row) => row.profile === b.id)) ||
        bots[0]
      if (!bot) throw Error('Choose an available Bot.')
      modal(computer[bot.id] ? 'screen' : 'watchBrowser', bot.id)
      return true
    }
  }
  return false
}
