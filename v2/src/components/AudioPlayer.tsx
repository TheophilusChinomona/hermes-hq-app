import { useEffect, useRef, useState, type Ref } from 'react'
import { Pause, Play, RotateCw } from 'lucide-react'
import { pauseOnOutputChange } from '../audioOutput'
import { audioClock, audioKind, audioShape, audioSize } from '../shared/audioPreview'
import { uiText } from '../shared/localization'
import type { FilePreview } from '../shared/types'
import { memoSpeed, memoSpeedKey } from '../shared/voicePreferences'
import { get, pref, useHQ } from '../store'
import { stopPlayback } from '../voice'
import { Button, Spinner } from './ui'
import { Speed } from './VoiceMemo'
import './audioPlayer.css'

/** An audio file with its sound's shape as the scrubber. The shape is read once the file is open, and a file that is
 * too long or cannot be read keeps a plain line. */
export function AudioPlayer({ preview, player }: { preview: FilePreview; player: Ref<HTMLAudioElement> }) {
  const audio = useRef<HTMLAudioElement>(null)
  const [phase, show] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [playing, play] = useState(false)
  const [time, move] = useState(0)
  const [total, measure] = useState(0)
  const [shape, draw] = useState<number[]>([])
  const speed = useHQ((s) => memoSpeed(s.prefs.appearance[memoSpeedKey]))
  const { ticket, data, name, size } = preview
  useEffect(() => {
    let active = true
    show('loading')
    move(0)
    draw([])
    const release = pauseOnOutputChange(audio.current!)
    if (ticket)
      void (async () => {
        const bytes = await window.hq.call('memoAudio', { ticket })
        if (!bytes || !active) return
        const sound = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(bytes)
        if (active) draw(audioShape(sound.getChannelData(0)))
      })().catch(() => {}) // It plays without its shape.
    return () => {
      active = false
      release()
    }
  }, [ticket, data])
  useEffect(() => {
    if (audio.current) audio.current.defaultPlaybackRate = audio.current.playbackRate = speed
  }, [speed, data])
  function toggle() {
    const element = audio.current
    if (!element) return
    if (phase === 'failed') {
      show('loading')
      element.load()
      return
    }
    if (!element.paused) return element.pause()
    stopPlayback()
    void element.play().catch((error) => {
      if (!(error instanceof DOMException && error.name === 'AbortError')) show('failed')
    })
  }
  const played = total ? time / total : 0
  return (
    <div className="audio-player">
      <audio
        ref={(element) => {
          audio.current = element
          if (typeof player === 'function') player(element)
          else if (player) player.current = element
        }}
        src={data}
        crossOrigin={ticket ? 'anonymous' : undefined}
        preload="metadata"
        onLoadedMetadata={() => show('ready')}
        onDurationChange={(e) => {
          if (Number.isFinite(e.currentTarget.duration)) measure(e.currentTarget.duration)
        }}
        onTimeUpdate={(e) => move(e.currentTarget.currentTime)}
        onPlay={() => play(true)}
        onPause={() => play(false)}
        onEnded={(e) => {
          play(false)
          e.currentTarget.currentTime = 0
        }}
        onError={() => show('failed')}
      />
      <div className="audio-player-row">
        {phase === 'loading' ? (
          <span className="audio-player-wait">
            <Spinner size={18} />
          </span>
        ) : (
          <Button
            icon={phase === 'failed' ? RotateCw : playing ? Pause : Play}
            label={phase === 'failed' ? uiText('Try Again') : playing ? uiText('Pause') : uiText('Play')}
            onClick={toggle}
          />
        )}
        <div className="audio-scrub" data-shape={shape.length > 0 || undefined}>
          {shape.length > 0 && (
            <span className="audio-shape" aria-hidden>
              {shape.map((level, i) => (
                <i
                  key={i}
                  data-played={i + 0.5 <= played * shape.length || undefined}
                  style={{ height: level * 100 + '%' }}
                />
              ))}
            </span>
          )}
          <input
            type="range"
            min={0}
            max={total || 0}
            step={0.1}
            value={Math.min(time, total)}
            disabled={phase !== 'ready' || !total}
            aria-label={uiText('Position')}
            aria-valuetext={audioClock(time) + ' / ' + audioClock(total)}
            onChange={(e) => {
              const next = Number(e.target.value)
              if (audio.current) audio.current.currentTime = next
              move(next)
            }}
          />
        </div>
        <time>
          {audioClock(time)} / {audioClock(total)}
        </time>
        <Speed
          value={speed}
          change={(value) => pref({ appearance: { ...get().prefs.appearance, [memoSpeedKey]: value } })}
        />
      </div>
      <small role={phase === 'failed' ? 'alert' : undefined}>
        {phase === 'loading'
          ? uiText('Loading…')
          : phase === 'failed'
            ? uiText('Couldn’t load this recording.')
            : (size > 0 ? audioSize(size) + ' · ' : '') + audioKind(name, uiText)}
      </small>
    </div>
  )
}
