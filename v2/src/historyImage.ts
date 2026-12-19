import { AttachmentQueue } from './shared/attachmentQueue'

const previews = new AttachmentQueue(2)

// A slow disk read or decode must never update the next chat, even if its
// message has the same row ID. Keep image bytes out of the transcript store.
export function observeHistoryImage(element: Element, ticket: string, show: (url: string) => void) {
  let revision = 0
  let stopped = false
  let decoding: HTMLImageElement | undefined
  const cancel = () => {
    revision++
    decoding?.removeAttribute('src')
    decoding = undefined
  }
  const observer = new IntersectionObserver((entries) => {
    if (stopped) return
    cancel()
    if (!entries.at(-1)?.isIntersecting) return
    const request = revision
    void previews.run(async () => {
      if (request !== revision) return
      try {
        const url = await window.hq.call('historyThumbnail', { ticket })
        if (!url || request !== revision) return
        decoding = new Image()
        decoding.src = url
        await decoding.decode()
        if (request === revision) show(url)
      } catch {
        // The label and Open action remain available for an invalid image.
      } finally {
        if (request === revision) {
          decoding = undefined
          stopped = true
          observer.disconnect()
        }
      }
    })
  })
  observer.observe(element)
  return () => {
    stopped = true
    cancel()
    observer.disconnect()
  }
}
