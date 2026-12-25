import { useEffect, useRef, useState } from 'react'
import { AudioLines, Mic, X } from 'lucide-react'
import { uiText } from '../shared/localization'
import { voiceTip } from '../shared/voiceTips'
import { useHQ } from '../store'
import { learn, useLesson } from '../voiceLessons'
import { Button } from './ui'
import './talkBar.css'

/** One-time tips above the message field. They take no clicks from anything else and wait until closed or learned. */
export function VoiceTip({
  chatKey,
  name,
  talk,
  mic,
}: {
  chatKey: string
  name: string
  /** The Talk button is showing. */
  talk: boolean
  /** What the microphone button beside the field does, while it shows. */
  mic?: 'memo' | 'dictate'
}) {
  const open = useHQ(
    (s) =>
      !s.prefs.hideChatTips && !s.modal && !s.gatewayOpen && !s.workspace && !s.recording && !s.liveTalkKey,
  )
  const lesson = useLesson(chatKey, talk, mic === 'memo')
  const tip = open && lesson !== 'intro' ? lesson : undefined
  // The chat settles first.
  const [settled, settle] = useState(false)
  useEffect(() => {
    if (!tip) return
    const timer = setTimeout(() => settle(true), 700)
    return () => {
      clearTimeout(timer)
      settle(false)
    }
  }, [tip, chatKey])
  const shown = settled ? tip : undefined
  // The Talk tip had its chance once its chat is left.
  const seen = useRef(false)
  if (shown === 'talk') seen.current = true
  useEffect(
    () => () => {
      if (seen.current) learn('talk')
      seen.current = false
    },
    [chatKey],
  )
  if (!shown) return null
  const { title, body } = voiceTip(shown, mic ?? 'dictate')
  const Sign = shown === 'talk' ? AudioLines : Mic
  return (
    <div className="voice-tip" role="note">
      <Sign size={16} aria-hidden />
      <span role="status">
        <strong>{uiText(title).replace('%@', () => name)}</strong> {uiText(body)}
      </span>
      <Button
        plain
        icon={X}
        size={14}
        label={shown === 'talk' ? uiText('Close Talk tip') : uiText('Close tip')}
        onClick={() => learn(shown)}
      />
    </div>
  )
}
