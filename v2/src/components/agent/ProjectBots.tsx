import type { ProjectInfo } from '../../../vendor/hermes/gateway-contract.generated'
import { errorText } from '../../shared/identity'
import { uiText } from '../../shared/localization'
import { changeProjectBots, projectBots } from '../../shared/projectBots'
import type { Bot } from '../../shared/types'
import { useHQ } from '../../store'
import { Face, faceSize } from '../Face'
import { Row, Section, Toggle } from '../ui'
import { useAction } from './Workspace'

/** Which bots share this project. Gateways that keep a project per bot do not show it. */
export function ProjectBots({ project, bot, changed }: { project: ProjectInfo; bot: Bot; changed: (stays: boolean) => void }) {
  const bots = useHQ((s) => s.bots)
  const locked = useHQ((s) => !!s.host?.readOnly)
  const action = useAction()
  const agents = projectBots(project)
  if (!agents) return null
  const choices = bots.filter((b) => !b.members && (!b.hidden || agents.includes(b.id)))
  const unseen = agents.filter((id) => !choices.some((b) => b.id === id)).length
  const change = (id: string, on: boolean) =>
    void action.run(async () => {
      const next = changeProjectBots(agents, id, on)
      if (!next) return
      try {
        await window.hq.rpc(bot.id, 'projects.set_agents', { id: project.id, agents: next })
      } catch (e) {
        if (/-32601|method not found|unknown method/i.test(errorText(e)))
          throw Error('Update Hermes on this gateway to share a project between bots.')
        throw e
      }
      changed(next.includes(bot.id))
    })
  return (
    <Section title={uiText('Bots')}>
      {choices.map((b) => {
        const on = agents.includes(b.id)
        return (
          <Row
            key={b.id}
            leading={<Face bot={b} size={faceSize.inline} still />}
            detail={on && agents.length === 1 ? uiText('A project needs at least one bot.') : undefined}
            right={
              <Toggle
                label={uiText('Share with %@').replace('%@', b.name)}
                on={on}
                disabled={locked || action.busy || (on && agents.length === 1)}
                change={(value) => change(b.id, value)}
              />
            }
          >
            {b.name}
          </Row>
        )
      })}
      {!!unseen && <Row>{uiText('Also shared with %@ other bots.').replace('%@', String(unseen))}</Row>}
      {action.feedback}
    </Section>
  )
}
