import { captureFrames } from './pcmCapture'
import { microphoneMoved, onConversationSpeaker, openMicrophone } from './audioDevices'
import { activeRoute } from './audioOutput'
import { noteVoice } from './voiceEvents'
import { errorText } from './shared/identity'
import {
  liveAnswer,
  liveGreeting,
  liveInstructions,
  liveMute,
  liveSay,
  voiceEvent,
  type LiveEvent,
  type LiveRefusal,
  type LiveWireProtocol,
  liveEngines,
  type VoiceControl,
  voiceLost,
  type VoiceEngine,
  type Spoken,
} from './shared/liveVoice'

type Capture = Awaited<ReturnType<typeof captureFrames>>
type Controls =
  | { action: 'interrupt' | 'clear' | 'respond' }
  | {
      action: 'answer'
      call: string
      text: string
      status?: 'working' | 'steered' | 'cancelled' | 'not_sent'
    }
  | { action: 'say'; text: string; result?: true }
  | { action: 'seed'; history: Spoken[] }
  | { action: 'audio'; data: ArrayBuffer }
/** The microphone needs the person. Another engine can take over from the rest. */
export type LiveFailure = 'microphone' | 'engine'
const processing = { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 }
const usable = (mic: MediaStream) => {
  const tracks = mic.getAudioTracks()
  return !!tracks.length && tracks.every((track) => track.readyState !== 'ended' && !track.muted)
}
const interrupted = 'Live voice disconnected. Check your connection before starting again.'

