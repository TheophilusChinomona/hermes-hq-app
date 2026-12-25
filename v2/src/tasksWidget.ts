import { language } from './shared/localization'
import { get, useHQ } from './store'

const soon = 300

/**
 * Tells main when the desktop's Tasks widgets may have changed, and in whose words: Bots' names, the language of
 * dates and the time zone. Main reads the list itself, and reads it again every few minutes while a widget is placed.
 */
export function startTasksWidget() {
  let timer: number | undefined
  const send = () => {
    timer = undefined
    const { host, status, bots, prefs } = get()
    if (!host?.tileWidgets || status !== 'online') return
    void window.hq
      .call('tasksWidget', {
        language,
        dates: prefs.language || navigator.language,
        timezone: prefs.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone,
        bots: bots.flatMap((bot) => (bot.members ? [] : [{ id: bot.id, name: bot.name }])),
      })
      .catch(() => {
        /* Offline or a locked folder. The next change tries again. */
      })
  }
  const later = () => {
    timer ??= window.setTimeout(send, soon)
  }
  const names = (bots: ReturnType<typeof get>['bots']) =>
    bots.map((bot) => bot.id + '\0' + bot.name).join('\n')
  const stop = useHQ.subscribe((state, old) => {
    if (
      state.status !== old.status ||
      state.host?.remoteTasks !== old.host?.remoteTasks ||
      state.host?.readOnly !== old.host?.readOnly ||
      state.host?.gatewayName !== old.host?.gatewayName ||
      state.prefs.language !== old.prefs.language ||
      state.prefs.timezone !== old.prefs.timezone ||
      (state.bots !== old.bots && names(state.bots) !== names(old.bots))
    )
      later()
  })
  const off = window.hq.listen((event) => {
    if (event.kind === 'awake') later()
  })
  window.addEventListener('hq.tasks.changed', later)
  window.addEventListener('focus', later)
  later()
  return () => {
    clearTimeout(timer)
    stop()
    off()
    window.removeEventListener('hq.tasks.changed', later)
    window.removeEventListener('focus', later)
  }
}
