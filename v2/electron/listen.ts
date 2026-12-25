// Turns sound into words on this computer, in a process of its own: a large model never slows HQ down, and its
// memory goes when it closes. It gets 16 kHz mono sound over the port and never opens a microphone, a file of
// the person's or the network.
import { readdirSync } from 'node:fs'
import { join } from 'node:path'

export type ListenInput =
  | { id: string; start: { folder: string; language: string } }
  | { id: string; audio: Uint8Array }
  | { id: string; finish: true }
  | { id: string; cancel: true }
type Handle = object
type Engine = {
  createOnlineRecognizer: (config: object) => Handle
  createOnlineStream: (recognizer: Handle) => Handle
  onlineStreamSetOption: (stream: Handle, key: string, value: string) => void
  acceptWaveformOnline: (stream: Handle, sound: { samples: Float32Array; sampleRate: number }) => void
  inputFinished: (stream: Handle) => void
  isOnlineStreamReady: (recognizer: Handle, stream: Handle) => boolean
  decodeOnlineStream: (recognizer: Handle, stream: Handle) => void
  getOnlineStreamResultAsJson: (recognizer: Handle, stream: Handle) => string
}
const rate = 16000
const [engineFile, threads] = process.argv.slice(2)
const port = process.parentPort
const engine = { exports: {} as Engine }
process.dlopen(engine, engineFile)
const speech = engine.exports

let model: { folder: string; recognizer: Handle } | undefined
let current: { id: string; stream: Handle; text: string } | undefined

function load(folder: string) {
  if (model?.folder === folder) return model.recognizer
  model = undefined
  const files = readdirSync(folder)
  const file = (start: string) => join(folder, files.find((name) => name.startsWith(start) && /\.(onnx|txt)$/.test(name))!)
  const recognizer = speech.createOnlineRecognizer({
    featConfig: { sampleRate: rate, featureDim: 80 },
    modelConfig: {
      transducer: { encoder: file('encoder'), decoder: file('decoder'), joiner: file('joiner') },
      tokens: file('tokens'),
      numThreads: +threads || 2,
      provider: 'cpu',
      debug: 0,
    },
    enableEndpoint: 0,
  })
  model = { folder, recognizer }
  return recognizer
}
function hear(samples: Float32Array) {
  const { stream } = current!, { recognizer } = model!
  speech.acceptWaveformOnline(stream, { samples, sampleRate: rate })
  while (speech.isOnlineStreamReady(recognizer, stream)) speech.decodeOnlineStream(recognizer, stream)
}
const words = () => {
  const { text } = JSON.parse(speech.getOnlineStreamResultAsJson(model!.recognizer, current!.stream)) as { text?: string }
  return (text ?? '').replace(/\s+/g, ' ').trim()
}
port.on('message', ({ data }: { data: ListenInput }) => {
  const { id } = data
  const say = (event: object) => port.postMessage({ id, line: JSON.stringify(event) })
  try {
    if ('start' in data) {
      const recognizer = load(data.start.folder)
      const stream = speech.createOnlineStream(recognizer)
      speech.onlineStreamSetOption(stream, 'language', data.start.language)
      current = { id, stream, text: '' }
      return say({ type: 'ready' })
    }
    if (current?.id !== id) return
    if ('cancel' in data) current = undefined
    else if ('audio' in data) {
      const bytes = Buffer.from(data.audio)
      hear(Float32Array.from({ length: bytes.length >> 1 }, (_, at) => bytes.readInt16LE(at * 2) / 32768))
      const text = words()
      if (text !== current.text) say({ type: 'partial', text: (current.text = text) })
      port.postMessage({ id, heard: true })
    } else {
      // The model hears the last word only with a little quiet after it.
      hear(new Float32Array(rate))
      speech.inputFinished(current.stream)
      while (speech.isOnlineStreamReady(model!.recognizer, current.stream))
        speech.decodeOnlineStream(model!.recognizer, current.stream)
      say({ type: 'final', transcript: words() })
      current = undefined
    }
  } catch {
    current = undefined
    say({ type: 'error' })
  }
})
