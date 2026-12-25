import { create } from 'zustand'

/** When this window next tries to reach its gateway by itself. Nothing while it isn't going to. */
export const useNextTry = create<{ due?: number }>(() => ({}))
export const setNextTry = (due?: number) => {
  if (useNextTry.getState().due !== due) useNextTry.setState({ due })
}
/** Whole seconds left, never less than one: the try itself says Connecting. */
export const secondsLeft = (due: number, now: number) => Math.max(1, Math.ceil((due - now) / 1000))
