import { useState } from 'react'
import { askBot } from '../../../addOns'
import { restartForDelegation } from '../../../shared/addOns'
import { isHermesCloud } from '../../../shared/browserSetup'
import { fillWords } from '../../../shared/hermesUpdate'
import { errorText } from '../../../shared/identity'
import { uiText } from '../../../shared/localization'
import { errorWords } from '../../../shared/errorWords'
import { delegationPlugin, type Routes } from '../../../shared/modelSetup'
import type { PluginReport } from '../../../shared/plugins'
import { useHQ } from '../../../store'
import { copy, Feedback, Row, Section, useResource } from '../../ui'

const command = 'hermes plugins install NousResearch/hermes-official-plugins#advanced-delegation --enable'

/** Model routes and Profile routes come from one official plugin. It is set up here, without leaving Subagents. */
export function DelegationPlugin({
  data,
  profile,
  reload,
}: {
  data: Routes
  profile: string
  reload: () => void
}) {
  const locked = useHQ((s) => !!s.host?.readOnly || s.status !== 'online')
  const main = useHQ((s) => s.bots.find((bot) => bot.id === 'default' && !bot.members)?.name)
  const name = useHQ((s) => s.bots.find((bot) => bot.id === profile)?.name ?? '@' + profile)
  const cloud = useResource(async () => {
    const list = await window.hq.call('gatewayList', undefined)
    return isHermesCloud(list.gateways.find((gateway) => gateway.id === list.active)?.base)
  }, [])
  const found = useResource(
    async () => delegationPlugin((await window.hq.rpc(profile, 'plugins.list', {})).plugins),
    [profile, data],
  )
  const [busy, wait] = useState(false)
  const [report, review] = useState<PluginReport>()
  const [error, fail] = useState('')
  const [notice, tell] = useState('')
  async function run(action: () => Promise<string | void>) {
    if (busy) return
    wait(true)
    fail('')
    tell('')
    try {
      tell((await action()) ?? '')
    } catch (e) {
      fail(errorText(e))
    } finally {
      wait(false)
    }
  }
  const again = () => {
    reload()
    found.reload()
  }
  const install = () =>
    run(async () => {
      const next = await window.hq.call('managePlugin', {
        action: 'inspect',
        source: 'advanced-delegation',
        catalog: true,
        profile,
      })
      if (next.outcome === 'review' && next.token) review(next)
      else fail(next.description)
    })
  const confirm = () =>
    run(async () => {
      const result = await window.hq.call('managePlugin', {
        action: 'confirm',
        profile,
        token: report!.token!,
      })
      review(undefined)
      if (result.outcome !== 'done') throw Error([result.description, ...result.lines].join(' '))
      again()
      return uiText('Installed Advanced Delegation. Restart Hermes if the new modes haven’t appeared yet.')
    })
  const cancel = () => {
    if (report?.token)
      void window.hq.call('managePlugin', { action: 'cancel', profile, token: report.token }).catch(() => {})
    review(undefined)
  }
  const enable = (key: string) =>
    run(async () => {
      const { plugin } = await window.hq.call('pluginAction', { profile, key })
      const result = await window.hq.call('pluginAction', {
        profile,
        key,
        change: { action: 'toggle', enable: true, revision: plugin.revision },
      })
      if (result.refused) throw Error(result.refused.reason)
      if (!result.plugin.enabled) throw Error('Hermes did not turn on Advanced Delegation.')
      again()
      return uiText('Turned on Advanced Delegation. Restart Hermes if the new modes haven’t appeared yet.')
    })
  const restart = () =>
    run(async () => {
      const sent = await askBot('default', restartForDelegation(name))
      return fillWords(
        uiText(
          sent
            ? 'Asked %@ to restart Hermes. Click Check Again once it’s back.'
            : 'The request is waiting in the main window. Send it to %@ there, then click Check Again once Hermes is back.',
        ),
        main!,
      )
    })
  const button = (label: string, act: () => unknown, primary = true) => (
    <button
      type="button"
      className={primary ? 'primary' : 'secondary'}
      disabled={busy || locked}
      onClick={() => void act()}
    >
      {label}
    </button>
  )
  const state = found.value
  const canAsk = !!main && cloud.value === false
  return (
    <Section title={uiText('Advanced Delegation')}>
      {!state && <Feedback {...found} />}
      {report ? (
        <>
          <Row detail={report.description}>{report.title}</Row>
          {report.lines.map((line, i) => (
            <Row key={i}>{line}</Row>
          ))}
          <div className="setup-actions">
            {button(uiText('Cancel'), cancel, false)}
            {button(uiText('Install'), confirm)}
          </div>
        </>
      ) : state?.kind === 'missing' ? (
        <>
          <Row
            className="setup-plugin"
            detail={fillWords(
              uiText('Install the official plugin to unlock Model routes and Profile routes for %@.'),
              name,
            )}
            right={!locked && button(uiText(busy ? 'Checking…' : 'Install…'), install)}
          >
            {uiText('Not Installed')}
          </Row>
          {error && (
            <Row
              detail={<code>{command}</code>}
              right={button(uiText('Copy Command'), () => copy(command), false)}
            >
              {uiText('Or install it on the gateway computer')}
            </Row>
          )}
        </>
      ) : state?.kind === 'off' ? (
        <Row
          className="setup-plugin"
          detail={fillWords(uiText('Installed for %@, but turned off.'), name)}
          right={!locked && button(uiText('Turn On'), () => enable(state.key))}
        >
          {uiText('Turned off')}
        </Row>
      ) : state ? (
        <>
          <Row
            className="setup-plugin"
            detail={fillWords(
              uiText('It is on for %@, but Hermes hasn’t loaded it yet. Restart Hermes, then check again.'),
              name,
            )}
          >
            {uiText('Waiting for a restart')}
          </Row>
          <div className="setup-actions">
            {canAsk && !locked && button(fillWords(uiText('Ask %@ to Restart Hermes'), main!), restart)}
            <button type="button" className="secondary" disabled={busy} onClick={again}>
              {uiText('Check Again')}
            </button>
          </div>
        </>
      ) : null}
      {notice && (
        <Row>
          <span role="status">{notice}</span>
        </Row>
      )}
      {error && (
        <p className="error" role="alert">
          {errorWords(error)}
        </p>
      )}
    </Section>
  )
}
