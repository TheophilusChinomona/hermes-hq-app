import { useEffect, useRef, useState } from 'react'
import { Cloud, LogOut, Monitor, Play, RotateCw, SlidersHorizontal, Square } from 'lucide-react'
import {
  agentAt,
  cloudHost,
  cloudPending,
  cloudStopped,
  type CloudAction,
  type CloudView,
} from '../shared/cloud'
import { cloudLine } from '../shared/cloudPrices'
import { fillWords } from '../shared/hermesUpdate'
import { errorText } from '../shared/identity'
import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import { toast, useHQ } from '../store'
import { desktopSignOut, type CloudTarget } from './CloudGateways'
import { Row, Section, Spinner } from './ui'

/** Opens the hosted Desktop of the gateway in this window. */
export async function openGatewayDesktop() {
  try {
    await window.hq.call('cloud', { kind: 'gatewayDesktop' })
  } catch (error) {
    toast(uiText(errorText(error)))
  }
}

/** A Nous-hosted gateway's agent on its own page: what it is doing, its price, its power and its settings. */
export function CloudPanel({ address, manage }: { address: string; manage: (at: CloudTarget) => void }) {
  const locked = useHQ((s) => !!s.host?.readOnly)
  const [view, show] = useState<CloudView>()
  const [error, fail] = useState('')
  const [opening, busy] = useState(false)
  const live = useRef<symbol | undefined>(undefined)
  // A list read gives way to the next request. Only one runs at a time.
  const interrupt = async () => {
    if (!live.current) return
    live.current = undefined
    await window.hq.call('gatewayCancel', undefined).catch(() => {})
  }
  useEffect(() => {
    if (opening) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = async () => {
      const token = (live.current = Symbol())
      fail('')
      try {
        const next = await window.hq.call('cloud', { kind: 'list' })
        if (live.current !== token) return
        show(next)
        const agent = agentAt(next.agents, address)
        // Nous takes a minute to start or stop one. Follow it until it settles.
        if (agent && cloudPending(agent.status)) timer = setTimeout(() => void load(), 6000)
      } catch (e) {
        if (live.current === token) fail(errorText(e))
      } finally {
        if (live.current === token) live.current = undefined
      }
    }
    void load()
    return () => {
      clearTimeout(timer)
      void interrupt()
    }
  }, [address, opening])
  const agent = agentAt(view?.agents ?? [], address)
  const offers = (action: CloudAction) => !!view?.forms.some((form) => form.action === action)
  const open = async () => {
    busy(true)
    await interrupt()
    await openGatewayDesktop()
    busy(false)
  }
  const power = (action: 'start' | 'stop' | 'restart', label: string, Icon: typeof Play) =>
    offers(action) && (
      <button type="button" className="secondary" onClick={() => manage({ address, action })}>
        <Icon size={14} aria-hidden="true" /> {uiText(label)}
      </button>
    )
  return (
    <Section title="Hermes Cloud">
      {agent ? (
        <>
          <Row
            icon={Cloud}
            className="gateway-description"
            detail={
              <>
                <span role="status">{cloudLine(agent)}</span>
                {agent.deletes && (
                  <span className="error">
                    {' '}
                    {fillWords(uiText('Nous plans to delete it (%@).'), agent.deletes)}
                  </span>
                )}
              </>
            }
          >
            {agent.name}
          </Row>
          {!locked && !cloudPending(agent.status) && (
            <div className="cloud-power">
              {cloudStopped(agent) ? (
                power('start', 'Start', Play)
              ) : (
                <>
                  {power('stop', 'Stop', Square)}
                  {power('restart', 'Restart', RotateCw)}
                </>
              )}
            </div>
          )}
          <Row
            icon={SlidersHorizontal}
            action={() => manage({ address })}
            detail={uiText('Size, storage, variables, Team Gateway and Hermes version')}
          >
            {uiText('Manage Agent')}
          </Row>
        </>
      ) : error ? (
        <Row
          icon={Cloud}
          className="gateway-description"
          detail={<span role="alert">{errorWords(error)}</span>}
          action={() => manage({ address })}
        >
          {uiText('Manage Agent')}
        </Row>
      ) : !view ? (
        <Row leading={<Spinner size={17} />}>
          <span role="status">{uiText('Checking Nous…')}</span>
        </Row>
      ) : view.account ? (
        <Row
          icon={Cloud}
          className="gateway-description"
          action={() => manage({ address })}
          detail={fillWords(
            uiText(
              'Nous Portal has no agent at %@ for the account you signed in with. It may have been deleted, or it belongs to another account.',
            ),
            cloudHost(address) ?? address,
          )}
        >
          {uiText('Not on this Nous account')}
        </Row>
      ) : (
        <Row
          icon={Cloud}
          className="gateway-description"
          action={() => manage({ address, action: 'login' })}
          detail={uiText(
            'Stop it, restart it, change its size and more, right here. Sign in to Nous Portal once to turn these on.',
          )}
        >
          {uiText('Sign In to Nous Portal')}
        </Row>
      )}
      {!locked && (
        <Row
          icon={Monitor}
          className="gateway-description"
          action={() => {
            if (!opening) void open()
          }}
          detail={uiText(
            'This agent’s full Desktop: chats, files, jobs and settings. Sign in with Nous once.',
          )}
        >
          {uiText('Open Hermes Desktop')}
        </Row>
      )}
      <Row icon={LogOut} action={() => void desktopSignOut(address).catch(toast)}>
        {uiText('Sign Out of Hermes Desktop')}
      </Row>
    </Section>
  )
}
