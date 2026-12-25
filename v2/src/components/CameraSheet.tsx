import { useEffect, useRef, useState } from 'react'
import { Camera, Grid3x3, SwitchCamera } from 'lucide-react'
import { errorText } from '../shared/identity'
import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import type { Attachment } from '../shared/types'
import { Button, Dialog, Spinner } from './ui'
import './camera.css'

/** Whether this Mac has a camera this copy of HQ may use. A Mac without one has no Camera item at all. */
export function useCamera(menuOpen: boolean) {
  const [has, set] = useState(false)
  useEffect(() => {
    if (!menuOpen) return
    let current = true
    void Promise.all([
      window.hq.call('camera', { action: 'ready' }),
      navigator.mediaDevices?.enumerateDevices() ?? [],
    ])
      .then(([{ ready }, devices]) => {
        if (current) set(ready && devices.some((device) => device.kind === 'videoinput'))
      })
      .catch(() => {})
    return () => {
      current = false
    }
  }, [menuOpen])
  return has
}

const jpeg = (source: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) =>
    source.toBlob(
      (blob) => (blob ? resolve(blob) : reject(Error(uiText('Couldn’t take the photo. Try again.')))),
      'image/jpeg',
      0.92,
    ),
  )

/** Live view, one photo, and a look at it before it joins the draft. The camera is on only while this is open. */
export function CameraSheet({
  add,
  close,
}: {
  add: (photo: Attachment) => Promise<void> | void
  close: () => void
}) {
  const video = useRef<HTMLVideoElement>(null)
  const [device, choose] = useState<string>()
  const [devices, list] = useState<MediaDeviceInfo[]>([])
  const [ready, live] = useState(false)
  const [grid, showGrid] = useState(false)
  const [shot, keep] = useState<{ blob: Blob; url: string }>()
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [attempt, retry] = useState(0)
  useEffect(() => {
    if (shot) return
    let open = true
    let stream: MediaStream | undefined
    live(false)
    fail('')
    async function start() {
      try {
        const { ready, denied } = await window.hq.call('camera', { action: 'start' })
        if (!open) return
        if (!ready) throw Error(uiText('Camera preview unavailable'))
        if (denied) throw Error(uiText('Allow camera access in System Settings › Privacy & Security.'))
        const next = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            ...(device && { deviceId: { exact: device } }),
            width: { ideal: 3840 },
            height: { ideal: 2160 },
          },
        })
        if (!open) return next.getTracks().forEach((track) => track.stop())
        stream = next
        for (const track of next.getVideoTracks())
          track.onended = () => {
            if (open) {
              live(false)
              fail(uiText('The camera was disconnected.'))
            }
          }
        const view = video.current
        if (!view) return
        view.srcObject = next
        await view.play()
        const cameras = (await navigator.mediaDevices.enumerateDevices()).filter(
          (item) => item.kind === 'videoinput',
        )
        if (!open) return
        list(cameras)
        live(true)
      } catch (e) {
        if (!open) return
        const denied = e instanceof DOMException && e.name === 'NotAllowedError'
        fail(
          denied
            ? uiText('Allow camera access in System Settings › Privacy & Security.')
            : e instanceof DOMException
              ? uiText('Couldn’t start the camera.')
              : errorText(e),
        )
      }
    }
    void start()
    return () => {
      open = false
      stream?.getTracks().forEach((track) => track.stop())
      if (video.current) video.current.srcObject = null
      void window.hq.call('camera', { action: 'stop' }).catch(() => {})
    }
  }, [device, attempt, shot])
  useEffect(
    () => () => {
      if (shot) URL.revokeObjectURL(shot.url)
    },
    [shot],
  )
  async function take() {
    const view = video.current
    if (!view || !ready || !view.videoWidth || busy) return
    wait(true)
    try {
      const canvas = document.createElement('canvas')
      canvas.width = view.videoWidth
      canvas.height = view.videoHeight
      canvas.getContext('2d')!.drawImage(view, 0, 0)
      const blob = await jpeg(canvas)
      keep({ blob, url: URL.createObjectURL(blob) })
    } catch (e) {
      fail(errorText(e))
    } finally {
      wait(false)
    }
  }
  async function use() {
    if (!shot || busy) return
    wait(true)
    fail('')
    try {
      await add(
        await window.hq.call('stage', {
          name: 'camera.jpg',
          mime: 'image/jpeg',
          data: await shot.blob.arrayBuffer(),
        }),
      )
      close()
    } catch (e) {
      fail(errorText(e))
      wait(false)
    }
  }
  const at = devices.findIndex((item) => item.deviceId === device)
  return (
    <Dialog
      header
      label={uiText('Camera')}
      className="camera-sheet"
      onClose={() => {
        if (!busy) close()
      }}
      footer={
        shot ? (
          <>
            <button className="secondary" disabled={busy} onClick={() => keep(undefined)}>
              {uiText('Retake')}
            </button>
            <button className="primary" data-focus disabled={busy} onClick={() => void use()}>
              {busy ? <Spinner /> : uiText('Use Photo')}
            </button>
          </>
        ) : (
          <>
            {devices.length > 1 && (
              <Button
                icon={SwitchCamera}
                label={uiText('Switch camera')}
                title={devices[(Math.max(0, at) + 1) % devices.length].label || uiText('Switch camera')}
                onClick={() => choose(devices[(Math.max(0, at) + 1) % devices.length].deviceId)}
              />
            )}
            <Button
              icon={Grid3x3}
              label={uiText('Grid Overlay')}
              aria-pressed={grid}
              onClick={() => showGrid(!grid)}
            />
            <span className="spacer" />
            <button className="primary" data-focus disabled={!ready || busy} onClick={() => void take()}>
              <Camera size={16} /> {uiText('Take photo')}
            </button>
          </>
        )
      }
    >
      <div className="dialog-body">
        <div className="camera-view">
          {shot ? (
            <img src={shot.url} alt={uiText('The photo you took')} />
          ) : (
            <video ref={video} muted playsInline aria-label={uiText('Camera preview')} />
          )}
          {!shot && grid && <span className="camera-grid" aria-hidden />}
          {!shot && !ready && !error && <Spinner />}
        </div>
        {error && (
          <p role="alert" className="error">
            {errorWords(error)}{' '}
            {!shot && (
              <button className="link" onClick={() => retry((n) => n + 1)}>
                {uiText('Try again')}
              </button>
            )}
          </p>
        )}
      </div>
    </Dialog>
  )
}
