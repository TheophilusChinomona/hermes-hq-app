import { uiText } from '../../shared/localization'
import { QRCodeSVG } from 'qrcode.react'
import { useEffect, useState } from 'react'
import type { Ops } from '../../shared/types'
import { useHQ, toast } from '../../store'
import { useAction } from './Workspace'

type Answer = Ops['channelSetup'][1]
export function ChannelSetup({
  profile,
  platform,
  disabled,
  revision,
  done,
}: {
  profile: string
  platform: string
  disabled: boolean
  revision?: string
  done: (restart: boolean) => void
}) {
  const readOnly = useHQ((s) => s.host?.readOnly)
  const [recipient, address] = useState('')
  const [review, preview] = useState<Ops['agentDelivery'][1]>()
  const [name, type] = useState('Hermes Agent')
  const [users, allow] = useState('')
  const [pair, set] = useState<Answer>()
  const [status, show] = useState('')
  const action = useAction()
  const ticket = pair?.ticket
  useEffect(
    () => () => {
      if (ticket) void window.hq.call('channelSetup', { profile, action: 'cancel', ticket }).catch(() => {})
    },
    [profile, ticket],
  )
  useEffect(() => {
    preview(undefined)
    show('')
  }, [revision, disabled])
  if (readOnly) return null
  const busy = disabled || action.busy
  return (
    <div className="agent-form">
      <button
        className="secondary"
        disabled={busy}
        onClick={() =>
          void action.run(async () => {
            const result = await window.hq.call('channelSetup', { profile, platform, action: 'test' })
            show(result.message)
          })
        }
      >
        Test saved connection
      </button>
      {revision && !['webhook', 'api_server', 'cli', 'local'].includes(platform) && (
        <details className="agent-disclosure">
          <summary>{uiText("Test message delivery")}</summary>
          <p>
            This sends one real message from @{profile} through {platform}. Provider charges may apply.
          </p>
          <label>
            Recipient or channel ID
            <input
              className="field"
              disabled={busy || !!review}
              maxLength={160}
              value={recipient}
              onChange={(e) => {
                address(e.target.value)
                show('')
              }}
            />
          </label>
          {review && (
            <p>
              Send “{review.message}” to <strong>{recipient.trim()}</strong>?
            </p>
          )}
          <div className="agent-actions">
            {review && (
              <button className="secondary" disabled={busy} onClick={() => preview(undefined)}>
                {uiText("Back")}
              </button>
            )}
            <button
              className={review ? 'primary' : 'secondary'}
              disabled={busy || !recipient.trim()}
              onClick={() =>
                void action.run(async () => {
                  show('')
                  const request = { profile, revision, platform, recipient: recipient.trim() }
                  if (!review) {
                    preview(await window.hq.call('agentDelivery', request))
                    return
                  }
                  preview(undefined)
                  const answer = await window.hq.call('agentDelivery', { ...request, ticket: review.ticket })
                  show(answer.message)
                })
              }
            >
              {review ? 'Send test message' : 'Review test message'}
            </button>
          </div>
        </details>
      )}
      {platform === 'telegram' && (
        <details className="agent-disclosure">
          <summary>{uiText("Connect using Telegram")}</summary>
          {!ticket ? (
            <>
              <label>
                Telegram Bot name
                <input className="field" maxLength={64} value={name} onChange={(e) => type(e.target.value)} />
              </label>
              <p>{uiText("Hermes shares this name with its Telegram setup service to create a private link.")}</p>
              <button
                className="secondary"
                disabled={busy || !name.trim()}
                onClick={() =>
                  void action.run(async () => {
                    show('')
                    allow('')
                    set(await window.hq.call('channelSetup', { profile, action: 'start', name }))
                  })
                }
              >
                Create setup link
              </button>
            </>
          ) : (
            <>
              <p>{pair.message}</p>
              {!pair.ready ? (
                <>
                  {pair.url && pair.url.length <= 1000 && <QRCodeSVG value={pair.url} marginSize={4}
                    size={184} title={uiText("Scan this private setup link with Telegram")} />}
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() => void window.hq.call('external', { url: pair.url! }).catch(toast)}
                  >
                    Open Telegram
                  </button>
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      void action.run(async () => {
                        const result = await window.hq.call('channelSetup', {
                          profile,
                          ticket,
                          action: 'status',
                        })
                        set({ ...pair, ...result })
                        allow(result.owner || '')
                      })
                    }
                  >
                    Check pairing
                  </button>
                </>
              ) : (
                <>
                  <label>
                    Allowed Telegram user IDs
                    <input
                      className="field"
                      value={users}
                      onChange={(e) => allow(e.target.value)}
                      placeholder={uiText("Numeric IDs, comma separated")}
                    />
                  </label>
                  <p>
                    Replace Telegram access for @{profile} with {pair.username || 'this Bot'} and the listed
                    users. Hermes may restart the gateway.
                  </p>
                  <button
                    className="primary"
                    disabled={busy || !users.trim()}
                    onClick={() =>
                      void action.run(async () => {
                        const result = await window.hq.call('channelSetup', {
                          profile,
                          ticket,
                          action: 'apply',
                          users: users.split(',').map((v) => v.trim()),
                        })
                        set(undefined)
                        toast(result.message)
                        done(!!result.restart)
                      })
                    }
                  >
                    Apply Telegram setup
                  </button>
                </>
              )}
              <button className="secondary" disabled={action.busy} onClick={() => set(undefined)}>
                Cancel pairing
              </button>
            </>
          )}
        </details>
      )}
      {status && <p role="status">{status}</p>}
      {action.feedback}
    </div>
  )
}
