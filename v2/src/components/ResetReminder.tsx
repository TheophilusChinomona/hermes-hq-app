import { Bell, BellRing } from 'lucide-react'
import { useEffect } from 'react'
import { create } from 'zustand'
import { uiText } from '../shared/localization'
import { fill } from '../shared/modelFallback'
import type { ProviderLimits } from '../shared/usageLimits'
import { toast, useHQ } from '../store'
import { Button } from './ui'

type Allowance = ProviderLimits['windows'][number]
const useReminders = create<{ account: string; set: string[] }>(() => ({ account: '', set: [] }))
export const allowanceId = (group: ProviderLimits, w: Allowance) =>
  JSON.stringify([group.slug, group.account ?? '', w.label, !!w.modelOnly])
const useAccount = () => useHQ((s) => s.host?.pluginAccountScope ?? '')

/** Reads which of these allowances already have a reminder on this Mac. */
export function useResetReminders(ids: string[]) {
  const account = useAccount(),
    key = JSON.stringify(ids)
  useEffect(() => {
    let current = true
    void window.hq
      .call('resetReminder', { q: { action: 'list' }, ids: JSON.parse(key) })
      .then(({ set }) => {
        if (current) useReminders.setState({ account, set })
      })
      .catch(() => {
        /* The bell stays off until it is used. */
      })
    return () => {
      current = false
    }
  }, [account, key])
}

export function ResetReminder({
  group,
  window: w,
  name,
  low,
  now,
}: {
  group: ProviderLimits
  window: Allowance
  name: string
  low: boolean
  now: number
}) {
  const id = allowanceId(group, w),
    account = useAccount()
  const on = useReminders((s) => s.account === account && s.set.includes(id))
  const at = w.resetsAt
  if (at == null || at <= now) return null
  async function change() {
    try {
      const { set, denied } = await window.hq.call('resetReminder', {
        ids: [id],
        q: on
          ? { action: 'cancel', id }
          : {
              action: 'set',
              id,
              at: Math.trunc(at!),
              title: fill('%@ Has Reset', w.label),
              body: fill('%@: your %@ allowance is full again.', name, w.label.toLowerCase()),
            },
      })
      useReminders.setState((s) => ({
        account,
        set: [...(s.account === account ? s.set.filter((held) => held !== id) : []), ...set],
      }))
      if (denied)
        toast(
          uiText('Allow notifications for HQ in System Settings to be reminded when an allowance resets.'),
        )
      else if (!on) toast(uiText('HQ will remind you when it resets.'))
    } catch (e) {
      toast(e)
    }
  }
  return (
    <Button
      plain
      className="limit-remind"
      size={14}
      icon={on ? BellRing : Bell}
      aria-pressed={on}
      data-shown={on || low || undefined}
      label={uiText(on ? 'Cancel Reset Reminder' : 'Remind Me When It Resets')}
      onClick={() => void change()}
    />
  )
}
