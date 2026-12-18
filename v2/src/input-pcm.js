// Runs on the audio rendering thread. The AudioContext performs resampling.
// Never connect input samples to an output channel.
class InputFrames extends AudioWorkletProcessor {
  constructor({ processorOptions }) {
    super()
    this.frame = new Int16Array(Math.round(sampleRate * processorOptions.seconds))
    this.index = 0
    this.active = true
    this.port.onmessage = () => {
      this.active = false
      if (this.index) this.emit()
      this.port.postMessage(null)
    }
  }
  emit() {
    const data = this.frame.slice(0, this.index).buffer
    this.index = 0
    this.port.postMessage(data, [data])
  }
  process(inputs) {
    if (!this.active) return false
    const current = inputs[0]?.[0]
    if (current) {
      for (const value of current) {
        this.frame[this.index++] = Math.max(-32768, Math.min(32767, Math.round(value * 32768)))
        if (this.index === this.frame.length) this.emit()
      }
    }
    return true
  }
}
registerProcessor('hq-input-frames', InputFrames)
