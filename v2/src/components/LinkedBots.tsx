import { windowHidden } from '../windowVisibility'
import { useEffect, useState } from 'react'
import { Plus, SlidersHorizontal } from 'lucide-react'
import { defaultHead } from '../hq/heads/head'
import { isRemote } from '../shared/availability'
import { normalizedColor } from '../shared/identity'
import { linkChoices, type LinkChange } from '../shared/linkedBots'
import { get, modal, set, toast, useHQ } from '../store'
import { Face } from './Face'
import { GatewaySignIn } from './GatewaySignIn'
import { OpenClawSignIn } from './OpenClawSignIn'
import { Button, Dialog, Feedback, Row, Section, Toggle, useResource } from './ui'

export function showLinkedBots() {
  if (get().modal === 'search') modal()
  set({ gatewayOpen: 'bots' })
}

export function openLinkedBot(id: string, profile: string) {
  set({ linkedTarget: { id, profile }, sidebarOpen: false })
  modal('linkedChat')
}

// Use existing window presence and opted-in background summaries. Only the
// explicit picker below can request a fresh read from closed gateways.
export function useRefreshLinkedBots() {
  const active = useHQ((s) => (!s.host ? undefined : isRemote(s.host) ? s.host.gatewayId : ''))
  const enabled = useHQ((s) => !s.gatewayOpen && s.modal !== 'linkedChat')
  const hasLinks = useHQ((s) => !!s.linkedBots?.length)
  useEffect(() => {
    if (!enabled || active === undefined || window.hq.utility) return
    let live = true
    const refresh = async () => {
      if (windowHidden()) return
      try {
        const { sources } = await window.hq.call('linkedBots', {})
        if (live && JSON.stringify(sources) !== JSON.stringify(get().linkedBots)) set({ linkedBots: sources })
      } catch {
        // Keep the last labels while the saved directory is locked.
      }
    }
    void refresh()
    const timer = hasLinks ? window.setInterval(refresh, 15000) : undefined
    window.addEventListener('focus', refresh)
    return () => {
      live = false
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [active, enabled, hasLinks])
}

export function LinkedFace({ profile, size }: { profile: string; size: number }) {
  const head = defaultHead(profile, false)
  return <Face bot={{ head, shape: 'blob', color: normalizedColor(null, profile) }} size={size} />
}

export function LinkedBotRows() {
  const sources = useHQ((s) => s.linkedBots)
  if (!sources?.length) return null
  return (
    <section className="bot-group" aria-label="Linked Bots">
      <div className="group-title">
        <span>Linked Bots</span>
        <Button
          plain
          icon={SlidersHorizontal}
          size={15}
          label="Manage linked Bots"
          onClick={showLinkedBots}
        />
      </div>
      {sources.map((source) =>
        source.bots.map((bot) => (
          <div className="bot-entry" key={JSON.stringify([source.id, bot.profile])}>
            <button
              className="bot-button"
              title={bot.name + ' · @' + bot.profile + ' · ' + source.name}
              onClick={() => void openLinkedBot(source.id, bot.profile)}
            >
              <span className="bot-portrait">
                <LinkedFace profile={bot.profile} size={40} />
              </span>
              <span className="bot-text">
                <span className="bot-name">{bot.name}</span>
                <small>
                  {source.name} · @{bot.profile}
                </small>
              </span>
            </button>
          </div>
        )),
      )}
    </section>
  )
}

export function LinkedBotsDialog({
  active,
  name,
  close,
}: {
  active: string
  name: string
  close: () => void
}) {
  const saved = useHQ((s) => s.linkedBots)
  const [query, search] = useState('')
  const [login, signIn] = useState<'hermes' | 'openclaw'>()
  const [saving, save] = useState(false)
  const result = useResource(() => window.hq.call('linkedBots', { refresh: true }), [active], true)
  const directory = result.value?.directory
  useEffect(() => {
    if (result.value) set({ linkedBots: result.value.sources })
  }, [result.value])
  const busy = result.loading || saving
  async function updateLinks(change: LinkChange) {
    if (busy) return
    save(true)
    try {
      const { sources } = await window.hq.call('linkedBots', { change })
      set({ linkedBots: sources })
    } catch (error) {
      toast(error)
    } finally {
      save(false)
    }
  }
  useEffect(() => {
    if (busy || login || !directory?.some((g) => g.id !== active && g.state === 'connecting')) return
    const timer = setTimeout(result.reload, 2000)
    return () => clearTimeout(timer)
  }, [directory, login, active, busy])
  if (login) {
    const Login = login === 'hermes' ? GatewaySignIn : OpenClawSignIn
    return (
      <Login
        initialError=""
        cancel={() => signIn(undefined)}
        close={() => {
          signIn(undefined)
          search('')
          result.reload()
        }}
      />
    )
  }
  const q = query.trim().toLocaleLowerCase()
  const others = directory?.filter((g) => g.id !== active)
  const sources = others?.map((source) => {
    const prior = saved?.find((s) => s.id === source.id)
    const bots = linkChoices(source, prior)
    const claw = source.engine === 'openclaw'
    const label = source.name + (claw ? ' · OpenClaw' : ' · Hermes')
    const matches = bots.filter((b) =>
      [label, b.name, '@' + b.profile].join(' ').toLocaleLowerCase().includes(q),
    )
    if (!matches.length && !label.toLocaleLowerCase().includes(q)) return null
    const all = prior?.all === true
    const change = (enabled: boolean, profile?: string) =>
      void updateLinks({ id: source.id, profile, enabled })
    return (
      <Section
        key={source.id}
        title={label}
        action={
          source.state !== 'online' && (
            <small>{source.state === 'connecting' ? 'Connecting…' : 'Offline'}</small>
          )
        }
      >
        {claw && (
          <Row
            className="gateway-description"
            detail="Include future Bots. Turn off to return to your individual choices."
            right={
              <Toggle
                label={'All Bots from ' + source.name}
                on={all}
                disabled={busy}
                change={(on) => change(on)}
              />
            }
          >
            All Bots
          </Row>
        )}
        {matches.map((bot) => (
          <Row
            key={bot.profile}
            leading={<LinkedFace profile={bot.profile} size={28} />}
            detail={'@' + bot.profile + ' · Main chat'}
            right={
              <Toggle
                label={bot.name + ' · @' + bot.profile + ' · ' + source.name}
                on={all || !!prior?.bots.some((b) => b.profile === bot.profile && b.individual)}
                disabled={all || busy}
                change={(on) => change(on, bot.profile)}
              />
            }
          >
            {bot.name}
          </Row>
        ))}
        {!bots.length && (
          <Row>
            {source.state === 'online' ? 'No visible Bots' : 'Refresh when the gateway is available.'}
          </Row>
        )}
      </Section>
    )
  })
  return (
    <Dialog
      header
      label="Add Bots from gateways"
      className="gateways-dialog"
      onClose={close}
      footer={
        <button className="primary" onClick={close}>
          Done
        </button>
      }
    >
      <div className="dialog-body">
        <input
          className="field"
          type="search"
          data-focus
          value={query}
          onChange={(e) => search(e.target.value)}
          placeholder="Search Bots and gateways"
          aria-label="Search Bots and gateways"
        />
        <p className="hint">
          Add Bots to {name} on this Mac. You can chat here while each Bot stays on its original gateway.
        </p>
        <div className="gateway-options">
          <span role="status">{result.loading ? 'Checking gateways…' : 'Saved gateways'}</span>
          <button className="link" onClick={result.reload} disabled={busy}>
            Refresh
          </button>
        </div>
        {result.error && <Feedback {...result} />}
        {sources}
        {others && !sources?.some(Boolean) && (
          <p className="hint">
            {others.length ? 'No matching Bots or gateways.' : 'Connect another gateway to choose its Bots.'}
          </p>
        )}
        <Section title="Connect another gateway">
          <Row icon={Plus} action={() => signIn('openclaw')}>
            Connect to OpenClaw
          </Row>
          <Row icon={Plus} action={() => signIn('hermes')}>
            Add Hermes gateway
          </Row>
        </Section>
      </div>
    </Dialog>
  )
}
