import { onThisComputer } from './shared/computer'

const system = typeof navigator === 'undefined' || /Mac/.test(navigator.platform) ? 'darwin' : 'other'
// Keep a device identity only for the current capture or playback.
// No permission request, saved inventory, preference or gateway traffic.
type Device = Pick<MediaDeviceInfo, 'deviceId' | 'kind' | 'groupId'>
type Devices = Pick<MediaDevices, 'addEventListener' | 'removeEventListener'> & {
  enumerateDevices: () => Promise<Device[]>
}
export async function activeRoute(media: Pick<Devices, 'enumerateDevices'>, kind: 'audioinput' | 'audiooutput', device?: string) {
  try {
    const devices = (await media.enumerateDevices()).filter((d) => d.kind === kind)
    const first = device
      ? devices.find((d) => d.deviceId === device)
      : (devices.find((d) => d.deviceId === 'default') ?? devices[0])
    return first?.groupId || (first?.deviceId !== 'default' && first?.deviceId) || undefined
  } catch {
    return
  }
}

function watchRoute(
  kind: 'audioinput' | 'audiooutput',
  disconnect: () => void,
  media: Devices | undefined,
  device?: string,
) {
  if (!media?.addEventListener || !media.enumerateDevices) return () => {}
  let before = activeRoute(media, kind, device)
  let active = true
  function dispose() {
    active = false
    media?.removeEventListener('devicechange', change)
  }
  const change = async () => {
    if (!media || !active) return
    const [start, current] = await Promise.all([before, activeRoute(media, kind, device)])
    // Live calls can begin observing before permission reveals the devices.
    if (kind === 'audioinput' && !start) {
      if (current) before = Promise.resolve(current)
      return
    }
    // An unknown new route can be a speaker replacing headphones. Let the
    // listener resume deliberately instead of playing over that route.
    if (active && (!start || start !== current)) {
      dispose()
      disconnect()
    }
  }
  media.addEventListener('devicechange', change)
  return dispose
}

export function watchOutput(disconnect: () => void, media: Devices | undefined = navigator.mediaDevices) {
  return watchRoute('audiooutput', disconnect, media)
}

export function watchInput(
  device: string,
  disconnect: () => void,
  media: Devices | undefined = navigator.mediaDevices,
) {
  return watchRoute('audioinput', disconnect, media, device)
}

// Blur alone is normal during a call, including when using the Dock menu.
export function watchAudioSession(interrupt: (reason: string) => void, profile?: string, keepWhenHidden = false) {
  const hidden = () => {
    if (document.hidden) interrupt('The window was hidden.')
  }
  const off = window.hq.listen((event) => {
    if (event.kind === 'awake') interrupt(onThisComputer('Your Mac woke from sleep.', system))
    if (event.kind === 'audioInterrupted') interrupt(onThisComputer('Your Mac became inactive. Start again when ready.', system))
    if (event.kind === 'releaseTools') interrupt('The active gateway changed.')
    if (
      profile &&
      event.kind === 'connection' &&
      event.state !== 'online' &&
      (event.profile === profile || event.profile === 'default')
    )
      interrupt('Reconnect to continue.')
  })
  if (!keepWhenHidden) document.addEventListener('visibilitychange', hidden)
  return () => {
    document.removeEventListener('visibilitychange', hidden)
    off()
  }
}

export function pauseOnOutputChange(player: HTMLAudioElement) {
  let release: (() => void) | undefined
  function stop() {
    release?.()
    release = undefined
  }
  function start() {
    stop()
    const route = watchOutput(() => player.pause())
    const session = watchAudioSession(() => player.pause())
    release = () => {
      route()
      session()
    }
  }
  player.addEventListener('play', start)
  player.addEventListener('pause', stop)
  player.addEventListener('ended', stop)
  if (!player.paused) start()
  return () => {
    stop()
    player.removeEventListener('play', start)
    player.removeEventListener('pause', stop)
    player.removeEventListener('ended', stop)
  }
}
