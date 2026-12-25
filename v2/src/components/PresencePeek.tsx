import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { fill } from '../shared/modelFallback'
import { uiText } from '../shared/localization'
import { noticeTime } from '../shared/presenceGate'
import { chatLayout } from '../shared/notifications'
import { closePresencePeek, presenceWords, usePresencePeek } from '../presenceAlerts'
import { modal, set, useHQ } from '../store'
import { Face } from './Face'
import { Button } from './ui'
import './replyPeek.css'

/** "Otto is using its browser", with Watch. It shares the reply banner's place, and the newer one wins. */
export function PresencePeek() {
  const peek = usePresencePeek((s) => s.peek)
  const bot = useHQ((s) => peek && s.bots.find((b) => b.id === peek.profile && !b.hidden))
  const reply = useHQ((s) => s.peek)
  const blocked = useHQ((s) => !!(s.modal || s.gatewayOpen || s.recording) || s.status !== 'online')
  // Its own chat says the same thing, with its own Watch.
  const opened = useHQ(
    (s) =>
      !!peek &&
      peek.kind !== 'screen' &&
      chatLayout(s).mainVisible &&
      s.threads[s.key]?.profile === peek.profile,
  )
  const dismiss = () => closePresencePeek()
  const [hover, hold] = useState(false)
  const [focus, keep] = useState(false)
  useEffect(() => {
    if (peek) set({ peek: undefined })
  }, [peek])
  useEffect(() => {
    if (reply) closePresencePeek()
  }, [reply])
  useEffect(() => {
    if (!peek) {
      hold(false)
      keep(false)
      return
    }
    if (blocked || opened || !bot) return dismiss()
    const timer = hover || focus ? undefined : window.setTimeout(dismiss, noticeTime)
    window.addEventListener('blur', dismiss)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('blur', dismiss)
    }
  }, [peek, blocked, opened, !!bot, hover, focus])
  if (!peek || blocked || opened || !bot) return null
  return (
    <aside
      className="reply-peek"
      aria-label={uiText('Computer activity')}
      aria-live="polite"
      onMouseEnter={() => hold(true)}
      onMouseLeave={() => hold(false)}
      onFocus={() => keep(true)}
      onBlur={() => keep(false)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          closePresencePeek()
        }
      }}
    >
      <button
        className="peek-chat"
        title={uiText(peek.kind === 'screen' ? 'Opens its screen' : 'Opens its browser')}
        onClick={() => {
          closePresencePeek()
          modal(peek.kind === 'screen' ? 'screen' : 'watchBrowser', bot.id)
        }}
      >
        <Face bot={bot} size={36} />
        <span>
          <span>{fill(presenceWords[peek.kind], bot.name)}</span>
        </span>
        <span className="peek-watch">{uiText('Watch')}</span>
      </button>
      <Button plain label={uiText('Dismiss')} icon={X} onClick={dismiss} />
    </aside>
  )
}