export class LiveCall {
  private id = crypto.randomUUID()
  private mic?: MediaStream
  private device = ''
  private route?: Promise<string | undefined>
  private taking = 0
  private wanted?: string
  private sender?: RTCRtpSender
  private outputs: { release: () => void }[] = []
  private peer?: RTCPeerConnection
  private channel?: RTCDataChannel
  private output?: HTMLAudioElement
  private input?: AudioContext
  private frames?: Capture
  private playback?: AudioContext
  private playing = new Set<AudioBufferSourceNode>()
  private meter?: AnalyserNode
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
  /** Why the gateway did not start this call, when it said so. */
  refused?: LiveRefusal
  /** Why the engine ended this call, when it said something the person can act on. */
  reason?: string
  constructor(
    private profile: string,
    private engine: VoiceEngine,
    private incoming: (event: LiveEvent) => void,
    private failure: (message: string, kind: LiveFailure) => void,
    private notice: (message: string) => void,
  ) {}
  private get scope() {
    return { id: this.id, profile: this.profile }
  }
  private fail(message = interrupted, kind: LiveFailure = 'engine') {
    if (this.ended) return
    noteVoice(liveEngines[this.engine] + ' stopped: ' + message)
    this.close()
    this.failure(message, kind)
  }
  private receive(event: LiveEvent) {
    if (this.ended) return
    switch (event.kind) {
      case 'error':
        if (event.message !== voiceLost) this.reason = event.message
        return this.fail(
          event.message || 'The live voice engine reported a problem. Check its settings and try again.',
        )
      case 'closed':
        return this.fail('This voice session has ended.')
      case 'ready':
        if (this.ready) return
        window.clearTimeout(this.deadline)
        this.ready = true
        if (this.greeting && this.engine === 'gpt-live')
          this.write(liveGreeting(this.greeting, this.protocol))
        this.catchUp()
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
      this.route = activeRoute(navigator.mediaDevices, 'audioinput', device || undefined)
      this.device = device
      const mic = await openMicrophone(processing, device)
      if (this.ended) {
        for (const track of mic.getTracks()) track.stop()
        return
      }
      this.mic = mic
      if (!usable(mic))
        return this.fail('The microphone is unavailable. Check your input and start again.', 'microphone')
      this.watch(mic)
      if (this.engine === 'gpt-live') await this.webrtc(mic, history)
      else await this.stream(mic, history)
    } catch (error) {
      if (!this.ended) noteVoice(liveEngines[this.engine] + ' did not start: ' + errorText(error))
      this.fail(
        this.refused?.message ??
          (error instanceof DOMException && error.name === 'NotAllowedError'
            ? 'Allow microphone access to start a voice conversation.'
            : 'Could not start live voice. Check this Bot’s engine, provider sign-in and microphone.'),
        this.mic ? 'engine' : 'microphone',
      )
    }
  }
  /** The microphone in use can be replaced. */
  private get settled() {
    return this.ready && (this.engine === 'gpt-live' || !!this.frames)
  }
  private catchUp() {
    if (this.settled && this.wanted !== undefined) void this.useMicrophone(this.wanted)
  }
  private watch(mic: MediaStream) {
    for (const track of mic.getTracks()) {
      track.onended = () => void this.lost(mic, 'The microphone disconnected.')
      // An intrinsic mute means the operating system stopped supplying data.
      // Muting with the call button only toggles track.enabled.
      track.onmute = () => void this.lost(mic, 'Microphone input stopped. Check your input and start again.')
    }
  }
  private drop(mic?: MediaStream) {
    for (const track of mic?.getTracks() || []) {
      track.onended = track.onmute = null
      track.stop()
    }
  }
  /** The call goes on when another microphone took over. Otherwise it ends. */
  private async lost(mic: MediaStream, message: string) {
    if (this.ended || this.mic !== mic) return
    const { route = Promise.resolve(undefined), device } = this
    // Nothing may be heard while this is decided. A spoken approval that was under way starts again.
    this.drop(mic)
    this.incoming({ kind: 'speech', is: 'lost' })
    const moved = this.ready && (await microphoneMoved(route, device))
    if (this.ended || this.mic !== mic) return
    if (moved) await this.useMicrophone(device, message)
    else this.fail(message, 'microphone')
  }
  /** Go on with another microphone. The voice session stays open. */
  async useMicrophone(device: string, message = 'The microphone disconnected.') {
    if (this.ended) return
    // The call is still connecting. It changes as soon as it can.
    if (!this.settled) return void (this.wanted = device)
    this.wanted = undefined
    const turn = ++this.taking
    const old = this.mic
    let mic: MediaStream | undefined
    try {
      const route = activeRoute(navigator.mediaDevices, 'audioinput', device || undefined)
      mic = await openMicrophone(processing, device)
      if (this.ended || turn !== this.taking) return this.drop(mic)
      if (!usable(mic)) throw Error(message)
      const track = mic.getAudioTracks()[0]
      track.enabled = !this.muted
      if (this.engine === 'gpt-live') await this.sender?.replaceTrack(track)
      else {
        const frames = await this.listen(mic)
        if (this.ended || turn !== this.taking) {
          frames?.release()
          return this.drop(mic)
        }
        this.frames?.release()
        this.frames = frames
      }
      if (this.ended || turn !== this.taking) return this.drop(mic)
      this.mic = mic
      this.device = device
      this.route = route
      this.watch(mic)
      track.enabled = !this.muted
      this.drop(old)
      this.incoming({ kind: 'speech', is: 'lost' })
      noteVoice('microphone: the call goes on with another one')
    } catch (error) {
      this.drop(mic)
      if (this.ended || turn !== this.taking) return
      noteVoice('microphone: ' + errorText(error))
      // The one in use still works. Keep talking on it.
      if (old && usable(old)) {
        // An attempt before this one may have put its own sound in the call.
        if (this.engine === 'gpt-live')
          await this.sender?.replaceTrack(old.getAudioTracks()[0]).catch(() => {})
        this.notice('Could not use this microphone. The call goes on with the previous one.')
      } else this.fail(message, 'microphone')
    }
  }
  private async listen(mic: MediaStream) {
    const input = this.input
    if (!input) return
    return captureFrames(
      input,
      input.createMediaStreamSource(mic),
      0.06,
      (data) => {
        if (this.ready && !this.muted && !this.ended) this.control({ action: 'audio', data })
      },
      () => this.fail(),
    )
  }
  private async open(history: Spoken[], sdp?: string) {
    this.opening = true
    const request: VoiceControl = {
      ...this.scope,
      action: 'start',
      engine: this.engine,
      history,
      ...(sdp ? { sdp } : {}),
    }
    const answer = await window.hq.call('liveVoice', request)
    if (this.ended) return
    if (answer.refused) {
      this.refused = answer.refused
      throw Error(answer.refused.message)
    }
    if (answer.notice) this.notice(answer.notice)
    return answer
  }
  private async webrtc(mic: MediaStream, history: Spoken[]) {
    const pc = (this.peer = new RTCPeerConnection({ iceServers: [] }))
    const output = (this.output = new Audio())
    output.autoplay = true
    this.outputs.push(onConversationSpeaker(output))
    output.muted = this.silent
    pc.ontrack = (event) => {
      if (this.ended || event.track.kind !== 'audio') return
      output.srcObject = event.streams[0] || new MediaStream([event.track])
      this.listenTo(output.srcObject as MediaStream)
      void output.play().catch(() => this.fail('Could not play live audio. Check your speakers.'))
    }
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') this.fail()
    }
    this.sender = pc.addTrack(mic.getAudioTracks()[0], mic)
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
    const answer = await this.open(history, pc.localDescription?.sdp)
    if (!answer) return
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
    const answer = await this.open(history)
    if (!answer) return
    const { rate } = answer
    if (rate !== 16000 && rate !== 24000) throw Error(interrupted)
    this.input = new AudioContext({ sampleRate: rate })
    this.playback = new AudioContext({ sampleRate: 24000 })
    this.outputs.push(
      onConversationSpeaker(this.playback as AudioContext & { setSinkId?: (id: string) => Promise<void> }),
    )
    const frames = await this.listen(mic)
    // The microphone can have been changed while this one was opening.
    if (this.ended || this.mic !== mic) frames?.release()
    else this.frames = frames
    this.catchUp()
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
  /** Speak without settling a request. */
  say(text: string, result = false) {
    if (this.engine === 'gpt-live') this.write(liveSay(text, this.protocol))
    else this.control({ action: 'say', text, ...(result && { result: true as const }) })
  }
  /** What a renewed session starts from. ElevenLabs ends each one after ten minutes. */
  remember(history: Spoken[]) {
    if (this.engine === 'elevenlabs-live') this.control({ action: 'seed', history })
  }
  /** Whether the voice can be heard right now, so its echo is not taken for the person. */
  get speaking() {
    if (this.playback && this.nextAt > this.playback.currentTime) return true
    if (!this.meter) return false
    const samples = new Float32Array(this.meter.fftSize)
    this.meter.getFloatTimeDomainData(samples)
    return samples.some((sample) => Math.abs(sample) > 0.01)
  }
  private listenTo(stream: MediaStream) {
    try {
      const ctx = (this.playback = new AudioContext())
      this.meter = ctx.createAnalyser()
      this.meter.fftSize = 2048
      ctx.createMediaStreamSource(stream).connect(this.meter)
    } catch {
      // Captions still show when the voice talks.
      this.meter = undefined
    }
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
    this.drop(this.mic)
    for (const output of this.outputs) output.release()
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
