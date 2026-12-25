import { useEffect } from 'react'
import { activeCall, type PhoneScope } from './shared/phone'
import { takesResult, waitingResult } from './shared/phoneResults'
import { uiText } from './shared/localization'
import { get, send, toast, useHQ } from './store'

const chatReady = (key: string, scope: PhoneScope) => {
  const { threads, status, host, liveTalkKey, recording } = get()
  return (
    status === 'online' && !host?.readOnly && !liveTalkKey && !recording && takesResult(threads[key], scope)
  )
}

/** Puts finished call results into the chat that asked for them. It only looks again while one is waiting. */
export function usePhoneResults({ profile, sid }: PhoneScope, key: string, enabled: boolean) {
  const online = useHQ((s) => s.status === 'online')
  useEffect(() => {
    if (!enabled || !online) return
    const scope = { profile, sid }
    let live = true,
      timer: number | undefined,
      looking = false
    const again = (ms: number) => {
      window.clearTimeout(timer)
      if (live) timer = window.setTimeout(look, ms)
    }
    async function look() {
      if (looking || !live) return
      looking = true
      let next = 0
      try {
        const { calls } = await window.hq.call('phone', { ...scope, action: 'history' })
        const call = waitingResult(calls)
        if (!call) return
        next = 3000
        if (activeCall(call.state) || !live || !chatReady(key, scope)) return
        const claim = { ...scope, id: call.id }
        const { message } = await window.hq.call('phone', { ...claim, action: 'claim' })
        if (!message) return void (next = 1500)
        window.dispatchEvent(new Event('hq-phone-change'))
        const id = crypto.randomUUID()
        const attempt: NonNullable<Parameters<typeof send>[5]> = { id }
        // A refusal here must still mark the result as not sent.
        await send(message, false, undefined, key, false, attempt).catch(() => {})
        if (
          attempt.receipt ||
          get().threads[key]?.rows.some((row) => row.id === id && row.delivery === 'unknown')
        )
          return
        await window.hq.call('phone', { ...claim, action: 'unsent' })
        window.dispatchEvent(new Event('hq-phone-change'))
        toast(uiText('The call result wasn’t sent. You can still review it in Call History.'))
      } catch {
        // The Phone calls window shows a locked history. A waiting result is tried again later.
        next = 10000
      } finally {
        looking = false
        if (next) again(next)
      }
    }
    const changed = () => again(50)
    window.addEventListener('hq-phone-change', changed)
    void look()
    return () => {
      live = false
      window.clearTimeout(timer)
      window.removeEventListener('hq-phone-change', changed)
    }
  }, [profile, sid, key, enabled, online])
}
