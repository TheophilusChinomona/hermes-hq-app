import { computerWords } from '../computerText'
import { uiText } from '../shared/localization'
import { useEffect, useState } from 'react'
import { Row } from './ui'
import { playCompletionSound } from '../completionSound'
import { toast } from '../store'
import { watchAudioSession, watchInput } from '../audioOutput'

// This meter never creates a recording or sends a clip for transcription.
export function AudioCheck({ device }: { device: string }) {
  const [active, listen] = useState(false)
  const [level, show] = useState(0)
  const [message, report] = useState('')
  useEffect(() => {
    if (!active) return
    let alive = true,
      stream: MediaStream | undefined,
      context: AudioContext | undefined,
      unwatch: (() => void) | undefined,
      timer = 0
    function close() {
      alive = false
      clearInterval(timer)
      unwatch?.()
      stream?.getTracks().forEach((t) => t.stop())
      if (context && context.state !== 'closed') void context.close()
    }
    async function start() {
      let peak = 0
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: device ? { deviceId: { exact: device } } : true,
        })
        if (!alive) {
          close()
          return
        }
        const lost = () => {
          if (!alive) return
          report('Microphone interrupted. Check your input device and try again.')
          listen(false)
        }
        for (const track of stream.getAudioTracks()) {
          track.onended = lost
          track.onmute = lost
        }
        unwatch = watchInput(device, lost)
        context = new AudioContext()
        const analyser = context.createAnalyser()
        context.createMediaStreamSource(stream).connect(analyser)
        const samples = new Float32Array(analyser.fftSize)
        const finish = performance.now() + 8000
        timer = window.setInterval(() => {
          analyser.getFloatTimeDomainData(samples)
          const n = Math.min(1, 8 * Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length))
          peak = Math.max(peak, n)
          show(n)
          if (performance.now() >= finish) {
            report(peak > 0.035 ? 'Audio detected.' : 'No sound detected. Check your input device and level.')
            listen(false)
          }
        }, 100)
      } catch {
        if (alive) {
          report('Microphone unavailable. Check input and microphone access in System Settings.')
          listen(false)
        }
      }
    }
    const stop = () => listen(false)
    const release = watchAudioSession(stop)
    window.addEventListener('blur', stop)
    void start()
    return () => {
      window.removeEventListener('blur', stop)
      release()
      close()
    }
  }, [active, device])
  return (
    <>
      <Row
        settingFocus="Test microphone"
        action={() => {
          show(0)
          report('')
          listen(!active)
        }}
        detail={message || computerWords('Check input for eight seconds. Audio stays on this Mac and is never saved.')}
        right={active ? <meter aria-label={uiText("Microphone level")} min={0} max={1} value={level} /> : undefined}
      >
        {active ? 'Stop microphone test' : uiText("Test microphone")}
      </Row>
      <Row settingFocus="Play test sound" action={() => void playCompletionSound('soft').catch(toast)}>
        {uiText("Play test sound")}
      </Row>
    </>
  )
}
