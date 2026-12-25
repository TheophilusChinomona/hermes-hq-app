import {
  isLiveEngine,
  liveVoices,
  voicePatch,
  voiceSetting,
  writtenVoice,
  type LiveVoiceChoiceOps,
} from '../src/shared/liveVoices'
import { record, string } from '../src/shared/identity'
import type { GatewayHttp } from './gatewayHttp'

/** Read or change the voice one bot's live calls use. The renderer names a voice from the
 * list only. Nothing else of the bot's configuration crosses this bridge. */
export function liveVoiceChoice(http: GatewayHttp, owner: (profile: string) => string | undefined) {
  const writing = new Set<string>()
  return async ({ profile, engine, voice }: LiveVoiceChoiceOps['liveVoiceChoice'][0]) => {
    const target = owner(profile)
    if (!target) throw Error('Choose a connected Bot.')
    if (!isLiveEngine(engine)) throw Error('Choose a live voice engine.')
    const request = { profile, path: '/api/config', includeDefaultProfile: true }
    const current = () => owner(profile) === target
    const read = async () => {
      const config = await http({ ...request, current })
      if (voiceSetting(engine, config)) return { voice: writtenVoice(engine, config) }
      // Before Hermes 1.1 the config names no default. The gateway's status says which voice it uses.
      const status = await http({ ...request, path: '/api/audio/voice-live/status', current }).catch(
        () => ({}),
      )
      const reported = string(record(record(record(status).engines)[engine]).voice).slice(0, 128)
      return { voice: undefined, ...(reported ? { reported } : {}) }
    }
    if (voice === undefined) return read()
    if (!liveVoices[engine].some((v) => v.id === voice)) throw Error('Choose a voice from the list.')
    if (writing.has(profile)) throw Error('Another voice is being saved for this Bot.')
    writing.add(profile)
    try {
      const reply = await http({
        ...request,
        current,
        method: 'PUT',
        body: { config: voicePatch(engine, voice) },
      })
      if (reply.ok === false) throw Error('The gateway did not save this voice.')
      return { voice }
    } finally {
      writing.delete(profile)
    }
  }
}
