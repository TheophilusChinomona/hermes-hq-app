import { useEffect } from 'react'
import { awakeLevel, type AwakeReason } from './shared/keepAwake'
import { offVisibilityChange, onVisibilityChange, windowHidden } from './windowVisibility'

let holds = 0
/** How many things in this window keep the Mac awake now. */
export const awakeHoldCount = () => holds

/** Keeps this Mac awake while something on screen, spoken or recorded is going on. */
export function useKeepAwake(reason: AwakeReason | undefined, active: boolean) {
  useEffect(() => {
    if (!reason || !active) return
    const token = crypto.randomUUID()
    let level: ReturnType<typeof awakeLevel>
    const tell = (next: typeof level) => {
      if (next === level) return
      level = next
      // Nothing the person did depends on this, so a refusal only means the Mac may sleep as usual.
      void window.hq.call('keepAwake', { token, reason, level }).catch(() => {})
    }
    const update = () => tell(awakeLevel(reason, !windowHidden()))
    update()
    holds++
    onVisibilityChange(update)
    return () => {
      holds--
      offVisibilityChange(update)
      tell(undefined)
    }
  }, [reason, active])
}
