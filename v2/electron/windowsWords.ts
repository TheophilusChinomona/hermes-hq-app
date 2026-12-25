import { utilityProcess, type UtilityProcess } from 'electron'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import type { ListenInput } from './listen'
import type { OpenRecognizer } from './liveWords'
import type { SpeechModels } from './speechModels'

/** The speech engine for this processor, beside the app or, in a checkout, from its development packages. */
const engineFile = (packaged: boolean) =>
  packaged
    ? join(process.resourcesPath, 'speech', 'sherpa-onnx.node')
    : join(__dirname, '../../node_modules', `sherpa-onnx-${process.platform === 'win32' ? 'win' : process.platform}-${process.arch}`, 'sherpa-onnx.node')

type Reply = { id: string; line?: string; heard?: true }
type Engine = {
  child: UtilityProcess
  idle?: NodeJS.Timeout
  hear: Map<string, { reply: (reply: Reply) => void; fail: () => void }>
}
/** Recognizes speech with a model on this computer. The model stays loaded for a minute, so the next words start at once. */
export function modelRecognizer(models: SpeechModels, packaged: boolean) {
  let kept: Engine | undefined
  const close = () => {
    clearTimeout(kept?.idle)
    kept?.child.kill()
    kept = undefined
  }
  function engine(): Engine {
    if (kept) return kept
    const threads = Math.max(1, Math.min(4, availableParallelism() >> 1))
    const child = utilityProcess.fork(join(__dirname, 'listen.cjs'), [engineFile(packaged), String(threads)], {
      serviceName: 'HQ Speech', stdio: 'ignore',
    })
    const mine: Engine = { child, hear: new Map() }
    kept = mine
    child.on('message', (reply: Reply) => mine.hear.get(reply.id)?.reply(reply))
    child.on('exit', () => {
      clearTimeout(mine.idle)
      if (kept === mine) kept = undefined
      for (const { fail } of [...mine.hear.values()]) fail()
      mine.hear.clear()
    })
    return mine
  }
  const open: OpenRecognizer = async (q, report, fail) => {
    const found = await models.installed(q.language)
    if (!found) throw Error('Download the speech model in Voice & microphone first.')
    const own = engine()
    clearTimeout(own.idle)
    let behind = 0
    const send = (message: ListenInput) => own.child.postMessage(message)
    own.hear.set(q.id, {
      reply: ({ line, heard }) => {
        if (heard) behind--
        if (line) report(line)
      },
      fail,
    })
    send({ id: q.id, start: { folder: found.folder, language: found.language } })
    return {
      // A slow computer hears the end later than it was said. It still gets to finish.
      patience: 20_000,
      audio: (data) => {
        behind++
        // Up to a minute behind, which also covers the first load of a large model.
        if (behind > 600) fail()
        else send({ id: q.id, audio: data })
      },
      finish: () => send({ id: q.id, finish: true }),
      cancel: () => {
        if (!own.hear.delete(q.id) || kept !== own) return
        // One that is far behind would still work through the old sound first.
        if (behind > 20 && !own.hear.size) return close()
        send({ id: q.id, cancel: true })
        clearTimeout(own.idle)
        if (!own.hear.size) own.idle = setTimeout(close, 60_000)
      },
    }
  }
  return { open, close }
}
