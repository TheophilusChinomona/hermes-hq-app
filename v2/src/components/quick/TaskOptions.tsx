import { uiText } from '../../shared/localization'
import { isOpenClaw, isRemote } from '../../shared/availability'
import { useHQ } from '../../store'
import { Feedback, useResource } from '../ui'
import { Choices, type FormProps } from './FavoriteFields'
import { taskChoices } from './taskModel'

export function TaskOptions({ a, set }: FormProps) {
  const bots = useHQ((s) => s.bots)
  const canLoad = useHQ((s) => !isOpenClaw(s.host) && (!isRemote(s.host) || s.status === 'online'))
  const request = useResource(
    async () => (canLoad ? window.hq.call('tasks', { profile: 'default' }) : undefined),
    [canLoad],
  )
  const add = a.kind === 'add-task'
  const options = taskChoices(request.value).filter(
    ([key]) => !add || key === 'today' || key === 'upcoming' || key === 'inbox' || key.startsWith('list:'),
  )
  return (
    <>
      <Choices
        label={add ? uiText("Task list") : uiText("Filter")}
        items={options}
        value={a.taskView || (add ? '' : 'today')}
        empty={add ? uiText("No list") : uiText("Today")}
        change={(key) =>
          set({
            taskView: key || (add ? undefined : 'today'),
            taskViewName: options.find(([v]) => key === v)?.[1],
            ...(key === 'mine' ? { bot: undefined, botName: undefined } : {}),
          })
        }
      />
      {a.taskView !== 'mine' && a.taskView !== 'logbook' && (
        <Choices
          label={uiText("Assign new tasks to")}
          value={a.bot}
          empty={a.taskView === 'bots' ? uiText("Choose a Bot at entry") : uiText("Me")}
          items={bots.filter((b) => !b.members && !b.hidden).map((b) => [b.id, b.name + ' · @' + b.id])}
          change={(bot) => set({ bot: bot || undefined, botName: bots.find((b) => b.id === bot)?.name })}
        />
      )}
      {!add && (
        <label className="qa-toggle">
          <input type="checkbox" checked={!!a.flag} onChange={(e) => set({ flag: e.target.checked })} />
          {uiText("Show task notes")}
        </label>
      )}
      {request.error && <Feedback {...request} />}
    </>
  )
}
