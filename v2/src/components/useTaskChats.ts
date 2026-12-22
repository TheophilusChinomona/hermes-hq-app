import { useEffect } from 'react'
import { useGatewayScope } from './sessionDirectory'
import { get, set, useHQ } from '../store'
import { isOpenClaw } from '../shared/availability'
import { gatewayScope } from '../sessionReads'

// A single read for the whole gateway. Keep names in memory and let Tasks
// own creation, reassignment, deletion and cross-device updates.
export function useTaskChats() {
  const scope = useGatewayScope()
  const available = useHQ(s => !!s.host && !isOpenClaw(s.host) && s.status === 'online' &&
    s.bots.some(b => b.id === 'default' && !b.members))
  useEffect(() => {
    if (!available || window.hq.utility) return
    let generation = 0
    let last = 0
    const refresh = () => {
      const ticket = ++generation
      last = Date.now()
      void window.hq.call('taskChatIndex', undefined).then(entries => {
        if (ticket !== generation || scope !== gatewayScope(get().host, get().gatewayTabs?.id)) return
        set({ taskChats: new Map(entries) })
      }).catch(() => { /* The add-on may be unavailable. Retry on focus or a task change. */ })
    }
    const focus = () => { if (Date.now() - last >= 30000) refresh() }
    refresh()
    window.addEventListener('hq.tasks.changed', refresh)
    window.addEventListener('focus', focus)
    return () => {
      ++generation
      window.removeEventListener('hq.tasks.changed', refresh)
      window.removeEventListener('focus', focus)
    }
  }, [scope, available])
}

export function useBotTasks(profile: string) {
  return useHQ(s => s.taskChats.get(profile))
}
