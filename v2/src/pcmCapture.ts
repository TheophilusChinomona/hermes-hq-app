import processor from './input-pcm.js?url&no-inline'

export async function captureFrames(
  context: AudioContext,
  source: AudioNode,
  seconds: number,
  send: (bytes: ArrayBuffer) => void,
  onError: () => void,
) {
  await context.audioWorklet.addModule(processor)
  const node = new AudioWorkletNode(context, 'hq-input-frames', {
    channelCount: 1,
    channelCountMode: 'explicit',
    numberOfOutputs: 0,
    processorOptions: { seconds },
  })
  let closed = false
  let flushed!: () => void
  const done = new Promise<void>((resolve) => {
    flushed = resolve
  })
  function release() {
    if (closed) return
    closed = true
    node.port.close()
    source.disconnect(node)
    node.disconnect()
    flushed()
  }
  node.port.onmessage = ({ data }) => {
    if (closed) return
    if (data === null) return release()
    if (data instanceof ArrayBuffer) send(data)
  }
  node.onprocessorerror = () => {
    release()
    onError()
  }
  source.connect(node)
  return {
    release,
    flush: async () => {
      if (closed) return
      node.port.postMessage('end')
      const timer = window.setTimeout(release, 350)
      await done
      window.clearTimeout(timer)
    },
  }
}
