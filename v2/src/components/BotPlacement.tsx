import { computerText } from '../computerText'
import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { uiText } from '../shared/localization'
import { fill } from '../shared/modelFallback'
import { isOpenClaw } from '../shared/availability'
import type { Bot } from '../shared/types'
import { hideBot } from '../botHide'
import { editBot, toast, useHQ } from '../store'
import { botMuteActions } from './BotMute'
import { sectionActions } from './Sidebar'
import { anchor, Menu, Row, Section, Toggle, type Action, type MenuPoint } from './ui'

/** "Until 3:40 PM", with the day once it is not today. */
export function muteValue(muted: boolean, until: number, now = Date.now(), locale?: string) {
  if (muted) return uiText('Until I unmute')
  if (!(until > now)) return uiText('Off')
  const at = new Date(until),
    today = at.toDateString() === new Date(now).toDateString()
  return fill(
    'Until %@',
    at.toLocaleString(locale, {
      hour: 'numeric',
      minute: '2-digit',
      ...(today ? {} : { weekday: 'short', month: 'short', day: 'numeric' }),
    }),
  )
}
export function useMuteValue(profile: string) {
  return useHQ((s) => muteValue(s.prefs.muted.includes(profile), s.prefs.muteUntil[profile] ?? 0))
}

function Choice({
  label,
  value,
  items,
  disabled,
  detail,
}: {
  label: string
  value: string
  items: () => Action[]
  disabled?: boolean
  detail?: string
}) {
  const [at, show] = useState<MenuPoint>()
  return (
    <Row
      detail={detail}
      right={
        <button
          className="secondary"
          disabled={disabled}
          aria-haspopup="menu"
          aria-expanded={!!at}
          aria-label={label + ', ' + value}
          onClick={(e) => show(at ? undefined : anchor(e, false, true))}
        >
          {value} <ChevronDown size={14} />
        </button>
      }
    >
      {label}
      {at && <Menu at={at} items={items()} close={() => show(undefined)} />}
    </Row>
  )
}

/** Bot Info: how loud this Bot is and where it sits. The same choices as its row's menu. */
export function BotPlacement({ bot }: { bot: Bot }) {
  const claw = useHQ((s) => isOpenClaw(s.host))
  const locked = useHQ((s) => s.status !== 'online' || (!!s.host?.readOnly && !isOpenClaw(s.host)))
  const mute = useMuteValue(bot.id)
  const [saving, wait] = useState(false)
  async function change(changes: Parameters<typeof editBot>[1]) {
    if (saving) return
    wait(true)
    try {
      await editBot(bot.id, changes)
    } catch (e) {
      toast(e)
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <Section title={uiText('Notifications')}>
        <Choice
          label={uiText('Mute Notifications')}
          value={mute}
          items={() => botMuteActions(bot).flatMap((item) => item.sub ?? [item])}
          detail={computerText('Only on this Mac. Approval requests still notify you.')}
        />
        {!claw && (
          <Row
            right={
              <Toggle
                label={uiText('Alert When It Uses Its Computer')}
                on={bot.computerAlert !== false}
                disabled={locked || saving}
                change={(on) => void change({ computerAlert: on })}
              />
            }
          >
            {uiText('Alert When It Uses Its Computer')}
          </Row>
        )}
      </Section>
      <Section title={uiText('Organize')}>
        <Row
          right={
            <Toggle
              label={uiText('Show in Bots')}
              on={!bot.hidden}
              disabled={locked || saving}
              change={(on) => (on ? void change({ hidden: false }) : void hideBot(bot))}
            />
          }
        >
          {uiText('Show in Bots')}
        </Row>
        <Choice
          label={uiText('Section')}
          value={bot.section === 'Unassigned' ? uiText('Unassigned') : bot.section}
          items={() => sectionActions(bot)}
          disabled={locked}
        />
      </Section>
    </>
  )
}
