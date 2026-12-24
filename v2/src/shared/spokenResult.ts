import type { LiveEvent } from './liveVoice'

const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

/** Notices when a finished result was cut off before any of it was heard, and offers it once more.
 * Whatever happens on the call, the result also stays in the chat. */
export class SpokenResult {
  private text = ''
  private cut = false
  private again = false
  private heard = ''
  say(text: string) {
    this.text = text
    this.cut = this.again = false
    this.heard = ''
  }
  /** The text to say again, once the voice has finished answering the interruption. */
  accept(event: LiveEvent) {
    if (!this.text) return
    switch (event.kind) {
      case 'audio':
        // Sound before an interruption is the result itself. After one it may be another answer.
        if (!this.cut) this.text = ''
        return
      case 'output': {
        this.heard = (this.heard + plain(event.text)).slice(-4000)
        const opening = plain(this.text).slice(0, 24)
        if (opening && this.heard.includes(opening)) this.text = ''
        return
      }
      case 'interrupt':
        if (this.again) this.text = ''
        else this.cut = true
        return
      case 'ended':
        if (!this.cut || this.again) return
        this.again = true
        this.cut = false
        this.heard = ''
        return this.text
    }
  }
}
