const noSpeech = /<no speech>(\{[^}]*\})?/gi
// Gemini can transcribe its own tool call, glued to stray non-ASCII characters.
const toolCall = /[^\s\p{ASCII}]*\bcall:\s*[a-z_]+\s*\{[^}]*(\}|$)/giu
const callStart = /[^\s\p{ASCII}]*\bcall(:\s*[a-z_]*\s*)?$/iu
const leakLimit = 200

/** Keeps the words Gemini said and drops tool calls that leaked into its captions, even split over frames. */
export class GeminiCaptions {
  private open = false
  private length = 0
  private held = ''
  push(chunk: string, spoken: boolean) {
    let text = this.held + chunk
    this.held = ''
    if (this.open) text = this.tail(text, chunk.length, spoken)
    text = text.replace(noSpeech, '').replace(toolCall, (leak: string, brace: string) => {
      this.open = !brace
      this.length = leak.length
      return ''
    })
    const start = this.open ? null : callStart.exec(text)
    if (!start) return text
    this.held = start[0]
    return text.slice(0, start.index)
  }
  /** The turn ended, so held words were speech after all. */
  end() {
    const { held } = this
    this.reset()
    return held
  }
  reset() {
    this.open = false
    this.length = 0
    this.held = ''
  }
  private tail(text: string, added: number, spoken: boolean) {
    const close = text.indexOf('}')
    if (close >= 0) {
      this.open = false
      return text.slice(close + 1)
    }
    this.length += added
    if (!spoken && this.length <= leakLimit) return ''
    this.open = false
    return spoken ? text : ''
  }
}
