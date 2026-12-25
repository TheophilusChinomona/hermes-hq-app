import { uiText } from '../shared/localization'
import { useState } from 'react'
import type { DashboardPage } from '../../electron/dashboard'
import { useHQ, modal } from '../store'
import { Feedback, Row, Section, useResource } from './ui'
import { InstallPlugin } from './agent/InstallPlugin'
import { Refresh, useAction } from './agent/Workspace'
import { openPluginPage, refreshPluginPages } from '../pluginPages'
import { AgentSearch } from './agent/Config'
import { brainPlugin as brain } from '../shared/gbrain'
const source = 'mrcharlesiv/hermes-hq-plugins/' + brain
export function DashboardPages({ profile, gbrain = false }: { profile: string; gbrain?: boolean }) {
  const readonly = useHQ((s) => !!s.host?.readOnly)
  const action = useAction()
  const [search, type] = useState('')
  const [review, confirm] = useState(false)
  const [rescan, attempt] = useState(false)
  const list = useResource(() => window.hq.call('dashboardPages', { action: 'list', profile }), [profile])
  const installed = useResource(async () => {
    if (!gbrain) return
    const plugins = await window.hq.rpc(profile, 'plugins.list', {})
    const entry = plugins.plugins.find((p) => p.name === brain || p.key === brain)
    if (!entry) return { state: 'install' as const }
    if (entry.enabled) return { state: 'enabled' as const }
    const key = entry.key || entry.name
    const { plugin } = await window.hq.call('pluginAction', { profile, key })
    return { state: 'disabled' as const, plugin, key }
  }, [profile, gbrain])
  const refresh = () => {
    window.dispatchEvent(new Event('hq-gbrain-changed'))
    list.reload()
    installed.reload()
    confirm(false)
  }
  const rescanPages = () =>
    action.run(async () => {
      await window.hq.call('dashboardPages', { action: 'rescan', profile })
      attempt(true)
      refresh()
    })
  const open = (p: DashboardPage) =>
    action.run(async () => {
      // The window can switch to other Bots with this page, so find them first.
      await Promise.race([refreshPluginPages(), new Promise((next) => setTimeout(next, 1500))])
      await openPluginPage(profile, p)
    })
  const enable = () =>
    action.run(async () => {
      const before = installed.value
      if (!before || before.state !== 'disabled') return
      const result = await window.hq.call('pluginAction', {
        profile,
        key: before.key,
        change: { action: 'toggle', enable: true, revision: before.plugin.revision },
      })
      if (result.refused) throw Error(result.refused.reason)
      if (!result.plugin.enabled)
        throw Error('The gateway could not confirm activation. Refresh and check the installed plugin.')
      refresh()
    }, 'GBrain enabled. Rescan for its page if it has not appeared.')
  const pages = (list.value?.pages ?? []).filter((p) =>
    gbrain
      ? p.name === brain
      : [p.name, p.label, p.description].join(' ').toLowerCase().includes(search.trim().toLowerCase()),
  )
  const state = installed.value?.state
  const ready = gbrain ? state === 'enabled' || (state === 'install' && pages.length > 0) : true
  return (
    <>
      {!gbrain && <AgentSearch label={uiText("Search plugin pages")} value={search} change={type} />}
      <Section
        title={(gbrain ? 'GBrain' : 'Plugin pages') + ' · @' + profile}
        action={<Refresh label={uiText("plugin pages")} refresh={refresh} />}
      >
        {action.feedback}
        <Feedback {...list} />
        {gbrain && <Feedback {...installed} />}
        {gbrain && (
          <p className="gateway-text">
            Search the GBrain index, read linked pages and recall facts. GBrain runs on the Hermes host and
            may use configured providers for search and sync. Results can reach the Bot’s model.
          </p>
        )}
        {ready &&
          pages.map((p) => (
            <Row
              key={p.name}
              action={
                action.busy
                  ? undefined
                  : p.name === brain && !gbrain
                    ? () => modal('plugin-page.hermes-hq-gbrain', profile)
                    : () => open(p)
              }
              detail={[p.description, p.version, p.name].filter(Boolean).join(' · ')}
            >
              {uiText("Open")} {p.label}
            </Row>
          ))}
        {gbrain && state === 'install' && !pages.length && list.value && (
          <>
            <Row detail={uiText("Install and initialize GBrain on the Hermes host, then add the HQ plugin. Bot writes and automatic recall start off.")}>
              Set up GBrain
            </Row>
            {!readonly && (
              <InstallPlugin source={source} profile={profile} label={uiText("Review GBrain plugin")} done={refresh} />
            )}
          </>
        )}
        {gbrain && installed.value?.state === 'disabled' && (
          <>
            <Row detail={uiText("This plugin is installed and turned off.")}>{uiText("GBrain is disabled")}</Row>
            {!readonly && installed.value.plugin.available && (
              <button
                className="secondary"
                disabled={action.busy}
                onClick={() => (review ? void enable() : confirm(true))}
              >
                {review ? 'Confirm enable for @' + profile : 'Enable GBrain'}
              </button>
            )}
            {review && (
              <button className="secondary" onClick={() => confirm(false)}>
                {uiText("Cancel")}
              </button>
            )}
          </>
        )}
        {ready && !pages.length && list.value && (
          <Row>
            {gbrain
              ? rescan
                ? 'The page is still missing. Check the plugin version and restart the gateway if required.'
                : 'GBrain is enabled. Rescan to load its dashboard.'
              : search
                ? 'No matching pages.'
                : 'No plugin pages were reported.'}
          </Row>
        )}
        {gbrain && (
          <Row
            action={() =>
              void window.hq.call('external', { url: 'https://github.com/garrytan/gbrain#self-hosted' })
            }
          >
            GBrain host setup guide
          </Row>
        )}
      </Section>
      {readonly ? (
        <p>{uiText("Read-only connection. Plugin writes, installation and rescans are disabled.")}</p>
      ) : (
        <>
          <p>
            Open only plugins you trust. Each page runs in a separate window and can use its own API for @
            {profile}.
          </p>
          <button className="secondary" disabled={action.busy} onClick={() => void rescanPages()}>
            Rescan for pages
          </button>
        </>
      )}
    </>
  )
}
