import { GatewayHttpError, type GatewayHttp } from './gatewayHttp'
import { record, string } from '../src/shared/identity'
import { readWave, memoWords } from '../src/shared/voiceMemo'
import type { Ops } from '../src/shared/types'

export async function gatewayTranscript(http: GatewayHttp, profile: string, data: ArrayBuffer, mime: string) {
  if (
    !(data instanceof ArrayBuffer) ||
    !data.byteLength ||
    data.byteLength > 25 * 1024 * 1024 ||
    !['audio/webm', 'audio/wav', 'audio/mp4'].includes(mime)
  )
    throw Error('Record a shorter voice message.')
  if (mime === 'audio/wav') readWave(data)
  const result = await http({
    profile,
    path: '/api/audio/transcribe',
    explain: true,
    method: 'POST',
    // A gateway without a dictation limit can send many minutes in one request.
    timeout: Math.min(180000, 45000 + Math.floor(data.byteLength / 1048576) * 15000),
    body: { mime_type: mime, data_url: 'data:' + mime + ';base64,' + Buffer.from(data).toString('base64') },
  })
  if (result.ok === false || typeof result.transcript !== 'string')
    throw Error('The gateway could not transcribe this recording. Check speech settings and try again.')
  return result.transcript.trim().slice(0, 40000)
}

export async function gatewaySpeech(http: GatewayHttp, { profile, text }: Ops['speechClip'][0]) {
  if (typeof text !== 'string' || !text.trim() || text.length > 10000) throw Error('Read a shorter passage.')
  const result = await http({
    profile,
    path: '/api/audio/speak',
    explain: true,
    method: 'POST',
    timeout: 65000,
    largeToolOutput: true,
    body: { text },
  })
  const url = string(result.data_url)
  const prefix = /^data:audio\/(?:mpeg|x-wav|wav|aac|flac|ogg|mp4|webm);base64,/i.exec(url)
  if (
    result.ok === false ||
    !prefix ||
    url.length <= prefix[0].length ||
    url.length > 8 * 1024 * 1024 ||
    /[^a-zA-Z0-9+/=]/.test(url.slice(prefix[0].length))
  )
    throw Error('The gateway returned no playable speech.')
  // Some gateways wrap every clip as MPEG. Honor a recognized container
  // signature so Chromium picks the right decoder without repeating a call.
  const head = Buffer.from(url.slice(prefix[0].length, prefix[0].length + 32), 'base64')
  const starts = (value:string, offset=0) => head.toString('ascii',offset,offset+value.length)===value
  const kind = starts('RIFF') && starts('WAVE',8) ? 'wav' : starts('fLaC') ? 'flac' :
    starts('OggS') ? 'ogg' : starts('ftyp',4) ? 'mp4' : starts('ID3') ? 'mpeg' :
    head[0] === 0xff && (head[1] & 0xf6) === 0xf0 ? 'aac' : undefined
  return kind ? 'data:audio/' + kind + ';base64,' + url.slice(prefix[0].length) : url
}

const isTable = (value: unknown) => !!value && typeof value === 'object' && !Array.isArray(value)

export async function speechAvailability(http: GatewayHttp, profile: string) {
  const response = await http({ profile, path: '/api/audio/voice-live/status', timeout: 10000 }).catch((e): Record<string, unknown> => {
    // A gateway older than Hermes 1.0 has no such page. That is an answer, not a failure.
    if (e instanceof GatewayHttpError && e.status === 404) return {}
    throw e
  })
  const engines = Object.entries(record(response.engines))
    .filter(([id]) => /^[\w-]{1,52}$/.test(id))
    .slice(0, 20)
    .map(([id, value]) => {
      const available = record(value).available === true
      const reason = available ? '' : string(record(value).reason).replace(/\s+/g, ' ').trim().slice(0, 200)
      return { id, available, ...(reason ? { reason } : {}) }
    })
  return { mode: string(response.mode).slice(0, 64), ...(response.ok === true && isTable(response.engines) ? { known: true } : {}), engines }
}

export function memoMeta(data: ArrayBuffer, wave: number[], transcript: string) {
  const seconds = readWave(data)
  if (
    !Array.isArray(wave) ||
    wave.length > 48 ||
    wave.some((v) => !Number.isInteger(v) || v < 0 || v > 100) ||
    typeof transcript !== 'string'
  )
    throw Error('Record a new voice memo.')
  return { seconds, wave, transcript: memoWords(transcript) }
}
