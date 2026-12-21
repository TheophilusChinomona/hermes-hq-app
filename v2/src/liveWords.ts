import { captureFrames } from './pcmCapture'
import type { LiveSource } from './shared/liveWords'

export type RecognitionTarget = {
  profile: string
  source: LiveSource
  language: string
  conversation: boolean
  partial?: (text: string) => void
  incomplete?: () => void
}
export async function listenForWords(ctx: AudioContext, node: AudioNode, target: RecognitionTarget, current: () => boolean) {
  const { profile, source, language, conversation, partial } = target
  const scope = { profile, id: crypto.randomUUID() }
  let accepting = true,
    closed = false,
    pending = 0,
    previous = ''
  let grab: Awaited<ReturnType<typeof captureFrames>> | undefined
  let notify!: () => void
  const cancelled = new Promise<void>((resolve) => {
    notify = resolve
  })
  function cancel() {
    if (closed) return
    closed = true
    notify()
    grab?.release()
    void window.hq.call('liveWords', { ...scope, action: 'cancel' }).catch(() => {})
  }
  const ready = window.hq.call('liveWords', { ...scope, action: 'start', source, language, conversation })
  const timeout = window.setTimeout(cancel, 6000)
  let queue = ready
    .then((result) => {
      if (result.failed) cancel()
    })
    .catch(cancel)
    .finally(() => window.clearTimeout(timeout))
  function send(data: ArrayBuffer) {
    if (closed) return
    if (++pending > 65) return cancel()
    queue = queue
      .then(async () => {
        if (closed) return
        if (!current()) return cancel()
        const result = await window.hq.call('liveWords', { ...scope, action: 'audio', data })
        if (result.failed) return cancel()
        if (accepting && !closed && result.text && result.text !== previous) {
          previous = result.text
          partial?.(previous)
        }
      })
      .catch(cancel)
      .finally(() => {
        pending--
      })
  }
  try {
    grab = await captureFrames(ctx, node, 0.1, send, cancel)
    if (closed) grab.release()
  } catch {
    cancel()
  }
  return {
    cancel,
    finish: async () => {
      accepting = false
      await grab?.flush()
      if (closed) return ''
      await Promise.race([queue, cancelled])
      if (closed) return ''
      try {
        const answer = await window.hq.call('liveWords', { ...scope, action: 'finish' })
        if (answer.incomplete) target.incomplete?.()
        return closed || answer.failed ? '' : answer.text
      } catch {
        return ''
      } finally {
        cancel()
      }
    },
  }
}
