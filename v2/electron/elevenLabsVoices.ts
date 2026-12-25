import type { GatewayHttp } from './gatewayHttp'
import { elevenLabsVoices as voices } from '../src/shared/speechSettings'

/** The voices of the gateway's ElevenLabs account, by name. The key stays on the gateway. */
export async function elevenLabsVoices(http: GatewayHttp, profile: string) {
  const answer = await http({
    profile,
    path: '/api/audio/elevenlabs/voices',
    includeDefaultProfile: true,
    timeout: 15000,
  }).catch(() => undefined)
  return (answer && voices(answer)) ?? null
}
