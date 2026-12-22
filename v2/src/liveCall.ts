import { captureFrames } from './pcmCapture'
import {
  liveAnswer,
  liveGreeting,
  liveInstructions,
  liveMute,
  voiceEvent,
  type LiveEvent,
  type LiveWireProtocol,
  type VoiceEngine,
  type Spoken,
} from './shared/liveVoice'

type Capture = Awaited<ReturnType<typeof captureFrames>>
type Controls =
  | { action: 'interrupt' | 'clear' | 'respond' }
  | { action: 'answer'; call: string; text: string; status?: 'working' | 'steered' | 'cancelled' | 'not_sent' }
  | { action: 'audio'; data: ArrayBuffer }
const interrupted = 'Live voice disconnected. Check your connection before starting again.'

export class LiveCall {
  private id = crypto.randomUUID()
  private mic?: MediaStream
  private peer?: RTCPeerConnection
  private channel?: RTCDataChannel
  private output?: HTMLAudioElement
  private input?: AudioContext
  private frames?: Capture
  private playback?: AudioContext
  private playing = new Set<AudioBufferSourceNode>()
  private nextAt = 0
  private unlisten?: () => void
  private deadline = 0
  private ready = false
  private muted = false
  private silent = false
  private ended = false
  private opening = false
  private greeting = ''
  private protocol: LiveWireProtocol = 'live'
  constructor(
    private profile: string,
    private engine: VoiceEngine,
    private incoming: (event: LiveEvent) => void,
    private failure: (message: string) => void,
    private notice: (message: string) => void,
  ) {}
  private get scope() {
    return { id: this.id, profile: this.profile }
  }
  private fail(message = interrupted) {
    if (this.ended) return
    this.close()
    this.failure(message)
  }
  private receive(event: LiveEvent) {
    if (this.ended) return
    switch (event.kind) {
      case 'error':
        return this.fail('The live voice engine reported a problem. Check its settings and try again.')
      case 'closed':
        return this.fail('This voice session has ended.')
      case 'ready':
        if (this.ready) return
        window.clearTimeout(this.deadline)
        this.ready = true
        if (this.greeting && this.engine === 'gpt-live')
          this.write(liveGreeting(this.greeting, this.protocol))
        break
      case 'interrupt':
        this.flush()
        break
      case 'audio':
        if (!this.silent) this.play(event.data)
        return
    }
    this.incoming(event)
  }
  private write(frames: string[]) {
    if (this.ended || this.channel?.readyState !== 'open') return
    try {
      for (const frame of frames) this.channel.send(frame)
    } catch {
      this.fail()
    }
  }
  private control(action: Controls) {
    if (!this.ended && this.ready)
      void window.hq.call('liveVoice', { ...this.scope, ...action }).catch(() => this.fail())
  }
  async start(device: string, history: Spoken[]) {
    this.deadline = window.setTimeout(
      () => this.fail('The live voice engine did not connect. Check this Bot’s voice settings.'),
      45000,
    )
    try {
      const mic = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
          ...(device ? { deviceId: { exact: device } } : {}),
        },
      })
      if (this.ended) {
        for (const track of mic.getTracks()) track.stop()
        return
      }
      this.mic = mic
      const tracks = mic.getAudioTracks()
      if (!tracks.length || tracks.some((track) => track.readyState === 'ended' || track.muted))
        return this.fail('The microphone is unavailable. Check your input and start again.')
      for (const track of tracks) {
        track.onended = () => this.fail('The microphone disconnected.')
        // An intrinsic mute means the operating system stopped supplying data.
        // Muting with the call button only toggles track.enabled.
        track.onmute = () => this.fail('Microphone input stopped. Check your input and start again.')
      }
      if (this.engine === 'gpt-live') await this.webrtc(mic, history)
      else await this.stream(mic, history)
    } catch (error) {
      this.fail(
        error instanceof DOMException && error.name === 'NotAllowedError'
          ? 'Allow microphone access to start a voice conversation.'
          : 'Could not start live voice. Check this Bot’s engine, provider sign-in and microphone.',
      )
    }
  }
  private async webrtc(mic: MediaStream, history: Spoken[]) {
    const pc = (this.peer = new RTCPeerConnection({ iceServers: [] }))
    const output = (this.output = new Audio())
    output.autoplay = true
    output.muted = this.silent
    pc.ontrack = (event) => {
      if (this.ended || event.track.kind !== 'audio') return
      output.srcObject = event.streams[0] || new MediaStream([event.track])
      void output.play().catch(() => this.fail('Could not play live audio. Check your speakers.'))
    }
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') this.fail()
    }
    pc.addTrack(mic.getAudioTracks()[0], mic)
    const channel = (this.channel = pc.createDataChannel('oai-events'))
    channel.onmessage = ({ data }) => {
      const event = voiceEvent(data, 'gpt-live', undefined, this.protocol)
      if (event) this.receive(event)
    }
    channel.onopen = () => this.receive({ kind: 'ready' })
    channel.onerror = channel.onclose = () => this.fail()
    await pc.setLocalDescription(await pc.createOffer())
    if (pc.iceGatheringState !== 'complete')
      await new Promise<void>((resolve) => {
        const finish = () => {
          window.clearTimeout(timer)
          pc.removeEventListener('icegatheringstatechange', check)
          resolve()
        }
        const check = () => {
          if (pc.iceGatheringState === 'complete' || this.ended) finish()
        }
        const timer = window.setTimeout(finish, 2500)
        pc.addEventListener('icegatheringstatechange', check)
      })
    if (this.ended) return
    this.opening = true
    const answer = await window.hq.call('liveVoice', {
      ...this.scope,
      action: 'start',
      engine: this.engine,
      history,
      sdp: pc.localDescription?.sdp,
    })
    if (this.ended) return
    if (answer.notice) this.notice(answer.notice)
    this.greeting = answer.greeting || ''
    this.protocol = answer.protocol ?? 'live'
    if (!answer.sdp) throw Error(interrupted)
    await pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp })
  }
  private async stream(mic: MediaStream, history: Spoken[]) {
    this.unlisten = window.hq.listen((packet) => {
      if (packet.kind === 'liveVoice' && packet.id === this.id && packet.profile === this.profile)
        this.receive(packet.event)
    })
    this.opening = true
    const { rate } = await window.hq.call('liveVoice', {
      ...this.scope,
      action: 'start',
      engine: this.engine,
      history,
    })
    if (this.ended) return
    if (rate !== 16000 && rate !== 24000) throw Error(interrupted)
    const input = (this.input = new AudioContext({ sampleRate: rate }))
    this.playback = new AudioContext({ sampleRate: 24000 })
    const source = input.createMediaStreamSource(mic)
    this.frames = await captureFrames(
      input,
      source,
      0.06,
      (data) => {
        if (this.ready && !this.muted && !this.ended) this.control({ action: 'audio', data })
      },
      () => this.fail(),
    )
    if (this.ended) this.frames.release()
  }
  private play(base64: string) {
    const ctx = this.playback
    if (!ctx || this.ended || ctx.state === 'closed') return
    try {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
      if (!bytes.byteLength || bytes.byteLength % 2) return
      const samples = new Int16Array(bytes.buffer)
      const buffer = ctx.createBuffer(1, samples.length, 24000)
      const channel = buffer.getChannelData(0)
      for (let i = 0; i < samples.length; i++) channel[i] = samples[i] / 32768
      if (this.nextAt - ctx.currentTime > 18)
        return this.fail('Live playback fell behind. Reconnect to continue.')
      const node = ctx.createBufferSource()
      node.buffer = buffer
      node.connect(ctx.destination)
      this.playing.add(node)
      node.onended = () => {
        node.disconnect()
        this.playing.delete(node)
      }
      this.nextAt = Math.max(this.nextAt, ctx.currentTime + 0.015)
      node.start(this.nextAt)
      this.nextAt += buffer.duration
    } catch {
      this.fail()
    }
  }
  private flush() {
    for (const node of this.playing) {
      try {
        node.stop()
      } catch {
        /* already stopped */
      }
      node.disconnect()
    }
    this.playing.clear()
    this.nextAt = 0
  }
  setMuted(value: boolean) {
    this.muted = value
    for (const track of this.mic?.getAudioTracks() || []) track.enabled = !value
    if (this.engine === 'gpt-live') this.write(liveMute(value, this.protocol))
    else if (value) this.control({ action: 'clear' })
  }
  quiet(value: boolean) {
    this.silent = value
    if (this.output) this.output.muted = value
    if (value) this.flush()
  }
  interrupt() {
    this.flush()
    if (this.engine === 'gpt-live')
      this.write(liveInstructions('Stop speaking now and listen to the user.', this.protocol))
    else this.control({ action: 'interrupt' })
  }
  answer(call: string, text: string, status?: Extract<Controls, { action: 'answer' }>['status']) {
    if (this.engine === 'gpt-live') this.write(liveAnswer(call, text, this.protocol))
    else this.control({ action: 'answer', call, text, status })
  }
  close() {
    if (this.ended) return
    if (this.engine === 'gpt-live' && this.channel?.readyState === 'open') {
      try {
        this.channel.send('{"type":"session.close"}')
      } catch {
        /* already disconnected */
      }
    }
    this.ended = true
    clearTimeout(this.deadline)
    this.unlisten?.()
    this.frames?.release()
    this.flush()
    for (const track of this.mic?.getTracks() || []) {
      track.onended = track.onmute = null
      track.stop()
    }
    this.channel?.close()
    this.peer?.close()
    if (this.output) {
      this.output.pause()
      this.output.srcObject = null
    }
    for (const context of [this.input, this.playback])
      if (context && context.state !== 'closed') void context.close().catch(() => {})
    if (this.opening) void window.hq.call('liveVoice', { ...this.scope, action: 'close' }).catch(() => {})
  }
}
