import { memoGesture } from './voiceMemo'

export type HoldIntent = ReturnType<typeof memoGesture>
type Point = { pointerId: number; clientX: number; clientY: number }
export type HoldHandlers = {
  move?: (intent: HoldIntent) => void
  up: (intent: HoldIntent) => void
  lost: () => void
}
type Target = Pick<EventTarget, 'addEventListener' | 'removeEventListener'>

/** One press on a mic button. The press can outlive the button: the recorder opens over the chat while the pointer
 * is still down, so the whole window is followed and whoever records picks the gesture up. */
export class MicHold {
  intent: HoldIntent = 'hold'
  down = true
  private handlers?: HoldHandlers
  constructor(
    private at: Point,
    private target: Target,
    private width = 360,
  ) {
    target.addEventListener('pointermove', this.move, true)
    target.addEventListener('pointerup', this.up, true)
    target.addEventListener('pointercancel', this.lost, true)
    target.addEventListener('blur', this.blur)
  }
  follow(handlers: HoldHandlers) {
    if (this.down) this.handlers = handlers
  }
  private mine = (event: Event) => (event as PointerEvent).pointerId === this.at.pointerId
  private move = (event: Event) => {
    if (!this.mine(event) || this.intent === 'lock') return
    const { clientX, clientY } = event as PointerEvent
    this.intent = memoGesture(this.width, clientX - this.at.clientX, clientY - this.at.clientY)
    this.handlers?.move?.(this.intent)
  }
  private up = (event: Event) => {
    if (this.mine(event)) this.end((handlers) => handlers.up(this.intent))
  }
  private lost = (event: Event) => {
    if (this.mine(event)) this.end((handlers) => handlers.lost(), true)
  }
  private blur = (event: Event) => {
    if (event.target === this.target) this.end((handlers) => handlers.lost(), true)
  }
  private end(tell: (handlers: HoldHandlers) => void, lost = false) {
    if (!this.down) return
    this.down = false
    this.target.removeEventListener('pointermove', this.move, true)
    this.target.removeEventListener('pointerup', this.up, true)
    this.target.removeEventListener('pointercancel', this.lost, true)
    this.target.removeEventListener('blur', this.blur)
    const handlers = this.handlers
    this.handlers = undefined
    if (handlers) tell(handlers)
    // Taken away before anything recorded. Nothing starts by itself after that.
    else if (lost) this.intent = 'cancel'
  }
}

let pending: { hold: MicHold; key: string; at: number } | undefined
/** The composer's press, for the recorder that opens next in the same chat. */
export function offerHold(hold: MicHold, key: string, now = Date.now()) {
  pending = { hold, key, at: now }
}
export function takeHold(key: string, now = Date.now()) {
  const offer = pending
  pending = undefined
  return offer && offer.key === key && now - offer.at < 5000 ? offer.hold : undefined
}
/** A plain press with the main button. Anything else keeps its usual meaning. */
export const startsHold = (event: { button: number; isPrimary: boolean; ctrlKey: boolean }) =>
  event.isPrimary && event.button === 0 && !event.ctrlKey
