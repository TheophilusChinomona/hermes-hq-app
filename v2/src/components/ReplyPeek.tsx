import { uiText } from '../shared/localization'
import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { get, selectBot, set, toast, useHQ } from '../store'
import { isForeground } from '../shared/notifications'
import { GroupFace } from './Sidebar'
import { Button } from './ui'
import './replyPeek.css'

export function ReplyPeek() {
  const peek = useHQ(s => s.peek)
  const bot = useHQ(s => s.peek && s.bots.find(b => b.id === s.peek?.profile && !b.hidden))
  const blocked = useHQ(s => !!s.peek && (
    !!s.modal || !!s.gatewayOpen || !!s.recording || s.status !== 'online' ||
    s.threads[s.peek.key]?.sid !== s.peek.sid || isForeground(s.peek.key, s, true)
  ))
  const [hover, hold] = useState(false)
  const [focus, keep] = useState(false)
  useEffect(() => {
    if (!peek) {
      hold(false)
      keep(false)
      return
    }
    const close = () => { if (get().peek === peek) set({peek: undefined}) }
    if (blocked || !bot) return close()
    const timer = hover || focus ? undefined : window.setTimeout(close, 6000)
    window.addEventListener('blur', close)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('blur', close)
    }
  }, [peek, blocked, !!bot, hover, focus])
  if (!peek || blocked || !bot) return null
  const dismiss = () => set({peek: undefined})
  return (
    <aside className="reply-peek" aria-label={uiText("New reply")} aria-live="polite"
      onMouseEnter={() => hold(true)} onMouseLeave={() => hold(false)}
      onFocus={() => keep(true)} onBlur={() => keep(false)}
      onKeyDown={e => { if(e.key === 'Escape') { e.stopPropagation(); dismiss() } }}>
      <button className="peek-chat" onClick={() => {
        if (get().peek !== peek || get().threads[peek.key]?.sid !== peek.sid) return
        dismiss()
        void selectBot(peek.profile, peek.sid).catch(toast)
      }}>
        <GroupFace bot={bot} size={36}/>
        <span><strong>{peek.title}{peek.others > 0 && ' +' + peek.others}</strong>
          <span>{peek.detail}</span>
        </span>
      </button>
      <Button plain label={uiText("Dismiss reply")} icon={X} onClick={dismiss}/>
    </aside>
  )
}
