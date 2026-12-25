import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowDown,
  ArrowUpRight,
  ExternalLink,
  Film,
  Maximize2,
  Pin,
  Play,
  RotateCw,
  Square,
} from 'lucide-react'
import { errorText } from '../shared/identity'
import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import type { Attachment, FilePreview } from '../shared/types'
import {
  arrivedPercent,
  posterMoment,
  posterQuality,
  posterSize,
  uprightVideo,
  videoDetail,
  videoFacts,
  videoRefusal,
  videoTime,
  type VideoFacts,
} from '../shared/videoCard'
import { showFile, useHQ } from '../store'
import { usePins } from './ArtifactPins'
import { inspectAttachment } from './inspectAttachment'
import { playAlone, releasePreview, resumeVideo } from './MediaPlayer'
import { Button, Spinner } from './ui'
import './videoCard.css'

type Props = {
  file: Attachment
  chatKey: string
  related?: Attachment[]
  /** The reply is still being written, so the video may not be there yet. */
  building?: boolean
  /** Shown instead where this window can't read the file from its path. */
  children: ReactNode
}
type Stage =
  | { is: 'idle' | 'loading' | 'stopped' | 'unplayable' }
  | { is: 'open'; preview: FilePreview }
  | { is: 'refused'; reason: string }
  | { is: 'failed'; reason: string }

export function VideoCard(props: Props) {
  const { chatKey, file } = props
  const profile = useHQ((s) => s.threads[chatKey]?.profile)
  const sid = useHQ((s) => s.threads[chatKey]?.sid)
  const readable = useHQ((s) => s.host?.engine !== 'openclaw' || !file.id.startsWith('path:'))
  if (!profile || !readable || file.cached || file.missing) return <>{props.children}</>
  return (
    <Card key={JSON.stringify([profile, sid, file.path ?? file.id])} {...props} profile={profile} sid={sid} />
  )
}

function snapshot(video: HTMLVideoElement) {
  try {
    const canvas = Object.assign(
      document.createElement('canvas'),
      posterSize(video.videoWidth, video.videoHeight),
    )
    canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', posterQuality)
  } catch {
    return undefined // The length is still worth keeping when a frame can't be drawn.
  }
}

