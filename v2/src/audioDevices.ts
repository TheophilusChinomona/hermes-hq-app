import { useEffect, useState } from 'react'
import { activeRoute } from './audioOutput'
import { get, pref, useHQ } from './store'
import { noteVoice } from './voiceEvents'

// The speaker and microphone of a voice conversation. Read aloud and other sounds keep the Mac's own output.
type Sink = { setSinkId?: (id: string) => Promise<void> }
const players = new Set<Sink>()
const routed = new WeakMap<Sink, string>()

async function present(kind: 'audioinput' | 'audiooutput', id: string) {
  const devices = await navigator.mediaDevices?.enumerateDevices().catch(() => [])
  return !!devices?.some((d) => d.kind === kind && d.deviceId === id)
}

/** The chosen speaker while it is connected. Without it the Mac's output plays. */
export async function conversationSpeaker() {
  const { speaker } = get().prefs
  return speaker && (await present('audiooutput', speaker)) ? speaker : ''
}

async function route(player: Sink, id: string) {
  if ((routed.get(player) ?? '') === id || !player.setSinkId) return
  routed.set(player, id)
  try {
    await player.setSinkId(id)
  } catch {
    routed.delete(player)
    noteVoice('speaker: this output could not be used')
    if (id) await player.setSinkId('').catch(() => {})
  }
}

/** Play on the conversation's speaker, and move along when it changes. Call `release` when the sound is over. */
export function onConversationSpeaker(player: Sink) {
  players.add(player)
  const ready = get().prefs.speaker
    ? conversationSpeaker().then((id) => route(player, id))
    : Promise.resolve()
  return {
    ready,
    release: () => {
      players.delete(player)
    },
  }
}

async function reroute() {
  const id = await conversationSpeaker()
  await Promise.all([...players].map((player) => route(player, id)))
}

export function chooseSpeaker(id: string) {
  pref({ speaker: id || undefined })
  noteVoice('speaker: changed by the person')
  void reroute()
}
export function chooseMicrophone(id: string) {
  pref({ microphone: id })
  noteVoice('microphone: changed by the person')
}

/** Follow both devices for as long as a conversation runs. Neither change ends it. */
export function followDevices(microphone: () => string, changed: () => void) {
  const media = navigator.mediaDevices
  if (!media?.addEventListener) return () => {}
  const now = () =>
    Promise.all([
      activeRoute(media, 'audioinput', microphone() || undefined),
      activeRoute(media, 'audiooutput'),
    ])
  let before = now()
  let open = true
  const change = async () => {
    const [[input, output], [nextInput, nextOutput]] = await Promise.all([before, now()])
    if (!open) return
    before = Promise.resolve([nextInput, nextOutput])
    if (output !== nextOutput) noteVoice('the audio output changed: the conversation goes on')
    void reroute()
    // The first list can arrive before microphone access names the devices.
    if (input && input !== nextInput) {
      noteVoice('the microphone changed: the conversation goes on')
      changed()
    }
  }
  media.addEventListener('devicechange', change)
  return () => {
    open = false
    media.removeEventListener('devicechange', change)
  }
}

/** After a microphone went away: whether that was a device change with another one to go on with. The system reports
 * the lost sound first and the new devices a moment later. */
export async function microphoneMoved(before: Promise<string | undefined>, device: string, wait = 1000) {
  const media = navigator.mediaDevices
  if (!media?.enumerateDevices) return false
  const start = await before
  const deadline = Date.now() + wait
  for (;;) {
    const now = await activeRoute(media, 'audioinput', device || undefined)
    if (device ? !now && !!(await activeRoute(media, 'audioinput')) : !!now && !!start && now !== start)
      return true
    if (Date.now() >= deadline) return false
    await new Promise((next) => setTimeout(next, 100))
  }
}

/** The microphone for a conversation. A chosen one that is not connected gives way to the Mac's own. */
export async function openMicrophone(audio: MediaTrackConstraints, device: string) {
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: { ...audio, ...(device ? { deviceId: { exact: device } } : {}) },
    })
  } catch (error) {
    if (
      !device ||
      !(error instanceof DOMException) ||
      !['OverconstrainedError', 'NotFoundError'].includes(error.name)
    )
      throw error
    noteVoice('the chosen microphone is not connected: the Mac’s microphone is used')
    return navigator.mediaDevices.getUserMedia({ audio })
  }
}

const named = (devices: MediaDeviceInfo[], kind: MediaDeviceKind, fallback: string): [string, string][] =>
  devices
    .filter(
      (d) => d.kind === kind && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications',
    )
    .map((d, i) => [d.deviceId, d.label || fallback + ' ' + (i + 1)])

export function useAudioDevices(active: boolean, words: { speaker: string; microphone: string }) {
  const speaker = useHQ((s) => s.prefs.speaker ?? '')
  const microphone = useHQ((s) => s.prefs.microphone)
  const [devices, list] = useState<MediaDeviceInfo[]>([])
  useEffect(() => {
    if (!active) return
    let open = true
    const read = () =>
      void navigator.mediaDevices
        ?.enumerateDevices()
        .then((all) => {
          if (open) list(all)
        })
        .catch(() => {})
    read()
    navigator.mediaDevices?.addEventListener('devicechange', read)
    return () => {
      open = false
      navigator.mediaDevices?.removeEventListener('devicechange', read)
    }
  }, [active])
  return {
    speaker,
    microphone,
    speakers: named(devices, 'audiooutput', words.speaker),
    microphones: named(devices, 'audioinput', words.microphone),
  }
}
