import { useEffect } from 'react'
import { uiText } from '../../shared/localization'
import type { UserDeviceView } from '../../shared/userDevice'
import { useHQ } from '../../store'
import { Row, Section, Toggle, useResource } from '../ui'
import { useAction } from './Workspace'

/** The switch for one Bot on another machine. Shown only when its gateway can use a person's own computer. */
export function UserDevice({ profile }: { profile: string }) {
  const online = useHQ((s) => s.status === 'online')
  const readOnly = useHQ((s) => s.host?.readOnly)
  const name = useHQ((s) => s.bots.find((b) => b.id === profile)?.name) || '@' + profile
  const saved = useResource<UserDeviceView>(() => window.hq.call('userDevice', { profile, action: 'status' }), [profile, online], true)
  const action = useAction()
  const { reload } = saved
  // The card in a chat and the switch in another window change the same answer.
  useEffect(() => window.hq.listen((event) => { if (event.kind === 'userDeviceChanged') reload() }), [reload])
  const { offered, mode, gateway = '' } = saved.value ?? {}
  if (!offered) return null
  const fill = (text: string, ...values: string[]) => values.reduce((all, value) => all.replace('%@', () => value), uiText(text))
  return (
    <Section title={uiText('Use of this Mac')}>
      <Row detail={<>
        {fill('Let %@ on %@ run commands, read and change files, and use apps on this Mac as you. Hermes still asks when its approvals say so.', name, gateway)}
        {mode === 'unset' && <> {uiText('Not asked yet. HQ asks the first time this Bot needs it.')}</>}
      </>} right={
        <Toggle label={uiText('Run commands on this Mac')} on={mode === 'on'} disabled={action.busy || readOnly}
          change={(on) => void action.run(async () => {
            try { saved.reloadWith(await window.hq.call('userDevice', { profile, action: 'set', on })) }
            catch (error) { reload(); throw error }
          })} />
      }>{uiText('Run commands on this Mac')}</Row>
      {action.feedback}
    </Section>
  )
}