// Scrolling past a video never reads it. Its picture and length come from the
// last time it played here, and Play is what fetches and starts it.
function Card({ file, chatKey, related, building, profile, sid }: Props & { profile: string; sid?: string }) {
  const [facts, learn] = useState<VideoFacts>()
  const [stage, setStage] = useState<Stage>({ is: 'idle' })
  const [issue, fail] = useState('')
  const player = useRef<HTMLVideoElement>(null)
  // How much has arrived while an opened video cannot play yet.
  const [arriving, arrive] = useState<number>()
  const attempt = useRef(0)
  const drawn = useRef(false)
  const pins = usePins(profile)
  const pinned = pins.value?.pins.some((pin) => pin.profile === profile && pin.value === file.path)
  const path = file.path
  useEffect(() => {
    if (building || !path || !sid) return
    let active = true
    void window.hq
      .call('videoPoster', { ref: { profile, sid, path } })
      .then((saved) => active && saved && learn((now) => now ?? saved))
      .catch(() => {}) // The card works without its picture.
    return () => {
      active = false
    }
  }, [building, profile, sid, path])
  const opened = stage.is === 'open' ? stage.preview : undefined
  // A closed card, a moved chat and a failed video all let go of the file.
  useEffect(() => () => releasePreview(opened), [opened])
  useEffect(() => () => void attempt.current++, [])

  async function start() {
    const mine = ++attempt.current
    fail('')
    setStage({ is: 'loading' })
    try {
      const preview = await inspectAttachment(file, undefined, { profile, sid })
      if (mine !== attempt.current) return releasePreview(preview)
      if (preview.type !== 'video' || !preview.data) {
        releasePreview(preview)
        return unplayable()
      }
      drawn.current = false
      arrive(0)
      setStage({ is: 'open', preview })
    } catch (error) {
      if (mine !== attempt.current) return
      const reason = errorText(error),
        refused = videoRefusal(reason)
      setStage(refused ? { is: 'refused', reason: refused } : { is: 'failed', reason })
    }
  }
  function cancel() {
    attempt.current++
    arrive(undefined)
    setStage({ is: facts ? 'idle' : 'stopped' })
  }
  /** The gateway stopped answering while the video was arriving or playing. */
  function lost() {
    arrive(undefined)
    setStage({ is: 'failed', reason: uiText('The gateway stopped answering. Try again.') })
  }
  function unplayable() {
    arrive(undefined)
    setStage({ is: 'unplayable' })
    showFile(file, undefined, chatKey, related)
  }
  function expand() {
    const video = player.current
    if (video) {
      resumeVideo(file, video.currentTime > 0.25 ? video.currentTime : 0)
      video.pause()
    }
    showFile(file, undefined, chatKey, related)
  }
  async function detach() {
    const video = player.current,
      ticket = opened?.ticket
    if (!video || !ticket) return
    const was = !video.paused
    video.pause()
    try {
      await window.hq.call('mediaWindow', {
        ticket,
        position: video.currentTime,
        playing: was,
        volume: video.volume,
        muted: video.muted,
        speed: video.playbackRate,
      })
      if (player.current === video) setStage({ is: 'idle' })
    } catch (error) {
      if (player.current === video && was) void video.play().catch(() => {})
      fail(errorText(error))
    }
  }
  // A video paused in its first moments still gives its length and the frame on screen.
  function learnFrom(video: HTMLVideoElement, paused = false) {
    const due = video.currentTime >= posterMoment(video.duration)
    if (drawn.current || !video.videoWidth || (!due && !paused)) return
    drawn.current = due
    const next = videoFacts({
      poster: snapshot(video),
      duration: video.duration,
      width: video.videoWidth,
      height: video.videoHeight,
      bytes: opened?.size || undefined,
    })
    if (!next) return
    learn(next)
    if (path && sid)
      void window.hq.call('videoPoster', { ref: { profile, sid, path }, save: next }).catch(() => {})
  }

  const measure = (video: HTMLVideoElement) =>
    arrive((now) => (now === undefined ? now : arrivedPercent(video)))
  const downloading = stage.is === 'open' && arriving !== undefined
  const known = videoDetail(file.name, facts)
  const base = known === 'Video' ? uiText(known) : known
  const waiting = arriving
    ? uiText('Downloading… %@%').replace('%@', String(arriving))
    : uiText('Downloading…')
  const detail = building
    ? uiText('Preparing video…')
    : stage.is === 'loading'
      ? uiText('Downloading…')
      : downloading
        ? waiting
        : stage.is === 'refused'
          ? uiText(stage.reason)
          : stage.is === 'failed'
            ? uiText('Couldn’t load video · Retry')
            : stage.is === 'stopped'
              ? base + ' · ' + uiText('Click to load')
              : stage.is === 'unplayable'
                ? base + ' · ' + uiText('Click to open')
                : base
  const [Glyph, action, run] =
    stage.is === 'loading' || downloading
      ? ([Square, uiText('Cancel video download'), cancel] as const)
      : stage.is === 'unplayable'
        ? ([ArrowUpRight, uiText('Open video in player'), expand] as const)
        : stage.is === 'stopped'
          ? ([ArrowDown, uiText('Download and play video'), start] as const)
          : stage.is === 'failed'
            ? ([RotateCw, uiText('Retry video'), start] as const)
            : ([Play, uiText('Play video'), start] as const)
  const problem = stage.is === 'failed' ? stage.reason : issue
  return (
    <div
      className="video-card"
      data-link={path}
      data-stage={stage.is}
      role="group"
      aria-label={uiText('Video') + ', ' + file.name}
    >
      <div className="video-card-stage" data-upright={uprightVideo(facts) || undefined}>
        {facts?.poster && (
          <>
            {uprightVideo(facts) && <img className="video-card-backdrop" src={facts.poster} alt="" />}
            <img className="video-card-poster" src={facts.poster} alt="" />
          </>
        )}
        {opened && (
          <video
            ref={player}
            src={opened.data}
            crossOrigin={opened.ticket ? 'anonymous' : undefined}
            aria-label={file.name}
            controls={!downloading}
            onProgress={(e) => measure(e.currentTarget)}
            onCanPlay={() => arrive(undefined)}
            onPlaying={() => arrive(undefined)}
            autoPlay
            playsInline
            onPlay={(e) => playAlone(e.currentTarget)}
            onPause={(e) => learnFrom(e.currentTarget, true)}
            onLoadedData={(e) => {
              learnFrom(e.currentTarget)
              // Play leaves the page as the video takes its place. Keep the keyboard there.
              if (document.activeElement === document.body) e.currentTarget.focus({ preventScroll: true })
            }}
            onTimeUpdate={(e) => learnFrom(e.currentTarget)}
            onError={(e) => (e.currentTarget.error?.code === 2 ? lost() : unplayable())}
          />
        )}
        {(!opened || downloading) && !building && stage.is !== 'refused' && (
          <button
            type="button"
            className="video-card-play"
            aria-label={action}
            aria-description={file.name}
            title={action}
            onClick={(e) => {
              if (e.detail < 2) void run()
            }}
          >
            <span>
              {(stage.is === 'loading' || downloading) &&
                (arriving ? (
                  <svg className="video-card-ring" viewBox="0 0 36 36" aria-hidden>
                    <circle cx="18" cy="18" r="16" />
                    <circle cx="18" cy="18" r="16" pathLength={100} strokeDasharray={arriving + ' 100'} />
                  </svg>
                ) : (
                  <Spinner size={42} />
                ))}
              <Glyph
                size={stage.is === 'loading' || downloading ? 14 : 22}
                fill={Glyph === Play || Glyph === Square ? 'currentColor' : 'none'}
              />
            </span>
          </button>
        )}
        {!opened && !!facts?.duration && stage.is === 'idle' && (
          <small className="video-card-length">{videoTime(facts.duration)}</small>
        )}
        {pinned && (
          <span className="video-card-pin" role="img" aria-label={uiText('Pinned')}>
            <Pin size={12} fill="currentColor" />
          </span>
        )}
      </div>
      <div className="video-card-foot">
        <button
          type="button"
          className="video-card-open"
          onClick={expand}
          title={uiText('Open video in player')}
          aria-label={uiText('Open video in player') + ', ' + file.name + ', ' + detail}
        >
          <Film size={20} />
          <span>
            <strong>{file.name}</strong>
            <small role={stage.is === 'refused' ? 'status' : undefined}>{detail}</small>
          </span>
          <Maximize2 size={14} />
        </button>
        {opened?.ticket && (
          <Button
            plain
            icon={ExternalLink}
            size={15}
            label={uiText('Open in separate window')}
            onClick={() => void detach()}
          />
        )}
      </div>
      {problem && (
        <p className="video-card-problem" role="alert">
          {errorWords(problem)}
        </p>
      )}
    </div>
  )
}
